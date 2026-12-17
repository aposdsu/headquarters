// Acceptance tests for the server half of "a connection breaks,
// HQ notices": the error that reaches error tracking, and the rows the admins'
// counts are read from. The screens are in google-connection.alone.spec.ts.
//
// The Google client already does this, so these pass before the screen's code
// exists: they guard the behaviour the screen and the warning depend on. Fake Google: fake-google.ts.
import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { z } from "zod";
import { createFakeGoogle } from "./fake-google.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const URL_ = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const TOKEN = "1//0g-secret-refresh-token-AbC123xyz";

it("Confirm when HQ notices Google ended an account's access, an error reaches error tracking once, the connection is marked broken and the account's waiting rows say why", async () => {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const client = await load("@root/server/google/client.ts");
  const t = await createTestDb();
  open.push(t);

  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "e2e-internal-client",
    GOOGLE_INTERNAL_CLIENT_SECRET: "e2e-internal-secret",
  };
  const google = createFakeGoogle();
  const captured: unknown[] = [];
  const deps = {
    fetch: google.fetch,
    sleep: async () => {},
    errors: { captureException: (e: unknown) => void captured.push(e) },
    env,
  };
  await tokens.saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: TOKEN,
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );
  for (const key of ["email:1", "email:2"])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await t.db.transaction(async (tx: any) => {
      await outbox.queueSideEffect(tx, { key, kind: "email", payload: {} });
    });
  google.revoke(TOKEN);

  const handlers = {
    email: async () => {
      await client.googleRequest(
        {
          db: t.db,
          account: "sending",
          url: URL_,
          schema: z.object({}),
        },
        deps,
      );
    },
  };
  await outbox.processOutbox(t.db, handlers);

  expect(captured).toHaveLength(1);
  expect((await tokens.getGoogleConnection(t.db, "sending")).status).toBe(
    "broken",
  );
  // What the admins' counts read: pending rows with this exact last_error.
  const rows = (await t.db.select().from(s.outbox)) as {
    doneAt: Date | null;
    lastError: string | null;
  }[];
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.doneAt).toBeNull();
    expect(row.lastError).toBe("HQ's sending Google account needs connecting.");
  }

  // Reconnecting is saving again.
  await tokens.saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "1//0g-new",
      scopes: [],
    },
    env,
  );
  expect((await tokens.getGoogleConnection(t.db, "sending")).status).toBe(
    "connected",
  );
});
