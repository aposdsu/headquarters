import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { adminsWarning, pushWarning } from "@/server/admins-warning.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  chapterSettings,
  outbox,
  rateLimits,
  scheduledJob,
} from "@/server/db/schema.ts";
import {
  RESET_EMAIL_KIND,
  resetEmailKey,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import { holdEmails } from "@/server/email/limit.ts";
import { sendEmails } from "@/server/email/send.ts";
import { recentSendingState, sendingState } from "@/server/email/state.ts";
import {
  askAgain,
  askAgainAtItsTime,
  askAllAgain,
} from "@/server/google/ask-again.ts";
import {
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  googleRequest,
  GoogleStopped,
} from "@/server/google/client.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  type GoogleAccount,
} from "@/server/google/accounts.ts";
import { countWaiting, loadGoogleStatus } from "@/server/google/status.ts";
import { stoppedWords } from "@/server/google/stopped-words.ts";
import {} from "@/server/google/tokens.ts";
import { tryNow } from "@/server/google/try-now.ts";
import {
  ASK_THE_SYSTEM_ADMIN,
  googleWarning,
} from "@/server/google/warning.ts";
import { processOutbox, WAS_REFUSED } from "@/server/jobs/outbox.ts";
import { dropOldTries } from "@/server/rate-limit.ts";
import { shareUpload, startUpload } from "@/server/shared-files/uploads.ts";
import {
  ASK_AGAIN_KIND,
  clearStopped,
  noteStopped,
  stopsOf,
} from "@/server/stopped.ts";
import { readSystemPage } from "@/server/system-page.ts";
import { createTestDb } from "../support/db.ts";
import { accountSetting, setAccess } from "../support/google-accounts.ts";

// What stops HQ's work at Google: noted at the first refusal, shown until
// something is accepted, and gone with that.

const START = new Date("2027-03-14T16:20:00Z"); // 9:20 AM in Los Angeles
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const CLIENT = {
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};
const env: Record<string, string> = {};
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
  Object.assign(env, CLIENT);
  for (const account of GOOGLE_ACCOUNT_IDS) {
    Object.assign(env, accountSetting(account, `${account}@example.test`));
    await setAccess(t.db, account, {}, env);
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
      /doesn't let the app use this account/,
    ],
    [
      "calendar",
      refuses(403, "quotaExceeded"),
      "limit-calendars",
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
      // What stops everything is over with a read; a limit with a change.
      await (state === "refused" && !reason.endsWith("-full")
        ? askAgain(t.db, account, deps)
        : ask(account));
      const after = (await status())[account];
      expect(after.state).toBe("connected");
      expect(after.stopped).toBeUndefined();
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
      expect(googleWarning(await status())).toMatchObject({
        text: expect.stringContaining("Ask the system admin to fix it."),
      });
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

/** The reset email someone asked for, as Better Auth's hook queues it. */
async function askForReset(id: string) {
  const requestId = crypto.randomUUID();
  await t.db.insert(accounts).values({
    id,
    name: id,
    email: `${id}@example.test`,
  });
  await t.db.insert(outbox).values({
    key: resetEmailKey(requestId),
    kind: RESET_EMAIL_KIND,
    payload: { requestId, accountId: id, url: "https://hq.example.test/r" },
  });
}
const sends = () => calls.filter((c) => c.method === "POST").length;
const handlers = {
  [RESET_EMAIL_KIND]: sendPasswordResetEmail((input) =>
    sendEmails(input, deps),
  ),
  [ASK_AGAIN_KIND]: askAgainAtItsTime(deps),
  "group-email": ({ payload }: { payload: unknown }) =>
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
    ),
  "bounce-check": async () => {},
};
const deliverAll = (forJob?: string) =>
  processOutbox(t.db, handlers, { forJob });
const minutes = (at: Date) => (at.getTime() - START.getTime()) / 60_000;
const jobs = async () =>
  (await t.db.select().from(scheduledJob))
    .filter((j) => j.kind === ASK_AGAIN_KIND && !j.queuedAt)
    .sort((a, b) => a.runAt.getTime() - b.runAt.getTime());
