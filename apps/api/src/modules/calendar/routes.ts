import type { Action } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { type CalendarDeps, EVENT_TYPES, calendar } from "./service.ts";

interface RouteDeps extends CalendarDeps {
  requirePermission: (action: Action) => preHandlerAsyncHookHandler;
}

/** At most this many days at once: a month view with its leading and trailing weeks fits. */
const MAX_DAYS = 62;

const CalendarQuery = z
  .strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    types: z
      .string()
      .transform((s) => s.split(",").filter(Boolean))
      .pipe(z.array(z.enum(EVENT_TYPES)))
      .optional(),
    agentId: z.uuid().optional(),
    propertyId: z.uuid().optional(),
  })
  .refine((q) => q.from <= q.to, { path: ["to"], message: "before_from" })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_DAYS, {
    path: ["to"],
    message: "too_long",
  });

/**
 * US-31 Calendar (FR-CAL-001 to -006). Everyone who books viewings has one; what comes back depends on the role
 * (an Agent's has no rent or renewals and no `agentId` filter, CR-006).
 */
export function calendarRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get("/api/v1/calendar", { preHandler: deps.requirePermission("viewing:book") }, async (request) => {
    const q = CalendarQuery.parse(request.query);
    const viewer = { id: request.auth?.id ?? "", role: request.auth?.role ?? ("agent" as const) };
    return calendar(deps, viewer, viewer.role === "admin" ? q : { ...q, agentId: undefined });
  });
}
