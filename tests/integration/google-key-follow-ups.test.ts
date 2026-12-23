// What happens around the key that protects the saved Google sign-ins: who is
// told when it can't be used, work that's still held once it can, uploads, and
// connecting an account.
import { randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadProgress } from "@/app/(app)/(shell)/files/upload-progress.tsx";
import { SharedFileUploads } from "@/app/(app)/system/settings/uploads/shared-file-uploads.tsx";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { chapterSettings, outbox } from "@/server/db/schema.ts";
import { GoogleConnectionBroken } from "@/server/google/client.ts";
import { finishConnect } from "@/server/google/connect.ts";
import { askForHeldWork, loadGoogleStatus } from "@/server/google/status.ts";
import {
  readRefreshToken,
  saveGoogleConnection,
} from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import googleWork from "@/server/jobs/work/google-calendars.ts";
import { uploadSetup } from "@/server/shared-files/uploads.ts";
import { startSystemPage } from "@/server/system-page.ts";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

const reported: Error[] = [];
vi.mock("@/server/errors.ts", async (original) => ({
  ...(await original<typeof import("@/server/errors.ts")>()),
  createErrorClient: () => ({
    captureException: (e: unknown) => void reported.push(e as Error),
  }),
}));

const newKey = () => randomBytes(32).toString("base64");
const KEY = newKey();
const env = { GOOGLE_TOKEN_ENCRYPTION_KEY: KEY };
const FILES = "files@example.test";
const connect = (account: "sending" | "files", email: string) =>
  saveGoogleConnection(
    t.db,
    { account, email, refreshToken: "secret-token", scopes: [] },
    env,
  );

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  reported.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", KEY);
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await t.close();
});

it.each([
  ["missing", {}],
  ["changed", { GOOGLE_TOKEN_ENCRYPTION_KEY: newKey() }],
])(
  "reports a %s key to error tracking once for each server, with nothing secret in it",
  async (_, server) => {
    await connect("sending", "notifications@example.test");
    for (let i = 0; i < 3; i++)
      expect(await readRefreshToken(t.db, "sending", server)).toBeNull();
    expect(reported).toHaveLength(1);
    const text = `${reported[0]!.message} ${reported[0]!.stack}`;
    expect(text).toContain("GOOGLE_TOKEN_ENCRYPTION_KEY");
    for (const secret of ["secret-token", KEY, "example.test"])
      expect(text).not.toContain(secret);
  },
);

/** Work that was held while the sending account couldn't be used. */
const hold = (key: string, attempts = 0) =>
  t.db.insert(outbox).values({
    key,
    kind: "email",
    payload: {},
    attempts,
    lastError: new GoogleConnectionBroken("sending").message,
    createdAt: new Date("2027-02-09T03:00:00Z"),
  });

it("counts work still held for an account that works again, and asks for a delivery at most once an hour", async () => {
  await connect("sending", "notifications@example.test");
  const qstash = createFakeQstash();
  const look = async () => {
    const page = startSystemPage({
      db: t.db,
      env,
      fetch: async () => Response.error(),
    });
    await askForHeldWork(t.db, await loadGoogleStatus(t.db, env), qstash);
    return page.google;
  };
  expect(await look()).toMatchObject({ waiting: { emails: 0 } });
  expect(qstash.published).toHaveLength(0);

  await hold("one");
  await hold("two");
  expect((await loadGoogleStatus(t.db, env)).sending).toMatchObject({
    state: "connected",
    waiting: 2,
  });
  for (let i = 0; i < 5; i++)
    expect(await look()).toMatchObject({
      waiting: { emails: 2, oldestAt: new Date("2027-02-09T03:00:00Z") },
    });
  expect(qstash.published).toHaveLength(1);

  pinClock(new Date("2027-02-10T21:00:00Z"));
  await look();
  expect(qstash.published).toHaveLength(2);

  // The delivery carries out what noted the asking, too.
  const { failed } = await processOutbox(t.db, {
    ...googleWork.handlers,
    email: async () => {},
  });
  expect(failed).toBe(0);
  expect(await look()).toMatchObject({ waiting: { emails: 0 } });
});

it("asks for no delivery while the account can't be used, or for work only the daily sweep still tries", async () => {
  await connect("sending", "notifications@example.test");
  await hold("one");
  const qstash = createFakeQstash();
  const other = { GOOGLE_TOKEN_ENCRYPTION_KEY: newKey() };
  await askForHeldWork(t.db, await loadGoogleStatus(t.db, other), qstash);
  await t.db.update(outbox).set({ attempts: 5 });
  await askForHeldWork(t.db, await loadGoogleStatus(t.db, env), qstash);
  expect(qstash.published).toHaveLength(0);
});

it("says uploads aren't working without a usable key, and points to nothing that can't be pressed", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: "filesEmail", value: FILES })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: FILES },
    });
  await connect("files", FILES);
  expect(await uploadSetup(t.db)).toMatchObject({ state: "no-folder" });

  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", "");
  const setup = await uploadSetup(t.db);
  expect(setup).toEqual({ state: "not-working" });

  const settings = renderToStaticMarkup(
    createElement(SharedFileUploads, { setup, picker: null }),
  );
  expect(settings).toContain("System page");
  expect(settings).not.toContain("Settings › Google connection");
  const officer = renderToStaticMarkup(
    createElement(UploadProgress, {
      upload: { state: "not-working", file: new File(["x"], "flyer.pdf") },
      onRetry: () => {},
      onChoose: () => {},
    }),
  );
  expect(officer).toContain("Ask the system admin");
  expect(officer).not.toContain("choose where");
});

it("trades nothing with Google when the key is gone by the time an admin comes back", async () => {
  const asked = vi.fn();
  expect(
    await finishConnect(
      t.db,
      {
        code: "code",
        redirectUri: "https://app.example.test/back",
        account: "sending",
        address: "notifications@example.test",
      },
      { env: {}, fetch: asked as unknown as typeof fetch },
    ),
  ).toEqual({ kind: "failed" });
  expect(asked).not.toHaveBeenCalled();
});
