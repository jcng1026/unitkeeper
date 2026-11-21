import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import { ZodError } from "zod";
import pkg from "../package.json" with { type: "json" };
import { sessionGuards } from "./auth/session.ts";
import { createDb, pingDb } from "./db/client.ts";
import { type Clock, systemClock } from "./lib/clock.ts";
import { AppError } from "./lib/errors.ts";
import { type Mailer, memoryMailer } from "./mail/mailer.ts";
import { authRoutes } from "./modules/auth/routes.ts";
import { userRoutes } from "./modules/users/routes.ts";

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
}

/**
 * Builds the Fastify app without starting it, so tests can call it with `app.inject()`
 * instead of opening a real network port.
 */
export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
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

  // Every API response is private and never cached (architecture §6.6, security design §4.5).
  app.addHook("onSend", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
  });

  // One error shape for everything (api.md §1.1). Unexpected errors never leak their message.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.messageKey, details: error.details } });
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
    const { requireAdmin } = sessionGuards(db, clock);
    userRoutes(app, { db, clock, mailer: options.mailer ?? memoryMailer(), appUrl, requireAdmin });
    authRoutes(app, { db, clock, appUrl, totpKey: options.totpKey });
  }

  return app;
}
