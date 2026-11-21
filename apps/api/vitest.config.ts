import { defineConfig } from "vitest/config";

try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // CI provides DATABASE_URL directly; without it the database tests are skipped.
}

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Database tests share one database; run files one at a time.
    fileParallelism: false,
  },
});
