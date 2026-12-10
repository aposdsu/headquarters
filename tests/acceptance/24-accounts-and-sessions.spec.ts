import type { BrowserContext } from "@playwright/test";
import { test, expect } from "../support/test";

// Ticket 24, criterion 5: the end-to-end sign-in helper. The e2e build's
// database is the CI Postgres (DATABASE_URL), migrated and seeded, and the
// build is made with APP_TEST_PAGES=1 so /test/whoami exists.
const SEEDED_EMAIL = "avery.lin@example.test";

test.beforeEach(() => {
  if (process.env.CI) {
    expect(
      process.env.DATABASE_URL,
      "CI must set DATABASE_URL to the Postgres service container",
    ).toBeTruthy();
  } else {
    test.skip(
      !process.env.DATABASE_URL,
      "Needs DATABASE_URL (a migrated, seeded Postgres); there is none locally.",
    );
  }
});

test("Confirm the sign-in helper signs the browser in as a seeded account without any sign-in page", async ({
  context,
}) => {
  // Loaded by variable so the missing helper fails this test, not the typecheck.
  const helper = "../support/auth";
  const { signIn } = (await import(helper)) as {
    signIn: (context: BrowserContext, email: string) => Promise<void>;
  };

  const before = await context.request.get("/test/whoami");
  expect(before.status()).toBe(200);
  expect(await before.json()).toEqual({ email: null });

  await signIn(context, SEEDED_EMAIL);

  const after = await context.request.get("/test/whoami");
  expect(after.status()).toBe(200);
  expect(await after.json()).toEqual({ email: SEEDED_EMAIL });
});
