/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // Phone testing (dev guide §9): Tailscale Serve brings https://<pc>.<tailnet>.ts.net to this server, and the
    // phone's camera only works over HTTPS. Only devices in your own tailnet can reach that name.
    allowedHosts: [".ts.net"],
    // During development the PWA calls the API through this proxy, the same path it uses in production.
    // The end-to-end tests point it at their own API (apps/web/playwright.config.ts).
    proxy: { "/api": process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000" },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
