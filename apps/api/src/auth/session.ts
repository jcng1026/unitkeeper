import { and, eq, isNull } from "drizzle-orm";
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { audit } from "../audit/write.ts";
import type { Db } from "../db/client.ts";
import { sessions, users } from "../db/schema/index.ts";
import { type Clock, hours } from "../lib/clock.ts";
import { csrfInvalid, notFound, sessionExpired, unauthenticated } from "../lib/errors.ts";
import { hashToken, safeEqual } from "../lib/security.ts";

export const SESSION_COOKIE = "uk_session";
/** FR-AUTH-006: a session ends after 12 hours without activity. */
export const IDLE_TIMEOUT_MS = hours(12);

export interface AuthUser {
  id: string;
  role: "admin" | "agent";
  displayName: string;
  language: "en" | "zh-CN";
  sessionId: string;
  csrfToken: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthUser;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Builds the guards every protected route uses (architecture §4, "the request path").
 * requireUser: valid, unexpired session of an active user, plus the CSRF header on writes.
 * requireAdmin: the same, and the user is an Admin; anyone else gets 404 and an access.denied audit entry.
 */
export function sessionGuards(db: Db, clock: Clock) {
  async function loadUser(request: FastifyRequest): Promise<AuthUser> {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) throw unauthenticated();

    const [row] = await db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)));
    if (!row || row.user.status !== "active") throw unauthenticated();

    const now = clock.now();
    if (now.getTime() - row.session.lastSeenAt.getTime() > IDLE_TIMEOUT_MS) {
      await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, row.session.id));
      throw sessionExpired();
    }
    // Refresh "last seen" at most every 5 minutes, not on every request.
    if (now.getTime() - row.session.lastSeenAt.getTime() > 300_000) {
      await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.session.id));
    }

    if (!SAFE_METHODS.has(request.method)) {
      const header = request.headers["x-csrf-token"];
      if (typeof header !== "string" || !safeEqual(header, row.session.csrfToken)) throw csrfInvalid();
    }

    return {
      id: row.user.id,
      role: row.user.role,
      displayName: row.user.displayName,
      language: row.user.language,
      sessionId: row.session.id,
      csrfToken: row.session.csrfToken,
    };
  }

  const requireUser: preHandlerAsyncHookHandler = async (request: FastifyRequest, _reply: FastifyReply) => {
    request.auth = await loadUser(request);
  };

  const requireAdmin: preHandlerAsyncHookHandler = async (request: FastifyRequest, _reply: FastifyReply) => {
    const user = await loadUser(request);
    if (user.role !== "admin") {
      await audit(db, {
        action: "access.denied",
        userId: user.id,
        details: { method: request.method, url: request.url },
        request,
      });
      throw notFound();
    }
    request.auth = user;
  };

  return { requireUser, requireAdmin };
}
