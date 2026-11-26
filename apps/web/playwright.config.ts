import { defineConfig, devices } from "@playwright/test";
import { API_PORT, APP_URL, ROOT, WEB_PORT } from "./e2e/env.ts";

const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

// Test plan §2: end-to-end tests run on a phone and a desktop viewport, against their own API and database
// (e2e/env.ts). The setup project prepares the database and signs the Admin and the Agent in once; the other
// projects reuse those sessions.
export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // A missing element fails within 10 s instead of using up the whole test.
  use: { baseURL: WEB_URL, trace: "on-first-retry", actionTimeout: 10_000 },
  // Setup is listed last but runs first (the others depend on it). The --ui window shows only the first project
  // until you tick others under Filter → Projects, so the first one is a real one.
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] }, dependencies: ["setup"] },
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
      dependencies: ["setup"],
    },
    { name: "setup", testMatch: /.*\.setup\.ts/ },
  ],
  webServer: [
    {
      // Ready once it listens: its health check answers 503 until the setup project has created the database.
      command: "npm run start -w @unitkeeper/api",
      cwd: ROOT,
      port: API_PORT,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL: APP_URL,
        APP_URL: WEB_URL,
        FILES_DIR: `${ROOT}data/e2e-files`,
      },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `npm run dev -- --port ${WEB_PORT}`,
      url: WEB_URL,
      env: { API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
