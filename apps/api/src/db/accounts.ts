import { eq } from "drizzle-orm";
import { audit } from "../audit/write.ts";
import { hashSecret } from "../lib/passwords.ts";
import { seal } from "../lib/secret-box.ts";
import { newId } from "../lib/security.ts";
import type { Db } from "./client.ts";
import { sessions, users } from "./schema/index.ts";

export interface SignInAccount {
  role: "admin" | "agent";
  email: string;
  displayName: string;
  password: string;
  /** Base32, as an authenticator app takes it. */
  totpSecret: string;
}

/**
 * Development and end-to-end tests only: an active account with 2FA already set up, so it can sign in without
 * anyone's own password or authenticator. An existing account with that email gets the new password and secret,
 * and its sessions end.
 */
export async function setSignInAccount(db: Db, totpKey: Buffer, account: SignInAccount) {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, account.email));
    const id = existing?.id ?? newId();
    const values = {
      role: account.role,
      displayName: account.displayName,
      status: "active" as const,
      passwordHash: await hashSecret(account.password),
      totpSecretEnc: seal(totpKey, account.totpSecret, id),
      totpEnrolledAt: now,
    };
    if (existing) {
      await tx.update(users).set(values).where(eq(users.id, id));
      // The old password's sessions end with it.
      await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.userId, id));
    } else {
      await tx.insert(users).values({ id, email: account.email, ...values });
    }
    await audit(tx, {
      action: "user.check_account_set",
      userId: null,
      entityType: "user",
      entityId: id,
      details: { role: account.role, created: !existing },
    });
  });
}
