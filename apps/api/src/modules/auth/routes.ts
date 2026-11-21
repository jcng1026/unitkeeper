import { InvitationAccept, TotpEnrol } from "@unitkeeper/shared";
import type { FastifyInstance } from "fastify";
import { clearPendingCookie, readPending, setPendingCookie, setSessionCookie } from "../../auth/cookies.ts";
import { AppError } from "../../lib/errors.ts";
import { type EnrolDeps, acceptInvitation, completeEnrolment } from "./enrolment.ts";

interface RouteDeps extends EnrolDeps {
  appUrl: string;
}

export function authRoutes(app: FastifyInstance, deps: RouteDeps) {
  // FR-AUTH-002/003: set a password; the answer is the QR code to scan, plus a short-lived pending cookie.
  app.post<{ Params: { token: string } }>(
    "/api/v1/auth/invitations/:token/accept",
    async (request, reply) => {
      const { password } = InvitationAccept.parse(request.body);
      const { userId, totp } = await acceptInvitation(deps, request.params.token, password);
      setPendingCookie(reply, userId, "enrol", deps.clock, deps.appUrl);
      return { totp };
    },
  );

  // FR-AUTH-004: confirm the first code; the answer is the ten recovery codes, and the user is signed in.
  app.post("/api/v1/auth/totp/enrol", async (request, reply) => {
    const { code } = TotpEnrol.parse(request.body);
    const userId = readPending(request, "enrol", deps.clock);
    if (!userId) throw new AppError(401, "ENROLMENT_EXPIRED", "errors.auth.enrolmentExpired");

    const { recoveryCodes, session } = await completeEnrolment(deps, userId, code, request);
    clearPendingCookie(reply);
    setSessionCookie(reply, session.token, deps.appUrl);
    return { recoveryCodes, csrfToken: session.csrfToken };
  });
}
