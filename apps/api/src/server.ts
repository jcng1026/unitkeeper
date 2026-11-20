import { buildApp } from "./app.ts";
import { createPool } from "./db/client.ts";
import { loadEnv } from "./env.ts";

loadEnv();
const port = Number(process.env.PORT ?? 3000);
// Bind to localhost only: in production the API sits behind the web container and Tailscale (architecture §7).
const host = process.env.HOST ?? "127.0.0.1";
const pool = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : undefined;

const app = buildApp({ logger: true, pool });
app.addHook("onClose", async () => {
  await pool?.end();
});

try {
  await app.listen({ port, host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
