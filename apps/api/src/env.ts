/**
 * Loads the repo-root .env in development. In CI and production the variables are set by the environment,
 * so a missing file is fine. Node 26 has this built in; no dotenv dependency needed.
 */
export function loadEnv(): void {
  try {
    process.loadEnvFile(new URL("../../../.env", import.meta.url));
  } catch {
    // no .env file: rely on the real environment
  }
}
