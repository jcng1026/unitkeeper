import type { FastifyReply, FastifyRequest } from "fastify";
import type { Clock } from "../lib/clock.ts";
import { SESSION_COOKIE } from "./session.ts";

/** Short-lived, signed cookie that carries a half-finished sign-in: 2FA enrolment, or the login TOTP step. */
export const PENDING_COOKIE = "uk_pending";
export const PENDING_TTL_MS = 15 * 60_000;

export type PendingPurpose = "enrol" | "login";

/** FR-AUTH-007: long-lived cookie that lets this browser skip the TOTP step. */
export const TRUSTED_COOKIE = "uk_trusted";
export const TRUSTED_TTL_MS = 30 * 24 * 3_600_000;

/**
 * Secure only over HTTPS: in development the app runs on http://127.0.0.1, where a Secure cookie would be dropped.
 * Production is always HTTPS (Tailscale Serve), so it always gets Secure (NFR-SEC-003).
 */
export const cookieSecurity = (appUrl: string) => ({ secure: appUrl.startsWith("https://"), httpOnly: true });

export function setSessionCookie(reply: FastifyReply, token: string, appUrl: string) {
  // No maxAge: the server decides when a session ends (12 h idle), and closing the browser ends it too.
  reply.setCookie(SESSION_COOKIE, token, { ...cookieSecurity(appUrl), sameSite: "lax", path: "/" });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Sent only to /api/v1/auth, the one place that reads it; the token itself is random, only its hash is stored. */
export function setTrustedCookie(reply: FastifyReply, token: string, appUrl: string) {
  reply.setCookie(TRUSTED_COOKIE, token, {
    ...cookieSecurity(appUrl),
    sameSite: "strict",
    path: "/api/v1/auth",
    maxAge: TRUSTED_TTL_MS / 1000,
  });
}

/**
 * The value is "<userId>.<purpose>.<expiry ms>", signed with SESSION_SECRET (HMAC): the browser can read it,
 * but changing any part breaks the signature. It identifies who is mid-sign-in; it never grants access by itself.
 */
export function setPendingCookie(
  reply: FastifyReply,
  userId: string,
  purpose: PendingPurpose,
  clock: Clock,
  appUrl: string,
) {
  const expires = clock.now().getTime() + PENDING_TTL_MS;
  reply.setCookie(PENDING_COOKIE, `${userId}.${purpose}.${expires}`, {
    ...cookieSecurity(appUrl),
    sameSite: "strict",
    path: "/api/v1/auth",
    signed: true,
    maxAge: PENDING_TTL_MS / 1000,
  });
}

/** The user id from a valid, unexpired pending cookie for this purpose, or null. */
export function readPending(request: FastifyRequest, purpose: PendingPurpose, clock: Clock): string | null {
  const raw = request.cookies[PENDING_COOKIE];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  const [userId, cookiePurpose, expires] = unsigned.value.split(".");
  if (!userId || cookiePurpose !== purpose || Number(expires) <= clock.now().getTime()) return null;
  return userId;
}

export function clearPendingCookie(reply: FastifyReply) {
  reply.clearCookie(PENDING_COOKIE, { path: "/api/v1/auth" });
}
