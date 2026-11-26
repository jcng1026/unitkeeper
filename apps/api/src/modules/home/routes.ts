import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { type HomeDeps, adminHome, agentHome } from "./service.ts";

interface RouteDeps extends HomeDeps {
  requireUser: preHandlerAsyncHookHandler;
}

/**
 * US-33 Home (FR-DASH-001/002). One address for both roles; what comes back depends on who asks. An Agent's
 * answer never holds rent, tenancies or renters (CR-006).
 */
export function homeRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get("/api/v1/home", { preHandler: deps.requireUser }, async (request) =>
    request.auth?.role === "admin"
      ? { role: "admin" as const, ...(await adminHome(deps)) }
      : { role: "agent" as const, ...(await agentHome(deps, request.auth?.id ?? "")) },
  );
}
