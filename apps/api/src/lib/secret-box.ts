import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (the TOTP seed) before they go into the database (NFR-SEC-002), with AES-256-GCM and
 * a 32-byte key from TOTP_KEY in .env. The key never sits in the database, so a copied database or backup
 * alone can't produce 2FA codes.
 *
 * Stored layout: 12-byte nonce | 16-byte auth tag | ciphertext. `context` (the user id) is bound in as
 * "additional data": a secret copied onto another user's row fails to decrypt.
 */
export function keyFromBase64(value: string | undefined, name: string): Buffer {
  const key = Buffer.from(value ?? "", "base64");
  if (key.length !== 32)
    throw new Error(`${name} must be 32 random bytes, base64-encoded (see .env.example).`);
  return key;
}

export function seal(key: Buffer, plaintext: string, context: string): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

export function open(key: Buffer, sealed: Buffer, context: string): string {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("utf8");
}
