import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { v7 as uuidv7 } from "uuid";

/** UUIDv7: time-ordered and not guessable by counting (ADR-006). */
export const newId = (): string => uuidv7();

/** 256-bit random token for links and cookies, URL-safe. Only its hash is ever stored. */
export const newToken = (): string => randomBytes(32).toString("base64url");

/** SHA-256 of a token, as stored in the database (security design §4.1–4.2). */
export const hashToken = (token: string): Buffer => createHash("sha256").update(token).digest();

/** Constant-time string comparison, so response timing can't reveal how much of a secret matched. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
