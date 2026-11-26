import { SettingsUpdate } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { type SettingsDeps, getSettings, updateSettings } from "./service.ts";

interface RouteDeps extends SettingsDeps {
  requireAdmin: preHandlerAsyncHookHandler;
}

/** US-34 Settings (FR-SET-001/002): Admins only; an Agent gets 403 like every other Admin page. */
export function settingsRoutes(app: FastifyInstance, deps: RouteDeps) {
  const adminOnly = { preHandler: deps.requireAdmin };

  app.get("/api/v1/settings", adminOnly, async () => ({ settings: await getSettings(deps.db) }));

  app.patch("/api/v1/settings", adminOnly, async (request) => {
    const update = SettingsUpdate.parse(request.body);
    return { settings: await updateSettings(deps, request.auth?.id ?? "", update, request) };
  });
}
