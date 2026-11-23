import { defineConfig } from "vitest/config";

try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // CI provides the variables directly; without DATABASE_URL the database tests are skipped.
}

// Locally, tests use their own database (unitkeeper_test) so they never touch development data.
// In CI the only database is a throwaway one, so DATABASE_URL is used as is.
if (process.env.DATABASE_URL_TEST) process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
if (process.env.DATABASE_URL_OWNER_TEST) process.env.DATABASE_URL_OWNER = process.env.DATABASE_URL_OWNER_TEST;

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    globalSetup: ["./src/test/global-setup.ts"],
    // Database tests share one database; run files one at a time.
    fileParallelism: false,
    // Sign-in tests hash passwords with production-strength Argon2 (64 MB, 3 passes) several times each. That takes
    // about 3 s here and twice that on GitHub's runners, past Vitest's 5 s default; the hashing stays real.
    testTimeout: 20_000,
  },
});
