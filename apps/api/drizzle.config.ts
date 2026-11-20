import { defineConfig } from "drizzle-kit";

try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // CI sets the variables directly.
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./src/db/migrations",
  // Migrations run as the schema owner, never as the app role (schema.sql "Database roles").
  dbCredentials: { url: process.env.DATABASE_URL_OWNER ?? "" },
  strict: true,
  verbose: true,
});
