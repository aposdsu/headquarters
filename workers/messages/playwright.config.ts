import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Opens a connection in each browser engine against the service run the way it's
// run by hand, with the made-up values in example.vars.

// Its own port, so it never finds a service someone else is running. Set
// MESSAGES_PORT when another worktree on this computer is using it.
const port = Number(process.env.MESSAGES_PORT ?? 8797);
const address = `http://127.0.0.1:${port}`;

// What the service saves goes in a folder that's removed afterwards. The config
// is read again by each worker, which keeps the first one's.
if (!process.env.MESSAGES_STATE) {
  const made = mkdtempSync(path.join(tmpdir(), "messages-browsers-"));
  process.env.MESSAGES_STATE = made;
  process.on("exit", () => {
    try {
      rmSync(made, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Windows can still hold a file of a server that just stopped.
    }
  });
}

export default defineConfig({
  testDir: "./tests/browsers",
  workers: 1,
  use: { baseURL: address },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
  webServer: {
    command: `pnpm exec wrangler dev --env-file example.vars --ip 127.0.0.1 --port ${port} --inspector-port 0 --persist-to "${process.env.MESSAGES_STATE}"`,
    url: `${address}/v1/status`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
