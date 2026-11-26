import { buildApp } from "./app.ts";
import { createPool } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { keyFromBase64 } from "./lib/secret-box.ts";
import { mailerFromEnv } from "./mail/mailer.ts";

loadEnv();
const port = Number(process.env.PORT ?? 3000);
// Bind to localhost only: in production the API sits behind the web container and Tailscale (architecture §7).
const host = process.env.HOST ?? "127.0.0.1";
const pool = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : undefined;
const mailer = mailerFromEnv();

// Uploaded agreements and photos must go to the backed-up data volume, never into the app's own folder.
if (process.env.NODE_ENV === "production" && !process.env.FILES_DIR) {
  throw new Error("FILES_DIR must be set in production (see .env.example).");
}
// The API emails invitations, password resets and viewing news itself: without a mail server they would be marked
// sent and never arrive, and without APP_URL their links would point at this machine.
if (process.env.NODE_ENV === "production" && (!mailer || !process.env.APP_URL)) {
  throw new Error("SMTP_HOST and APP_URL must be set in production (see .env.example).");
}

const app = buildApp({
  logger: true,
  pool,
  mailer,
  appUrl: process.env.APP_URL,
  totpKey: process.env.TOTP_KEY ? keyFromBase64(process.env.TOTP_KEY, "TOTP_KEY") : undefined,
  cookieSecret: process.env.SESSION_SECRET || undefined,
  // "true", or the proxy's address or range, e.g. "172.16.0.0/12" for Docker's network (see .env.example).
  trustProxy: process.env.TRUST_PROXY === "true" ? true : process.env.TRUST_PROXY || false,
  filesDir: process.env.FILES_DIR || undefined,
});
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
