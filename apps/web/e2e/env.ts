import { fileURLToPath } from "node:url";

/**
 * Where the end-to-end tests run: their own database (`unitkeeper_e2e`, next to `unitkeeper_test` in the same
 * PostgreSQL), their own API on port 3100 and their own web app on 5174, so they never touch development data or
 * the servers you have running on 3000 and 5173.
 */
export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
try {
  process.loadEnvFile(`${ROOT}.env`);
} catch {
  // CI sets the variables directly.
}

function e2eDatabase(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} must be set (see .env.example); the end-to-end tests need the database.`);
  const url = new URL(value);
  url.pathname = "/unitkeeper_e2e";
  return url.toString();
}

export const API_PORT = 3100;
export const WEB_PORT = 5174;
export const OWNER_URL = e2eDatabase("DATABASE_URL_OWNER");
export const APP_URL = e2eDatabase("DATABASE_URL");
/** Written by the setup project (npm run e2e:setup -w @unitkeeper/api); git-ignored. */
export const ACCOUNTS_FILE = `${ROOT}data/e2e-accounts.json`;
export const authFile = (role: "admin" | "agent") =>
  fileURLToPath(new URL(`./.auth/${role}.json`, import.meta.url));
