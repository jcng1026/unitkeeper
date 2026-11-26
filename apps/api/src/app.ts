import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import { ZodError } from "zod";
import pkg from "../package.json" with { type: "json" };
import { sessionGuards } from "./auth/session.ts";
import { createDb, pingDb } from "./db/client.ts";
import { type Clock, systemClock } from "./lib/clock.ts";
import { AppError } from "./lib/errors.ts";
import { type Mailer, memoryMailer } from "./mail/mailer.ts";
import { type RateLimit, authRoutes } from "./modules/auth/routes.ts";
import { propertyRoutes } from "./modules/properties/routes.ts";
import { defaultFilesDir, fileStore } from "./files/store.ts";
import { agreementRoutes } from "./modules/agreements/routes.ts";
import { calendarRoutes } from "./modules/calendar/routes.ts";
import { fileRoutes } from "./modules/files/routes.ts";
import { homeRoutes } from "./modules/home/routes.ts";
import { notificationRoutes } from "./modules/notifications/routes.ts";
import { paymentRoutes } from "./modules/payments/routes.ts";
import { photoRoutes } from "./modules/photos/routes.ts";
import { renterRoutes } from "./modules/renters/routes.ts";
import { settingsRoutes } from "./modules/settings/routes.ts";
import { tenancyRoutes } from "./modules/tenancies/routes.ts";
import { userRoutes } from "./modules/users/routes.ts";
import { viewingRoutes } from "./modules/viewings/routes.ts";

export interface AppOptions {
  /** Pino logger on in the server, off in tests. */
  logger?: boolean;
  /** Database pool. Without one, only /health is served and it reports the database as "not-configured". */
  pool?: pg.Pool;
  mailer?: Mailer;
  clock?: Clock;
  /** Public address of the web app, used in emailed links. */
  appUrl?: string;
  /** 32-byte key that encrypts 2FA secrets (TOTP_KEY). Required with a pool. */
  totpKey?: Buffer;
  /** Signs short-lived sign-in cookies (SESSION_SECRET). Required with a pool. */
  cookieSecret?: string;
  /** NFR-SEC-004: requests per IP per window on the public /auth endpoints. Default 10 a minute. */
  authRateLimit?: RateLimit;
  /**
   * FR-NOT-003: a tenancy entered late gets its in-app rent reminder at once (default). Off in the shared test
   * settings: the test database is shared by files running at the same time, and those reminders would reach
   * other tests' Admins; the reminder tests turn it on.
   */
  remindNewTenancies?: boolean;
  /**
   * Behind Caddy (architecture §7) every request arrives from the proxy, so the real client address must be
   * read from X-Forwarded-For; otherwise all users share one rate limit and the audit log records Caddy's IP.
   * Set TRUST_PROXY to the proxy's address in production. Off by default: a forged header must not be believed.
   */
  trustProxy?: boolean | string;
  /** Where uploaded files are stored (FILES_DIR). Default: the repo's data/files, for development. */
  filesDir?: string;
}

/**
 * Builds the Fastify app without starting it, so tests can call it with `app.inject()`
 * instead of opening a real network port.
 */
export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    trustProxy: options.trustProxy ?? false,
    logger: options.logger
      ? {
          // NFR-PRIV-004: personal data and secrets never reach the logs.
          redact: [
            "req.headers.cookie",
            "req.headers.authorization",
            'req.headers["x-csrf-token"]',
            "*.password",
            "*.idNumber",
            "*.phone",
          ],
        }
      : false,
  });

  void app.register(cookie, { secret: options.cookieSecret });
  // Only routes that opt in (the /auth ones) are limited; the answer uses the normal error shape.
  void app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError(429, "RATE_LIMITED", "errors.rateLimited", {
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
  });

  // Every API response is private and never cached (architecture §6.6, security design §4.5).
  app.addHook("onSend", async (_request, reply) => {
    // Never cached, unless a route says otherwise (photos: files/routes.ts).
    if (!reply.hasHeader("Cache-Control")) reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
  });

  // One error shape for everything (api.md §1.1). Unexpected errors never leak their message.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.messageKey, details: error.details } });
    }
    // Fastify's own refusals (body too large, a type it can't read, bad JSON) are the client's: say so, not 500.
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const codes: Record<number, string> = {
        400: "BAD_REQUEST",
        404: "NOT_FOUND",
        413: "PAYLOAD_TOO_LARGE",
        415: "UNSUPPORTED_MEDIA_TYPE",
      };
      const code = codes[status] ?? `HTTP_${status}`;
      return reply.code(status).send({ error: { code, message: `errors.http.${status}` } });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_FAILED",
          message: "errors.validation",
          details: { fields: error.issues.map((i) => ({ path: i.path.join("."), code: i.code })) },
        },
      });
    }
    request.log.error(error);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "errors.internal" } });
  });
  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({ error: { code: "NOT_FOUND", message: "errors.notFound" } });
  });

  app.get("/api/v1/health", async (_request, reply) => {
    const database = options.pool ? ((await pingDb(options.pool)) ? "ok" : "unreachable") : "not-configured";
    // 503 lets Docker and the health page see a broken database without reading the body.
    if (database === "unreachable") reply.code(503);
    return {
      status: database === "unreachable" ? "degraded" : "ok",
      version: pkg.version,
      time: new Date().toISOString(),
      database,
    };
  });

  if (options.pool) {
    if (!options.totpKey || !options.cookieSecret) {
      throw new Error("TOTP_KEY and SESSION_SECRET must be set (see .env.example).");
    }
    const db = createDb(options.pool);
    const clock = options.clock ?? systemClock;
    const appUrl = options.appUrl ?? "http://127.0.0.1:5173";
    const mailer = options.mailer ?? memoryMailer();
    const totpKey = options.totpKey;
    const { requireUser, requireAdmin, requirePermission } = sessionGuards(db, clock);
    // Registered as a plugin so it loads after the rate limiter, which must see these routes being added.
    void app.register(async (api) => {
      userRoutes(api, { db, clock, mailer, appUrl, requireAdmin });
      authRoutes(api, {
        db,
        clock,
        mailer,
        appUrl,
        totpKey,
        requireUser,
        rateLimit: options.authRateLimit ?? { max: 10, timeWindow: 60_000 },
      });
      propertyRoutes(api, { db, clock, requirePermission });
      renterRoutes(api, { db, clock, requirePermission });
      tenancyRoutes(api, { db, clock, requirePermission, remindNew: options.remindNewTenancies ?? true });
      const files = fileStore(options.filesDir ?? defaultFilesDir());
      agreementRoutes(api, { db, clock, files, requirePermission });
      photoRoutes(api, { db, clock, files, requirePermission });
      paymentRoutes(api, { db, clock, files, requirePermission });
      notificationRoutes(api, { db, clock, requireUser, requireAdmin });
      settingsRoutes(api, { db, clock, requireAdmin });
      homeRoutes(api, { db, clock, requireUser });
      viewingRoutes(api, { db, clock, mailer, appUrl, requirePermission });
      calendarRoutes(api, { db, clock, requirePermission });
      fileRoutes(api, { db, clock, files, requirePermission });
    });
  }

  return app;
}
