// Acceptance tests for the one deployment rule code can satisfy:
// given production, when HQ starts, then every required environment variable
// is present and the test-only 'every switch on' setting isn't.
// The rest of the deployment setup (certificate, preview database, Neon compute,
// firewall rule) is checked by hand against the live accounts.
// The list below is the database, sign-in, Neon and QStash variables.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const required = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEON_API_KEY",
  "NEON_PROJECT_ID",
  "QSTASH_URL",
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
];
const complete = Object.fromEntries(required.map((n) => [n, "value"]));

async function check(env: Record<string, string | undefined>) {
  const mod = await import(
    /* @vite-ignore */ resolve(root, "server/features/startup.ts")
  );
  return mod.checkTestSettings(env);
}

describe("Production start-up check", () => {
  it("Confirm HQ starts in production when every required variable is present", async () => {
    await expect(
      check({ VERCEL_ENV: "production", ...complete }),
    ).resolves.toBeUndefined();
  });

  for (const name of required) {
    it(`Confirm HQ refuses to start in production without ${name}, and names it`, async () => {
      const env: Record<string, string | undefined> = {
        VERCEL_ENV: "production",
        ...complete,
      };
      delete env[name];
      await expect(check(env)).rejects.toThrow(name);
      await expect(check({ ...env, [name]: "" })).rejects.toThrow(name);
    });
  }

  it("Confirm HQ refuses to start in production with APP_SWITCHES set, even with every variable present", async () => {
    await expect(
      check({ VERCEL_ENV: "production", ...complete, APP_SWITCHES: "on" }),
    ).rejects.toThrow(/APP_SWITCHES/);
  });

  it("Confirm HQ refuses to start in production with APP_TEST_PAGES set, and names it", async () => {
    await expect(
      check({ VERCEL_ENV: "production", ...complete, APP_TEST_PAGES: "1" }),
    ).rejects.toThrow(/APP_TEST_PAGES/);
  });

  it("Confirm previews and local runs don't need the production variables", async () => {
    await expect(check({ VERCEL_ENV: "preview" })).resolves.toBeUndefined();
    await expect(check({ VERCEL_ENV: "development" })).resolves.toBeUndefined();
    await expect(check({})).resolves.toBeUndefined();
  });
});
