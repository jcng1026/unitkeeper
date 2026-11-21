import { afterAll, expect, test } from "vitest";
import { buildApp } from "./app.ts";

const app = buildApp();
afterAll(() => app.close());

test("GET /api/v1/health reports ok and is never cached", async () => {
  const res = await app.inject({ method: "GET", url: "/api/v1/health" });

  expect(res.statusCode).toBe(200);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.headers["x-content-type-options"]).toBe("nosniff");
  expect(res.json()).toMatchObject({ status: "ok", version: "0.1.0" });
});

test("unknown routes return 404", async () => {
  const res = await app.inject({ method: "GET", url: "/api/v1/nope" });
  expect(res.statusCode).toBe(404);
});
