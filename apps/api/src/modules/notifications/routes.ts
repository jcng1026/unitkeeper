import { IdParams } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";
import { deliveryProblems } from "../reminders/run.ts";
import { type NotificationDeps, listNotifications, markAllRead, markRead, unreadCount } from "./service.ts";

interface RouteDeps extends NotificationDeps {
  requireUser: preHandlerAsyncHookHandler;
  requireAdmin: preHandlerAsyncHookHandler;
}

const ListQuery = z.strictObject({
  unread: z.enum(["true", "false"]).optional(),
  // The last one shown (its createdAt and id): the next page starts after it.
  before: z.iso.datetime({ offset: true }).optional(),
  beforeId: z.uuid().optional(),
});

/**
 * US-26 Notification centre (FR-NOT-014). Every signed-in user, Admin or Agent, reaches only their own
 * notifications: someone else's id is "not found".
 */
export function notificationRoutes(app: FastifyInstance, deps: RouteDeps) {
  const signedIn = { preHandler: deps.requireUser };
  const me = (request: { auth?: { id: string } }) => request.auth?.id ?? "";

  // { notifications, more }: newest first, PAGE_SIZE at a time.
  app.get("/api/v1/notifications", signedIn, async (request) => {
    const query = ListQuery.parse(request.query);
    return await listNotifications(deps, me(request), {
      unread: query.unread === "true",
      before: query.before && query.beforeId ? { at: new Date(query.before), id: query.beforeId } : undefined,
    });
  });

  // The badge, polled by the web app: { count }.
  app.get("/api/v1/notifications/unread-count", signedIn, async (request) => ({
    count: await unreadCount(deps, me(request)),
  }));

  app.post("/api/v1/notifications/:id/read", signedIn, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { notification: await markRead(deps, me(request), id) };
  });

  // FR-NOT-012: how many reminder emails gave up after 3 tries (Admins see a "delivery problem").
  app.get("/api/v1/notifications/delivery-problems", { preHandler: deps.requireAdmin }, async () => ({
    count: await deliveryProblems(deps.db),
  }));

  app.post("/api/v1/notifications/read-all", signedIn, async (request) => ({
    marked: await markAllRead(deps, me(request)),
  }));
}
