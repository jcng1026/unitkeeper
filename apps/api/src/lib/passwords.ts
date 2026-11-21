import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const argon2Async = promisify(argon2);

/**
 * Argon2id cost (NFR-SEC-002). 64 MiB and 3 passes take about 100 ms on the development PC and somewhat more
 * on the server: slow enough to make guessing a stolen hash expensive, fast enough for a login.
 * Node 26 has Argon2 built in (`crypto.argon2`), so no native add-on is needed.
 */
const PARAMS = { memory: 65_536, passes: 3, parallelism: 1, tagLength: 32 } as const;

async function derive(
  secret: string,
  salt: Buffer,
  p: { memory: number; passes: number; parallelism: number },
) {
  return argon2Async("argon2id", {
    message: secret,
    nonce: salt,
    memory: p.memory,
    passes: p.passes,
    parallelism: p.parallelism,
    tagLength: PARAMS.tagLength,
  });
}

/**
 * Hashes a password (or recovery code) into the standard PHC string,
 * `$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>`, so the cost settings travel with each hash and can be
 * raised later without breaking existing ones.
 */
export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(secret, salt, PARAMS);
  const b64 = (b: Buffer) => b.toString("base64").replace(/=+$/, "");
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(hash)}`;
}

export async function verifySecret(secret: string, phc: string): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(phc);
  if (!match) return false;
  const [, m, t, p, salt, hash] = match;
  const expected = Buffer.from(hash ?? "", "base64");
  const actual = await derive(secret, Buffer.from(salt ?? "", "base64"), {
    memory: Number(m),
    passes: Number(t),
    parallelism: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

let common: Set<string> | undefined;

/**
 * FR-AUTH-003: rejects passwords on the NCSC list of the 100,000 most-used passwords
 * (data/common-passwords.txt, from SecLists, MIT licence). Compared without case, so "Password123456" counts too.
 * The list is read once, on first use.
 */
export function isCommonPassword(password: string): boolean {
  common ??= new Set(
    readFileSync(new URL("../../data/common-passwords.txt", import.meta.url), "utf8")
      .split(/\r?\n/)
      .map((line) => line.toLowerCase()),
  );
  return common.has(password.toLowerCase());
}
