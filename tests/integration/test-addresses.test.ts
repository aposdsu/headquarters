import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { chapterSettings } from "@/server/db/schema.ts";
import { readBounces } from "@/server/email/bounces.ts";
import { sendEmails } from "@/server/email/send.ts";
import { checkTestSettings } from "@/server/features/startup.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { createTestDb } from "../support/db.ts";

const FAKE = "http://localhost:4010";
const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
  APP_TEST_PAGES: "1",
};

let t: Awaited<ReturnType<typeof createTestDb>> | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  await t?.close();
  t = undefined;
});

it("a server running test pages sends and reads email at the fake Google, or not at all", async () => {
  t = await createTestDb();
  const { db } = t;
  await db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "notifications@example.test" });
  await saveGoogleConnection(
    db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "r",
      scopes: [],
    },
    env,
  );
  const fetch = vi.fn(async (_url: string) =>
    Response.json({ access_token: "a", id: "m" }),
  );
  vi.stubGlobal("fetch", fetch);
  const errors = { captureException: () => {} };
  const send = (deps: Parameters<typeof sendEmails>[1]) =>
    sendEmails(
      {
        db,
        jobKey: "j",
        emails: [
          {
            kind: "group-email",
            to: { address: "pat@example.test" },
            subject: "s",
            text: "t",
            html: "h",
          },
        ],
      },
      deps,
    );

  await expect(send({ env, errors })).rejects.toThrow("GOOGLE_TEST_URL");
  await expect(readBounces(db, { env, errors })).rejects.toThrow(
    "GOOGLE_TEST_URL",
  );
  expect(fetch).not.toHaveBeenCalled();

  const deps = { env: { ...env, GOOGLE_TEST_URL: FAKE }, errors };
  await send(deps);
  await readBounces(db, deps);
  const urls = fetch.mock.calls.map(([url]) => url);
  expect(urls.every((url) => url.startsWith(`${FAKE}/`))).toBe(true);
  expect(urls).toContain(`${FAKE}/gmail/v1/users/me/messages/send`);
  expect(urls.some((url) => url.includes("/messages?q="))).toBe(true);
});

it("HQ won't start in production with a test address set", () => {
  const complete = Object.fromEntries(
    [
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
    ].map((name) => [name, "x"]),
  );
  const production = { ...complete, VERCEL_ENV: "production" };
  expect(() => checkTestSettings(production)).not.toThrow();
  for (const name of [
    "GOOGLE_TEST_URL",
    "GITHUB_TEST_URL",
    "NEON_API_URL",
    "R2_TEST_URL",
    "LINK_TEST_ADDRESS",
  ]) {
    expect(() => checkTestSettings({ ...production, [name]: FAKE })).toThrow(
      name,
    );
  }
});
