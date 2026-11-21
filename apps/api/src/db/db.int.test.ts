import { eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, describe, expect, test } from "vitest";
import { buildApp } from "../app.ts";
import { createDb, createPool } from "./client.ts";
import { users } from "./schema/index.ts";
import { TEST_OPTIONS } from "../test/helpers.ts";

// Integration tests against a real PostgreSQL (test plan §2). They run when DATABASE_URL is set:
// locally after `docker compose -f compose.dev.yaml up -d` and `npm run db:migrate`, and always in CI.
const url = process.env.DATABASE_URL;

/** pg errors carry a SQLSTATE code; Drizzle wraps them, so look one level down too. */
const sqlState = (err: unknown): string | undefined => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
};

describe.skipIf(!url)("database (uk_app role)", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const created: string[] = [];

  afterAll(async () => {
    for (const id of created) await db.delete(users).where(eq(users.id, id));
    await pool.end();
  });

  test("health reports the database as ok", async () => {
    const app = buildApp({ pool, ...TEST_OPTIONS });
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", database: "ok" });
    await app.close();
  });

  test("least privilege: the app role cannot create tables", async () => {
    await expect(pool.query("create table should_not_exist (id int)")).rejects.toSatisfy(
      (err) => sqlState(err) === "42501", // insufficient_privilege
    );
  });

  test("emails are unique regardless of letter case (citext)", async () => {
    const a = uuidv7();
    const b = uuidv7();
    created.push(a, b);
    const email = `tan.${a}@example.com`;
    await db.insert(users).values({ id: a, email, displayName: "Tan", role: "agent" });
    await expect(
      db.insert(users).values({ id: b, email: email.toUpperCase(), displayName: "Tan again", role: "agent" }),
    ).rejects.toSatisfy((err) => sqlState(err) === "23505"); // unique_violation
  });

  test("WhatsApp opt-in requires a number (check constraint)", async () => {
    const id = uuidv7();
    created.push(id);
    await expect(
      db.insert(users).values({
        id,
        email: `wa.${id}@example.com`,
        displayName: "Lim",
        role: "agent",
        whatsappOptIn: true,
      }),
    ).rejects.toSatisfy((err) => sqlState(err) === "23514"); // check_violation
  });

  test("new users default to invited, English, no failed logins", async () => {
    const id = uuidv7();
    created.push(id);
    const [row] = await db
      .insert(users)
      .values({ id, email: `new.${id}@example.com`, displayName: "Wong", role: "admin" })
      .returning();
    expect(row).toMatchObject({ status: "invited", language: "en", failedLogins: 0, whatsappOptIn: false });
  });
});
