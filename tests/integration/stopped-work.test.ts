import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { adminsWarning, pushWarning } from "@/server/admins-warning.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { chapterSettings, outbox } from "@/server/db/schema.ts";
import { sendEmails } from "@/server/email/send.ts";
import { emailState } from "@/server/email/state.ts";
import { googleRequest } from "@/server/google/client.ts";
import { GOOGLE_ACCOUNTS } from "@/server/google/connect.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import { stoppedWords } from "@/server/google/stopped-words.ts";
import {
  saveGoogleConnection,
  type GoogleAccount,
} from "@/server/google/tokens.ts";
import { tryNow } from "@/server/google/try-now.ts";
import { googleWarning } from "@/server/google/warning.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { dropOldTries } from "@/server/rate-limit.ts";
import { startUpload } from "@/server/shared-files/uploads.ts";
import { clearStopped, noteStopped, stopsOf } from "@/server/stopped.ts";
import { createTestDb } from "../support/db.ts";

// What stops HQ's work at Google: noted at the first refusal, shown until
// something is accepted, and gone with that.

const START = new Date("2027-03-14T16:20:00Z"); // 9:20 AM in Los Angeles
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};
const URLS: Record<GoogleAccount, string> = {
  sending: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
  calendar: "https://www.googleapis.com/calendar/v3/calendars",
  files:
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable",
};

let t: Awaited<ReturnType<typeof createTestDb>>;
/** Google's answer to a sign-in, and to everything else. */
let signIn: () => Response;
let api: () => Response;
let calls: { url: string; method: string }[];
const reported = vi.fn();

const works = () => Response.json({ id: "x" });
const refuses =
  (status: number, reason: string): (() => Response) =>
  () =>
    Response.json(
      { error: { code: status, errors: [{ reason }] } },
      { status },
    );
const deps = {
  env,
  errors: { captureException: reported },
  sleep: async () => {},
  fetch: (async (url: string, init?: RequestInit) => {
    if (url.startsWith("https://oauth2.")) return signIn();
    calls.push({ url, method: init?.method ?? "GET" });
    return api();
  }) as typeof fetch,
};

