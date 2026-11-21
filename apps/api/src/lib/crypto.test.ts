import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { hashSecret, isCommonPassword, verifySecret } from "./passwords.ts";
import { open, seal } from "./secret-box.ts";

describe("passwords (NFR-SEC-002, FR-AUTH-003)", () => {
  test("Argon2id hash verifies the right password only, and never contains it", async () => {
    const hash = await hashSecret("correct horse battery");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(hash).not.toContain("correct horse");
    expect(await verifySecret("correct horse battery", hash)).toBe(true);
    expect(await verifySecret("correct horse batterY", hash)).toBe(false);
    // Same password, new salt: two users with one password get different hashes.
    expect(await hashSecret("correct horse battery")).not.toBe(hash);
  });

  test("the common-password list catches well-known passwords in any case", () => {
    expect(isCommonPassword("password123456")).toBe(true);
    expect(isCommonPassword("PASSWORD123456")).toBe(true);
    expect(isCommonPassword("kopi-o-kosong-at-7am")).toBe(false);
  });
});

describe("secret box (TOTP secrets at rest)", () => {
  const key = randomBytes(32);

  test("round-trips, and the stored bytes don't contain the secret", () => {
    const sealed = seal(key, "JBSWY3DPEHPK3PXP", "user-1");
    expect(sealed.toString("latin1")).not.toContain("JBSWY3DPEHPK3PXP");
    expect(open(key, sealed, "user-1")).toBe("JBSWY3DPEHPK3PXP");
  });

  test("a secret moved to another user, or a wrong key, fails to open", () => {
    const sealed = seal(key, "JBSWY3DPEHPK3PXP", "user-1");
    expect(() => open(key, sealed, "user-2")).toThrow();
    expect(() => open(randomBytes(32), sealed, "user-1")).toThrow();
  });
});