/** The times booked to ask again that haven't come, in minutes from the start. */
const booked = async () => (await jobs()).map((j) => minutes(j.runAt));
/** Plays only what's booked, as if nobody used HQ, up to this many minutes. */
async function nobodySaves(until: number) {
  for (;;) {
    const [next] = await jobs();
    if (!next || minutes(next.runAt) > until) return;
    // QStash may call a moment early.
    pinClock(new Date(next.runAt.getTime() - 30_000));
    await deliverAll(next.key);
    // Asked for when a stop clears.
    await deliverAll();
  }
}

describe("asking again", () => {
  const refuseSignIn = () =>
    Response.json({ error: "invalid_client" }, { status: 401 });

  it("one odd refusal, then nobody saves anything: the password link still goes out in time", async () => {
    let asked = 0;
    signIn = () =>
      asked++ === 0 ? refuseSignIn() : Response.json({ access_token: "a" });
    await askForReset("pat");
    await deliverAll();
    expect(sends()).toBe(0);
    expect(await booked()).toEqual([25]); // 9:45, the first slot after 15 minutes
    await nobodySaves(60);
    expect(sends()).toBe(1);
    expect((await status()).sending.state).toBe("connected");
    const rows = await t.db.select().from(outbox);
    expect(rows.every((r) => r.doneAt)).toBe(true);
  });

  it("asks at growing intervals, one time each, and the daily sweep whatever the time", async () => {
    signIn = refuseSignIn;
    await t.db.insert(outbox).values(
      ["a", "b", "c"].map((key) => ({
        key,
        kind: "group-email",
        payload: { key },
      })),
    );
    let tokens = 0;
    signIn = () => {
      tokens++;
      return refuseSignIn();
    };
    await deliverAll();
    const at = [];
    for (let i = 0; i < 5; i++) {
      const [next] = await booked();
      at.push(next);
      await nobodySaves(next!);
    }
    // 15 minutes, 30, an hour, then two, each to its quarter hour.
    expect(at).toEqual([25, 55, 115, 235, 355]);
    expect(tokens).toBe(6);
    expect(reported).toHaveBeenCalledTimes(1);

    vi.stubGlobal("fetch", deps.fetch);
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    signIn = () => Response.json({ access_token: "a" });
    await askAllAgain(t.db);
    expect(await stopsOf(t.db, ["client"])).toEqual([]);
  });

  it("a new password link gets its one try at once, and when it goes the rest follow", async () => {
    signIn = refuseSignIn;
    await t.db
      .insert(outbox)
      .values({ key: "a", kind: "group-email", payload: { key: "a" } });
    await deliverAll();
    pinClock(new Date(START.getTime() + 2 * 60_000));
    let tokens = 0;
    signIn = () => {
      tokens++;
      return refuseSignIn();
    };
    await askForReset("pat");
    await deliverAll();
    await deliverAll();
    expect(tokens).toBe(1);

    signIn = () => Response.json({ access_token: "a" });
    await askForReset("sam");
    await deliverAll();
    await deliverAll();
    expect(sends()).toBe(3);
  });

  it.each([
    ["Google is down", () => new Response("{}", { status: 503 })],
    ["the API is off", refuses(403, "accessNotConfigured")],
  ])("stays stopped and books another time when %s", async (_, answer) => {
    api = refuses(403, "domainPolicy");
    await expect(ask("sending")).rejects.toThrow();
    api = answer;
    await nobodySaves(25);
    expect(await booked()).toEqual([40]);
    expect((await status()).sending.stopped!.since).toEqual(START);
  });
});

