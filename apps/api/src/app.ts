import Fastify, { type FastifyInstance } from "fastify";
import pkg from "../package.json" with { type: "json" };

export interface AppOptions {
  /** Pino logger on in the server, off in tests. */
  logger?: boolean;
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

  app.get("/api/v1/health", async () => ({
    status: "ok",
    version: pkg.version,
    time: new Date().toISOString(),
    // Filled in once PostgreSQL is wired up later in Sprint 0.
    database: "not-configured",
  }));

  return app;
}
