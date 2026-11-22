import { IdParams, InvitationCreate, UserRoleChange } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import type { users } from "../../db/schema/index.ts";
import {
  changeRole,
  deactivateUser,
  listSessions,
  listUsers,
  reactivateUser,
  resetTotp,
  revokeSession,
} from "./admin.ts";
import { type InviteDeps, checkInvitation, inviteUser } from "./invitations.ts";

interface RouteDeps extends InviteDeps {
  requireAdmin: preHandlerAsyncHookHandler;
}

/** What the Users screen gets about one person. Never the password hash, 2FA secret or lock counters. */
const userView = (u: typeof users.$inferSelect) => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  status: u.status,
  language: u.language,
  totpEnrolled: u.totpEnrolledAt !== null,
});

export function userRoutes(app: FastifyInstance, deps: RouteDeps) {
  const admin = { preHandler: deps.requireAdmin };
  /** Every route here runs after requireAdmin, which sets request.auth. */
  const actor = (request: { auth?: { id: string } }) => request.auth?.id ?? "";

  // FR-AUTH-001: only an Admin can invite; there is no public sign-up.
  app.post("/api/v1/users/invitations", admin, async (request, reply) => {
    const body = InvitationCreate.parse(request.body);
    const { userId } = await inviteUser(deps, { ...body, invitedBy: request.auth?.id ?? null }, { request });
    reply.code(201);
    return {
      user: {
        id: userId,
        email: body.email,
        displayName: body.displayName,
        role: body.role,
        status: "invited",
      },
    };
  });

  // Public: the invitation page checks its link before showing the "set password" form (US-01, US-02).
  app.get<{ Params: { token: string } }>("/api/v1/auth/invitations/:token", async (request) => {
    const { user } = await checkInvitation(deps.db, deps.clock, request.params.token);
    return {
      invitation: {
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        language: user.language,
      },
    };
  });

  // US-04 Manage sessions and users (Admin only; anyone else gets 404, FR-ACL-004).
  app.get("/api/v1/users", admin, async () => ({ users: await listUsers(deps) }));

  app.patch("/api/v1/users/:id", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    const { role } = UserRoleChange.parse(request.body);
    return { user: userView(await changeRole(deps, actor(request), id, role, request)) };
  });

  app.post("/api/v1/users/:id/deactivate", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { user: userView(await deactivateUser(deps, actor(request), id, request)) };
  });

  app.post("/api/v1/users/:id/reactivate", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { user: userView(await reactivateUser(deps, actor(request), id, request)) };
  });

  app.post("/api/v1/users/:id/reset-totp", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { user: userView(await resetTotp(deps, actor(request), id, request)) };
  });

  app.get("/api/v1/users/:id/sessions", admin, async (request) => {
    const { id } = IdParams.parse(request.params);
    return { sessions: await listSessions(deps, id, request.auth?.sessionId) };
  });

  app.delete("/api/v1/sessions/:id", admin, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    await revokeSession(deps, actor(request), id, request);
    reply.code(204);
  });
}