describe("one change Google always refuses", () => {
  /** A second apart, so the oldest goes first however the database keeps them. */
  const change = (key: string, i: number) => ({
    key,
    kind: "change",
    payload: { key },
    createdAt: new Date(START.getTime() + i * 1000),
  });
  const work = {
    ...handlers,
    change: async ({ payload }: { payload: unknown }) => {
      const { key } = payload as { key: string };
      await googleRequest(
        {
          db: t.db,
          account: "calendar",
          url: `https://www.googleapis.com/calendar/v3/calendars/${key}/events`,
          method: "POST",
          schema: z.object({}),
        },
        deps,
      );
    },
  };
  const deliver = (forJob?: string) => processOutbox(t.db, work, { forJob });
  const left = async () =>
    (await t.db.select().from(outbox))
      .filter((r) => r.kind === "change" && !r.doneAt)
      .map((r) => [r.key, r.attempts] as const)
      .sort(([a], [b]) => a.localeCompare(b));
  /** The last time booked: an earlier one finds that it's not due yet. */
  async function itsTime() {
    const next = (await jobs()).at(-1);
    pinClock(next!.runAt);
    await deliver(next!.key);
  }

  it("uses its own tries, and the work behind it gets through", async () => {
    api = () =>
      calls.at(-1)!.url.includes("/bad/")
        ? refuses(403, "domainPolicy")()
        : works();
    await t.db.insert(outbox).values(["bad", "one", "two"].map(change));
    await deliver();
    expect(await left()).toEqual([
      ["bad", 0],
      ["one", 0],
      ["two", 0],
    ]);
    await itsTime(); // The small read works, so everything may go.
    expect(await left()).toEqual([["bad", 1]]);
    // What comes later isn't held up by it either.
    await t.db.insert(outbox).values(change("three", 3));
    await deliver();
    expect(await left()).toEqual([["bad", 2]]);
    // Nor by the stop its second refusal left.
    expect(await stopsOf(t.db, ["calendar"])).toHaveLength(1);
    await t.db.insert(outbox).values(change("four", 4));
    await deliver();
    expect(await left()).toEqual([["bad", 3]]);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it("three of them at the front don't hold up what's behind for more than two rounds", async () => {
    api = () =>
      /\/bad\d\//.test(calls.at(-1)!.url)
        ? refuses(403, "domainPolicy")()
        : works();
    await t.db
      .insert(outbox)
      .values(["bad1", "bad2", "bad3", "one", "two"].map(change));
    await deliver();
    for (let round = 0; round < 2; round++) {
      await itsTime();
      await deliver();
      // QStash calls again for what failed, with the others still waiting.
      await deliver();
    }
    const waiting = async () => (await left()).map(([key]) => key);
    const bad = ["bad1", "bad2", "bad3"];
    expect(await waiting()).toEqual(bad);

    // What's saved after a round goes at once, however many bad ones there are.
    await t.db.insert(outbox).values(change("soon", 5));
    await deliver();
    expect(await waiting()).toEqual(bad);
    // And hours after it worked, when a bad one is the first to be refused.
    await askAgain(t.db, "calendar", { ...deps, evenIfStopped: true });
    expect(await stopsOf(t.db, ["calendar"])).toEqual([]);
    pinClock(new Date(now().getTime() + 3 * HOUR));
    await deliver();
    expect(await stopsOf(t.db, ["calendar"])).toHaveLength(1);
    await t.db.insert(outbox).values(change("later", 6));
    await deliver();
    expect(await waiting()).toEqual(bad);
  });

  it("isn't mistaken for an account that refuses every change: that waits longer each time", async () => {
    api = () =>
      calls.at(-1)!.method === "GET" ? works() : refuses(403, "domainPolicy")();
    await t.db.insert(outbox).values(["a", "b", "c"].map(change));
    await deliver();
    const { count: first } = await asked();
    calls = [];
    await itsTime();
    await deliver();
    // It's asked, then two tried, and the third waits with the second.
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST", "POST"]);
    expect(await left()).toEqual([
      ["a", 1],
      ["b", 0],
      ["c", 0],
    ]);
    expect((await asked()).count).toBeGreaterThan(first);
    expect((await status()).calendar.stopped!.since).toEqual(START);
    expect(reported).toHaveBeenCalledTimes(1);

    // Once every change was refused itself, one of them tries each time.
    for (let round = 0; round < 2; round++) {
      calls = [];
      await itsTime();
      await deliver();
      await deliver();
      expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    }
    // What's saved then finds out for the rest that it's the account.
    await t.db.insert(outbox).values(["d", "e", "f"].map(change));
    calls = [];
    await deliver();
    await deliver();
    expect(calls).toHaveLength(1);
  });
  const asked = async () =>
    (await t.db.select().from(rateLimits)).find(
      (r) => r.key === "asked-while-stopped|calendar",
    )!;
});

it("counts work that was refused itself, whatever it waits for now", async () => {
  await t.db.insert(outbox).values(
    [
      new GoogleConnectionBroken("sending"),
      new GoogleNeedsPermission("sending"),
      new GoogleStopped("sending", "gmail-off"),
    ].map(({ message }, i) => ({
      key: `${i}`,
      kind: "group-email",
      payload: {},
      lastError: `${message} ${WAS_REFUSED}`,
    })),
  );
  expect(await countWaiting(t.db, "sending")).toBe(3);
  expect(await countWaiting(t.db, "calendar")).toBe(0);
});

it("counts work saved with the app's earlier name", async () => {
  await t.db.insert(outbox).values(
    [
      "HQ's sending Google account needs connecting.",
      "HQ's sending Google account needs a permission.",
      "Google doesn't let HQ use its sending account for now.",
    ].map((lastError, i) => ({
      key: `${i}`,
      kind: "group-email",
      payload: {},
      lastError,
    })),
  );
  expect(await countWaiting(t.db, "sending")).toBe(3);
});

it("a read whose account is due, but not HQ's own sign-in details, books another time", async () => {
  api = refuses(403, "domainPolicy");
  await expect(ask("calendar")).rejects.toThrow();
  pinClock(new Date(START.getTime() + 20 * 60_000));
  signIn = () => Response.json({ error: "invalid_client" }, { status: 401 });
  await expect(ask("files")).rejects.toThrow();
  const calendars = async () =>
    (await jobs())
      .filter((j) => j.key.includes(":calendar:"))
      .map((j) => minutes(j.runAt));
  expect(await calendars()).toEqual([25]);
  const [due] = await jobs();
  pinClock(due!.runAt);
  await deliverAll(due!.key);
  expect(await calendars()).toEqual([40]);
});

it("two different refusals at the same moment are both noted, and the next leaves one", async () => {
  await Promise.all([
    noteStopped(t.db, "sending", "gmail-off"),
    noteStopped(t.db, "sending", "sign-in"),
  ]);
  expect(
    (await status()).sending.stopped ?? (await status()).sending.brokenAt,
  ).toBeTruthy();
  await noteStopped(t.db, "sending", "not-allowed");
  expect(await stopsOf(t.db, ["sending"])).toEqual([
    { service: "sending", reason: "not-allowed", since: START },
  ]);
});

it("the daily sweep books a time to ask when none is left", async () => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", deps.fetch);
  signIn = () => Response.json({ error: "invalid_client" }, { status: 401 });
  await expect(ask("files")).rejects.toThrow();
  // The server that was asking stopped before it could book the next.
  await t.db.delete(scheduledJob);
  await askAllAgain(t.db);
  await askAllAgain(t.db);
  expect(await booked()).toEqual([25]);
});

it("the password page's answer is read once in half a minute, and again after a failure", async () => {
  const read = vi.fn(async () => "works" as const);
  const failing = vi.fn(async () => {
    throw new Error("no database");
  });
  await expect(recentSendingState(failing)).rejects.toThrow();
  for (let i = 0; i < 5; i++) await recentSendingState(read);
  expect(read).toHaveBeenCalledTimes(1);
  pinClock(new Date(START.getTime() + 30_000));
  await recentSendingState(read);
  expect(read).toHaveBeenCalledTimes(2);
});

it("a refused sign-in reads as disconnected, with since when, until it works or it's connected again", async () => {
  for (const again of ["works", "connected"]) {
    api = refuses(401, "authError");
    await expect(ask("calendar")).rejects.toThrow();
    const { calendar } = await status();
    expect(calendar).toMatchObject({
      state: "broken",
      brokenAt: now(),
      missingAccess: false,
    });
    expect(googleWarning(await status())).toMatchObject({
      lead: "The app can't update calendars.",
      text: `Google ended its access to the calendar account. ${ASK_THE_SYSTEM_ADMIN}`,
    });
    api = works;
    if (again === "works") {
      pinClock(new Date(START.getTime() + HOUR));
      await askAgain(t.db, "calendar", deps);
      expect((await status()).calendar.state).toBe("connected");
      // Long enough after that the next refusal is one of its own.
      pinClock(new Date(START.getTime() + 3 * HOUR));
    } else {
      Object.assign(
        env,
        accountSetting("calendar", "calendar@example.test", "r2"),
      );
    }
    expect((await status()).calendar.state).toBe("connected");
  }
});

it("a limit on one kind of calendar change isn't over when another kind works", async () => {
  const change = (path: string, { method = "POST", body = {} } = {}) =>
    googleRequest(
      {
        db: t.db,
        account: "calendar",
        url: `https://www.googleapis.com/calendar/v3/calendars${path}`,
        method,
        body,
        schema: z.object({}),
      },
      deps,
    );
  const invite = () =>
    change("/c/events?sendUpdates=all", {
      body: { attendees: [{ email: "pat@example.test" }] },
    });
  api = refuses(403, "quotaExceeded");
  await expect(invite()).rejects.toThrow();
  api = works;
  await change("/c/events?sendUpdates=none");
  // Nobody is invited to this one.
  await change("/c/events?sendUpdates=all", { body: { attendees: [] } });
  await change("/c/acl");
  await change("");
  expect((await status()).calendar.state).toBe("paused");
  await invite();
  expect((await status()).calendar.state).toBe("connected");

  api = refuses(403, "quotaExceeded");
  await expect(change("")).rejects.toThrow();
  api = works;
  await change("/c", { method: "PATCH" });
  await change("/c", { method: "DELETE" });
  expect((await status()).calendar.state).toBe("paused");
  await change("");
  expect((await status()).calendar.state).toBe("connected");
});

it("email counts as stopped for the permission to send, not for the one to read", async () => {
  api = refuses(403, "insufficientPermissions");
  await expect(ask("sending", "GET")).rejects.toThrow();
  expect(await sendingState(t.db, env)).toBe("works");
  expect(googleWarning(await status())).toBeNull();
  await expect(ask("sending")).rejects.toThrow();
  expect(await sendingState(t.db, env)).toBe("stopped");
  // Admins hear of it too, and whom to ask.
  const warning = googleWarning(await status());
  expect(warning).toMatchObject({
    lead: "The app can't send email.",
    text: "It doesn't have permission to send from the sending account. Ask the system admin to fix it. The System page tells them how.",
  });
  const page = await readSystemPage({ db: t.db, env, fetch: deps.fetch });
  expect(page.needsLook).toContainEqual({ kind: "sending-cant-send" });

  // A limit from before never clears, since no email goes through to end it.
  await holdEmails(t.db, { kind: "sending", retryAt: null });
  const held = await readSystemPage({ db: t.db, env, fetch: deps.fetch });
  expect(held.emails).not.toHaveProperty("held");
  const kinds = held.needsLook.map((l) => l.kind);
  expect(kinds).toContain("sending-cant-send");
  expect(kinds).not.toContain("emails-held");
  expect(await sendingState(t.db, env)).toBe("stopped");
});

it("Try now asks nothing when nothing is stopped, only so often, and as an account that can answer", async () => {
  expect(await tryNow(t.db, "client", deps)).toMatchObject({ works: true });
  expect(calls).toEqual([]);

  api = refuses(403, "domainPolicy");
  await expect(ask("sending")).rejects.toThrow();
  signIn = () => Response.json({ error: "invalid_client" }, { status: 401 });
  await expect(ask("files")).rejects.toThrow();
  signIn = () => Response.json({ access_token: "a" });
  calls = [];
  api = works;
  expect(await tryNow(t.db, "client", deps)).toMatchObject({ works: true });
  expect(calls.map((c) => c.url)).toEqual([
    expect.stringContaining("/calendars/primary/"),
  ]);

  api = refuses(403, "domainPolicy");
  calls = [];
  for (let i = 0; i < 8; i++) await tryNow(t.db, "sending", deps);
  expect(calls).toHaveLength(5);
});

it("Try now says what the page does when Google's answer is about the read or a permission", async () => {
  const pressed = async (
    account: "sending" | "calendar",
    answer: () => Response,
  ) => {
    api = refuses(403, "domainPolicy");
    await expect(ask(account)).rejects.toThrow();
    api = answer;
    const tried = await tryNow(t.db, account, deps);
    const { state, missingAccess } = (await status())[account];
    return { tried, state, missingAccess };
  };
  const works = { works: true, emails: 0, calendarChanges: 0 };
  // Google answered as the account, so it isn't stopped anymore.
  expect(await pressed("calendar", refuses(404, "notFound"))).toEqual({
    tried: works,
    state: "connected",
    missingAccess: false,
  });
  // Refusing the account its own calendar or mailbox isn't about the read.
  for (const [account, answer, why] of [
    ["calendar", refuses(403, "forbidden"), "refused"],
    ["calendar", refuses(403, "accessNotConfigured"), "refused"],
    ["calendar", refuses(403, "rateLimitExceeded"), "no-answer"],
    ["sending", refuses(400, "failedPrecondition"), "refused"],
  ] as const) {
    expect(await pressed(account, answer)).toEqual({
      tried: { works: false, why },
      state: "refused",
      missingAccess: false,
    });
  }
  const noPermission = refuses(403, "insufficientPermissions");
  expect(await pressed("calendar", noPermission)).toEqual({
    tried: { works: false, why: "refused" },
    state: "connected",
    missingAccess: true,
  });
  // Only its mailbox can't be read: email goes out.
  expect(await pressed("sending", noPermission)).toMatchObject({
    tried: works,
    missingAccess: true,
  });
  // Its mailbox can be read, but no email can go out.
  api = noPermission;
  await expect(ask("sending")).rejects.toThrow();
  expect(
    await pressed("sending", () => Response.json({ id: "x" })),
  ).toMatchObject({
    tried: { works: false, why: "refused" },
    state: "connected",
  });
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

  // Refused while the file was on its way: it's still added, or taken back.
  api = refuses(403, "domainPolicy");
  await expect(ask("files")).rejects.toThrow();
  api = works;
  expect(await shareUpload(t.db, "x")).toBe("shared");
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
  expect(await sendingState(t.db, env)).toBe("stopped");
  expect(googleWarning(await status())).toEqual({
    lead: "The app can't send email.",
    text: "Google Workspace has Gmail turned off for the sending account. 3 emails are waiting. Ask whoever manages the chapter's Google Workspace to turn it on.",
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
  expect(await sendingState(t.db, env)).toBe("works");
});

it("one warning shows at a time: Google's, then late reminders, then push", async () => {
  const warned = async () =>
    (await adminsWarning(t.db, { push: true, env: { ...env, ...pushKeys } }))
      ?.lead;
  const pushKeys = { VAPID_PUBLIC_KEY: "x", VAPID_PRIVATE_KEY: "y" };
  api = refuses(403, "domainPolicy");
  await expect(ask("sending")).rejects.toThrow();
  await noteStopped(t.db, "jobs", "token-refused");
  expect(await warned()).toBe("The app can't send email.");
  await clearStopped(t.db, "sending", { by: "read" });
  expect(await warned()).toBe("Reminders may go out late.");
  await clearStopped(t.db, "jobs", { by: "read" });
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
    /The app tries again at 9:45 AM, and sends the rest once one goes through\.$/,
  );
  // It clears by itself, so no admin is warned.
  expect(googleWarning(await status())).toBeNull();

  pinClock(new Date(START.getTime() + HOUR));
  expect((await status()).sending.state).toBe("paused");
  expect(await sendingState(t.db, env)).toBe("paused");
  expect((await wordsFor("sending"))!.line).toMatch(
    /The app is trying again now\.$/,
  );
  api = works;
  await send();
  expect((await status()).sending.state).toBe("connected");
});