beforeEach(async () => {
  t = await createTestDb();
  pinClock(START);
  signIn = () => Response.json({ access_token: "a" });
  api = works;
  calls = [];
  reported.mockReset();
  for (const account of ["sending", "calendar", "files"] as const) {
    const email = `${account}@example.test`;
    await t.db
      .insert(chapterSettings)
      .values({ name: `${account}Email`, value: email });
    await saveGoogleConnection(
      t.db,
      {
        account,
        email,
        refreshToken: "r",
        scopes: GOOGLE_ACCOUNTS[account].scopes,
      },
      env,
    );
  }
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

const ask = (account: GoogleAccount, method = "POST") =>
  googleRequest(
    { db: t.db, account, url: URLS[account], method, schema: z.object({}) },
    deps,
  );
const status = () => loadGoogleStatus(t.db, env);
const wordsFor = async (account: GoogleAccount) =>
  stoppedWords((await status())[account].stopped!, {
    timeZone: "America/Los_Angeles",
    systemAdmin: true,
  });

describe("each refusal that only a person or time can change", () => {
  it.each<
    [GoogleAccount, () => Response, string, "refused" | "paused", RegExp]
  >([
    [
      "sending",
      refuses(403, "domainPolicy"),
      "gmail-off",
      "refused",
      /Gmail turned off .* since Mar 14 at 9:20 AM\.$/,
    ],
    [
      "calendar",
      refuses(403, "domainPolicy"),
      "not-allowed",
      "refused",
      /doesn't let HQ use this account/,
    ],
    [
      "calendar",
      refuses(403, "quotaExceeded"),
      "limit",
      "paused",
      /calendar changes was reached on Mar 14 .* by Mon, Mar 15 at 6:00 AM\.$/,
    ],
    [
      "files",
      refuses(403, "storageQuotaExceeded"),
      "storage-full",
      "refused",
      /Google storage is full/,
    ],
    [
      "files",
      refuses(403, "teamDriveFileLimitExceeded"),
      "drive-full",
      "refused",
      /as many files as Google allows/,
    ],
  ])(
    "%s: %s is noted once, with when it began, until something is accepted",
    async (account, refusal, reason, state, says) => {
      api = refusal;
      await expect(ask(account)).rejects.toThrow();
      pinClock(new Date(START.getTime() + 2 * DAY));
      await expect(ask(account)).rejects.toThrow();
      // The daily cleaning keeps it, however old it is.
      await dropOldTries({ db: t.db, qstash: null });
      expect((await status())[account]).toMatchObject({
        state,
        stopped: { reason, since: START },
      });
      expect(reported).toHaveBeenCalledTimes(1);
      pinClock(START);
      expect((await wordsFor(account))!.line).toMatch(says);

      pinClock(new Date(START.getTime() + 2 * DAY + HOUR));
      api = works;
      await ask(account);
      const now = (await status())[account];
      expect(now.state).toBe("connected");
      expect(now.stopped).toBeUndefined();
      // The other accounts were never in it.
      expect(await stopsOf(t.db, ["sending", "calendar", "files"])).toEqual([]);
    },
  );

  it("HQ's own sign-in details stop every account, and one answer brings them all back", async () => {
    for (const [answer, reason] of [
      ["invalid_client", "refused"],
      ["deleted_client", "deleted"],
    ]) {
      signIn = () => Response.json({ error: answer }, { status: 401 });
      await expect(ask("calendar")).rejects.toThrow();
      const all = Object.values(await status());
      expect(all.map((a) => a.state)).toEqual(Array(3).fill("not-working"));
      expect(all[0]!.stopped!.reason).toBe(reason);
      expect(googleWarning(await status())).toMatchObject({ noLink: true });
      signIn = () => Response.json({ access_token: "a" });
      expect(await tryNow(t.db, "client", deps)).toMatchObject({ works: true });
      expect((await status()).sending.state).toBe("connected");
    }
    const { GOOGLE_INTERNAL_CLIENT_SECRET: _, ...without } = env;
    await expect(
      googleRequest(
        { db: t.db, account: "files", url: URLS.files, schema: z.object({}) },
        { ...deps, env: without },
      ),
    ).rejects.toThrow();
    expect((await loadGoogleStatus(t.db, without)).files.stopped!.reason).toBe(
      "missing",
    );
    // Put back, it's asked at once, with nothing to say meanwhile.
    expect((await status()).files.state).toBe("connected");
    await ask("files");
    expect(await stopsOf(t.db, ["client"])).toEqual([]);
  });

  it.each([
    ["one refused request", refuses(400, "badRequest")],
    ["Google being down", () => new Response("{}", { status: 503 })],
    ["too fast", refuses(429, "rateLimitExceeded")],
  ])("%s isn't one", async (_, answer) => {
    api = answer;
    await expect(ask("calendar")).rejects.toThrow();
    expect((await status()).calendar.state).toBe("connected");
  });
});

it("a limit on calendar changes stays while reading works, and full storage while files are only read", async () => {
  api = refuses(403, "quotaExceeded");
  await expect(ask("calendar")).rejects.toThrow();
  api = refuses(403, "storageQuotaExceeded");
  await expect(ask("files")).rejects.toThrow();
  api = works;
  await ask("calendar", "GET");
  await googleRequest(
    {
      db: t.db,
      account: "files",
      url: "https://www.googleapis.com/drive/v3/files/x",
      method: "PATCH",
      schema: z.object({}),
    },
    deps,
  );
  expect((await status()).calendar.state).toBe("paused");
  expect((await status()).files.state).toBe("refused");
});

it("an upload says why it can't go, asks each time, and clears it when one starts", async () => {
  const start = () =>
    startUpload(t.db, {
      name: "a.pdf",
      folderId: "folder",
      size: 1,
      contentType: "application/pdf",
    });
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubGlobal("fetch", deps.fetch);
  api = refuses(403, "domainPolicy");
  expect(await start()).toBe("not-allowed");
  expect(await start()).toBe("not-allowed");
  expect(calls).toHaveLength(2);
  signIn = () => Response.json({ error: "invalid_client" }, { status: 401 });
  expect(await start()).toBe("not-working");
  signIn = () => Response.json({ access_token: "a" });
  api = () =>
    new Response("{}", {
      headers: { location: "https://upload.example.test" },
    });
  expect(await start()).toEqual({
    sessionUrl: "https://upload.example.test",
  });
  expect(await stopsOf(t.db, ["client", "files"])).toEqual([]);
});

it("held emails wait without a try, are counted, and go out once Try now finds it works", async () => {
  api = refuses(403, "domainPolicy");
  const send = ({ payload }: { payload: unknown }) =>
    sendEmails(
      {
        db: t.db,
        jobKey: (payload as { key: string }).key,
        emails: [
          {
            kind: "group-email",
            to: { address: `${(payload as { key: string }).key}@example.test` },
            subject: "s",
            text: "t",
            html: "h",
          },
        ],
      },
      deps,
    );
  const deliver = () =>
    processOutbox(t.db, {
      "group-email": send,
      "bounce-check": async () => {},
    });
  await t.db.insert(outbox).values(
    ["a", "b", "c"].map((key) => ({
      key,
      kind: "group-email",
      payload: { key },
    })),
  );
  expect(await deliver()).toMatchObject({ failed: 0, processed: 0 });
  await deliver();
  // One asked for them all, and again only a quarter of an hour later.
  expect(calls).toHaveLength(1);
  expect((await status()).sending.waiting).toBe(3);
  expect(await emailState(t.db, env)).toBe("stopped");
  expect(googleWarning(await status())).toEqual({
    lead: "HQ can't send email.",
    text: "Google Workspace has Gmail turned off for the sending account. 3 emails are waiting. Ask whoever manages the chapter's Google Workspace to turn it on.",
    noLink: true,
  });

  expect(await tryNow(t.db, "sending", deps)).toEqual({
    works: false,
    why: "refused",
  });
  expect((await status()).sending.stopped!.since).toEqual(START);
  // It asks with a read, never by sending.
  expect(calls.at(-1)!.method).toBe("GET");
  api = () => new Response("{}", { status: 500 });
  expect(await tryNow(t.db, "sending", deps)).toEqual({
    works: false,
    why: "no-answer",
  });
  api = works;
  expect(await tryNow(t.db, "sending", deps)).toEqual({
    works: true,
    emails: 3,
    calendarChanges: 0,
  });
  expect(await deliver()).toMatchObject({ processed: 3 });
  expect((await status()).sending.waiting).toBe(0);
  expect(await emailState(t.db, env)).toBe("works");
});

it("one warning shows at a time: Google's, then late reminders, then push", async () => {
  const warned = async () =>
    (await adminsWarning(t.db, { push: true, env: { ...env, ...pushKeys } }))
      ?.lead;
  const pushKeys = { VAPID_PUBLIC_KEY: "x", VAPID_PRIVATE_KEY: "y" };
  api = refuses(403, "domainPolicy");
  await expect(ask("sending")).rejects.toThrow();
  await noteStopped(t.db, "jobs", "token-refused");
  expect(await warned()).toBe("HQ can't send email.");
  await clearStopped(t.db, "sending");
  expect(await warned()).toBe("Reminders may go out late.");
  await clearStopped(t.db, "jobs");
  expect(await warned()).toBe("Push notifications have stopped.");
  expect(await adminsWarning(t.db, { push: false, env })).toBeNull();
});

it.each([
  ["nothing is wrong", {}, null],
  [
    "one maker refuses the key and another takes it",
    { refused: [{ maker: "Apple", since: START }], reached: 3 },
    "Some devices don't get push notifications.",
  ],
  [
    "no device has the key",
    { devices: 0, reached: 0, otherKey: 4 },
    "Push notifications have stopped.",
  ],
  ["some devices already have the new key", { otherKey: 4 }, null],
])("the push warning when %s", (_, status, lead) => {
  const fine = {
    keysWrong: false,
    refused: [],
    devices: 5,
    reached: 5,
    otherKey: 0,
  };
  expect(pushWarning({ ...fine, ...status })?.lead ?? null).toBe(lead);
});

it("email stays paused past the time HQ asks again, until one goes through", async () => {
  api = () =>
    Response.json(
      { error: { code: 429, message: "Too many requests (Mail sending)" } },
      { status: 429 },
    );
  const send = () =>
    sendEmails(
      {
        db: t.db,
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
  await expect(send()).rejects.toThrow();
  expect((await wordsFor("sending"))!.line).toMatch(
    /HQ tries again at 9:45 AM, and sends the rest once one goes through\.$/,
  );
  // It clears by itself, so no admin is warned.
  expect(googleWarning(await status())).toBeNull();

  pinClock(new Date(START.getTime() + HOUR));
  expect((await status()).sending.state).toBe("paused");
  expect(await emailState(t.db, env)).toBe("paused");
  expect((await wordsFor("sending"))!.line).toMatch(
    /HQ is trying again now\.$/,
  );
  api = works;
  await send();
  expect((await status()).sending.state).toBe("connected");
});
