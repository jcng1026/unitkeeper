import {
  InvitationAccept,
  LoginRequest,
  LoginTotp,
  PasswordResetConfirm,
  PasswordResetRequest,
  ProfileUpdate,
  TotpEnrol,
} from "@unitkeeper/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, preHandlerAsyncHookHandler } from "fastify";
import { audit } from "../../audit/write.ts";
import {
  TRUSTED_COOKIE,
  clearPendingCookie,
  clearSessionCookie,
  readPending,
  setPendingCookie,
  setSessionCookie,
  setTrustedCookie,
} from "../../auth/cookies.ts";
import { sessions, users } from "../../db/schema/index.ts";
import { AppError } from "../../lib/errors.ts";
import type { Mailer } from "../../mail/mailer.ts";
import { type EnrolDeps, acceptInvitation, completeEnrolment, startReenrolment } from "./enrolment.ts";
import { checkPassword, checkSecondFactor, finishLogin } from "./login.ts";
import { checkPasswordReset, confirmPasswordReset, requestPasswordReset } from "./password-reset.ts";

export interface RateLimit {
  max: number;
  timeWindow: number;
}

interface RouteDeps extends EnrolDeps {
  appUrl: string;
  mailer: Mailer;
  requireUser: preHandlerAsyncHookHandler;
  /** NFR-SEC-004: per-IP limit on every public /auth endpoint. */
  rateLimit: RateLimit;
}

export function authRoutes(app: FastifyInstance, deps: RouteDeps) {
  const limited = { config: { rateLimit: deps.rateLimit } };

  // FR-AUTH-002/003: set a password; the answer is the QR code to scan, plus a short-lived pending cookie.
  app.post<{ Params: { token: string } }>(
    "/api/v1/auth/invitations/:token/accept",
    limited,
    async (request, reply) => {
      const { password } = InvitationAccept.parse(request.body);
      const { userId, totp } = await acceptInvitation(deps, request.params.token, password);
      setPendingCookie(reply, userId, "enrol", deps.clock, deps.appUrl);
      return { totp };
    },
  );

  // FR-AUTH-004: confirm the first code; the answer is the ten recovery codes, and the user is signed in.
  app.post("/api/v1/auth/totp/enrol", limited, async (request, reply) => {
    const { code } = TotpEnrol.parse(request.body);
    const userId = readPending(request, "enrol", deps.clock);
    if (!userId) throw new AppError(401, "ENROLMENT_EXPIRED", "errors.auth.enrolmentExpired");

    const { recoveryCodes, session } = await completeEnrolment(deps, userId, code, request);
    clearPendingCookie(reply);
    setSessionCookie(reply, session.token, deps.appUrl);
    return { recoveryCodes, csrfToken: session.csrfToken };
  });

  // Login step 1: email + password. A trusted device goes straight in; otherwise the TOTP step comes next.
  app.post("/api/v1/auth/login", limited, async (request, reply) => {
    const { email, password } = LoginRequest.parse(request.body);
    const { user, trusted, enrolmentRequired } = await checkPassword(
      deps,
      { email, password, trustedToken: request.cookies[TRUSTED_COOKIE] },
      request,
    );
    if (enrolmentRequired) {
      // FR-AUTH-013: same finishing step as a new user, POST /auth/totp/enrol with the pending "enrol" cookie.
      const totp = await startReenrolment(deps, user);
      setPendingCookie(reply, user.id, "enrol", deps.clock, deps.appUrl);
      return { totpRequired: false, enrolmentRequired: true, totp };
    }
    if (!trusted) {
      setPendingCookie(reply, user.id, "login", deps.clock, deps.appUrl);
      return { totpRequired: true };
    }
    const { session } = await finishLogin(
      deps,
      user.id,
      { method: "trusted-device", trustDevice: false },
      request,
    );
    setSessionCookie(reply, session.token, deps.appUrl);
    return { totpRequired: false, csrfToken: session.csrfToken };
  });

  // Login step 2: TOTP or recovery code, and optionally "Trust this device" (FR-AUTH-004/007).
  app.post("/api/v1/auth/login/totp", limited, async (request, reply) => {
    const body = LoginTotp.parse(request.body);
    const userId = readPending(request, "login", deps.clock);
    if (!userId) throw new AppError(401, "LOGIN_EXPIRED", "errors.auth.loginExpired");

    const method = await checkSecondFactor(deps, userId, body, request);
    const { session, trustedToken } = await finishLogin(
      deps,
      userId,
      { method, trustDevice: body.trustDevice },
      request,
    );
    clearPendingCookie(reply);
    setSessionCookie(reply, session.token, deps.appUrl);
    if (trustedToken) setTrustedCookie(reply, trustedToken, deps.appUrl);
    return { csrfToken: session.csrfToken };
  });

  app.post("/api/v1/auth/logout", { preHandler: deps.requireUser }, async (request, reply) => {
    const auth = request.auth;
    if (auth) {
      await deps.db
        .update(sessions)
        .set({ revokedAt: deps.clock.now() })
        .where(eq(sessions.id, auth.sessionId));
      await audit(deps.db, { action: "auth.logout", userId: auth.id, request });
    }
    clearSessionCookie(reply);
    reply.code(204);
  });

  // FR-AUTH-008: always 202, whether or not the email has an account.
  app.post("/api/v1/auth/password-reset", limited, async (request, reply) => {
    const { email } = PasswordResetRequest.parse(request.body);
    await requestPasswordReset(deps, email, {
      request,
      onMailError: (err) => request.log.error(err, "password reset mail failed"),
    });
    reply.code(202);
    return { accepted: true };
  });

  // The reset page checks its link before showing the form (same idea as the invitation check).
  app.get<{ Params: { token: string } }>("/api/v1/auth/password-reset/:token", limited, async (request) => {
    await checkPasswordReset(deps, request.params.token);
    return { valid: true };
  });

  app.post<{ Params: { token: string } }>(
    "/api/v1/auth/password-reset/:token",
    limited,
    async (request, reply) => {
      const { password } = PasswordResetConfirm.parse(request.body);
      await confirmPasswordReset(deps, request.params.token, password, request);
      reply.code(204);
    },
  );

  // US-05 / FR-AUTH-014: change your own language. Only ever the caller's own account: the id comes from the
  // session, never from the request. The change and its audit entry happen together or not at all.
  app.patch("/api/v1/me", { preHandler: deps.requireUser }, async (request) => {
    const { language } = ProfileUpdate.parse(request.body);
    const auth = request.auth;
    if (!auth) throw new AppError(401, "UNAUTHENTICATED", "errors.auth.unauthenticated");

    if (language !== auth.language) {
      await deps.db.transaction(async (tx) => {
        await tx.update(users).set({ language, updatedAt: deps.clock.now() }).where(eq(users.id, auth.id));
        await audit(tx, {
          action: "user.language_changed",
          userId: auth.id,
          entityType: "user",
          entityId: auth.id,
          details: { from: auth.language, to: language },
          request,
        });
      });
    }
    return {
      user: { id: auth.id, email: auth.email, displayName: auth.displayName, role: auth.role, language },
    };
  });

  // The signed-in user, and the CSRF token the web app sends back on writes (security design §4.2).
  app.get("/api/v1/me", { preHandler: deps.requireUser }, async (request) => {
    const auth = request.auth;
    if (!auth) throw new AppError(401, "UNAUTHENTICATED", "errors.auth.unauthenticated");
    return {
      user: {
        id: auth.id,
        email: auth.email,
        displayName: auth.displayName,
        role: auth.role,
        language: auth.language,
      },
      csrfToken: auth.csrfToken,
    };
  });
}
