import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside Cloudflare's runtime, with a chapter's object and a
// pretend bucket of their own for each test file.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: { MESSAGES_SECRET: "made-up-secret-for-the-tests-only" },
      },
    }),
  ],
  test: { include: ["tests/**/*.test.ts"] },
});
