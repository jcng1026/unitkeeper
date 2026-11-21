import { InvitationCreate } from "@unitkeeper/shared";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { type InviteDeps, checkInvitation, inviteUser } from "./invitations.ts";

interface RouteDeps extends InviteDeps {
  requireAdmin: preHandlerAsyncHookHandler;
}

export function userRoutes(app: FastifyInstance, deps: RouteDeps) {
  // FR-AUTH-001: only an Admin can invite; there is no public sign-up.
  app.post("/api/v1/users/invitations", { preHandler: deps.requireAdmin }, async (request, reply) => {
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
}
