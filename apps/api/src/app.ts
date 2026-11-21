import Fastify, { type FastifyInstance } from "fastify";
import type pg from "pg";
import pkg from "../package.json" with { type: "json" };
import { pingDb } from "./db/client.ts";

export interface AppOptions {
  /** Pino logger on in the server, off in tests. */
  logger?: boolean;
  /** Database pool. Without one, /health reports the database as "not-configured". */
  pool?: pg.Pool;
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
          redact: ["req.headers.cookie", "req.headers.authorization", "*.password", "*.idNumber", "*.phone"],
        }
      : false,
  });

  // Every API response is private and never cached (architecture §6.6, security design §4.5).
  app.addHook("onSend", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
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

  return app;
}
