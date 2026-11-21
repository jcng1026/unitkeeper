import { randomInt } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import type { Clock } from "../lib/clock.ts";

/** RFC 6238 defaults every authenticator app understands: SHA-1, 6 digits, 30-second steps. */
const totpFor = (secretBase32: string, label = "") =>
  new TOTP({
    issuer: "UnitKeeper",
    label,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secretBase32),
  });

/** A new 160-bit TOTP seed, as base32 (the format authenticator apps accept for manual entry). */
export const newTotpSecret = (): string => new Secret({ size: 20 }).base32;

/** The QR code the user scans, as a PNG data URL the web page can show in an <img>. */
export async function enrolmentQr(secretBase32: string, email: string): Promise<string> {
  return QRCode.toDataURL(totpFor(secretBase32, email).toString(), { margin: 1, width: 240 });
}

/**
 * Checks a 6-digit code (security design §4.1): the current 30-second step, or one step either side,
 * so a phone clock a little off still works.
 */
export function verifyTotp(secretBase32: string, code: string, clock: Clock): boolean {
  return (
    totpFor(secretBase32).validate({ token: code, timestamp: clock.now().getTime(), window: 1 }) !== null
  );
}

/** Only for tests: the code an authenticator app would show right now. */
export const currentTotp = (secretBase32: string, clock: Clock): string =>
  totpFor(secretBase32).generate({ timestamp: clock.now().getTime() });

// No 0/O, 1/l/I: easy to read off paper and type back in.
const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

/** FR-AUTH-004: ten single-use recovery codes like "k7m2p-x9q4r" (about 49 bits each). */
export function newRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

/** How a typed recovery code is compared: case and the hyphen don't matter. */
export const normaliseRecoveryCode = (code: string) => code.toLowerCase().replace(/[^0-9a-z]/g, "");
