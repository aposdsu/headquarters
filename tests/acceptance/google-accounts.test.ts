// Acceptance tests for HQ's own Google accounts, server side. Each is a setting
// of the server: what it takes to count as set up, what HQ notes and reports
// when Google ends an account's access, how a new token starts afresh, and what
// the admins' warning says. The screens are in google-accounts.alone.spec.ts.
// Fake Google: fake-google.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ACCOUNT_SETTING,
  accountSetting,
  setAccess,
} from "../support/google-accounts.ts";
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
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
});

const URL_ = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const TOKEN = "1//0g-secret-refresh-token-AbC123xyz";
const NEW_TOKEN = "1//0g-another-secret-token-Zz9";
const EMAIL = "notifications@example.test";
const HELD = "The app's sending Google account needs connecting.";
const ASK = "Ask the system admin to fix it. The System page tells them how.";

const CLIENT = {
  GOOGLE_INTERNAL_CLIENT_ID: "e2e-internal-client",
  GOOGLE_INTERNAL_CLIENT_SECRET: "e2e-internal-secret",
};
/** A server's settings, with the sending account holding this token. */
const server = (token = TOKEN): Record<string, string> => ({
  ...CLIENT,
  ...accountSetting("sending", EMAIL, token),
});

async function world(env = server()) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const client = await load("@root/server/google/client.ts");
  const status = await load("@root/server/google/status.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const google = createFakeGoogle();
  google.respond(URL_, { status: 200, json: {} });
  const captured: Error[] = [];
  const call = (settings = env, url = URL_, method = "GET") =>
    client.googleRequest(
      { db, account: "sending", url, method, schema: z.object({}) },
      {
        fetch: google.fetch,
        sleep: async () => {},
        errors: { captureException: (e: Error) => void captured.push(e) },
        env: settings,
      },
    );
  const queue = async (...keys: string[]) => {
    for (const key of keys)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await db.transaction(async (tx: any) => {
        await outbox.queueSideEffect(tx, { key, kind: "email", payload: {} });
      });
  };
  const deliver = (settings = env) =>
    outbox.processOutbox(db, {
      email: async () => {
        await call(settings);
      },
    });
  const rows = async () =>
    (await db.select().from(s.outbox)) as {
      doneAt: Date | null;
      attempts: number;
      lastError: string | null;
    }[];
  const connection = (settings = env) =>
    tokens.getGoogleConnection(db, "sending", settings);
  const state = async (settings = env) =>
    (await status.loadGoogleStatus(db, settings)).sending;
  return {
    db,
    s,
    env,
    tokens,
    client,
    google,
    captured,
    call,
    queue,
    deliver,
    rows,
    connection,
    state,
    loadStatus: status.loadGoogleStatus,
  };
}

it("Confirm when HQ notices Google ended an account's access, one error names the command that fixes it, the account is marked broken and its waiting rows say why", async () => {
  const w = await world();
  await w.queue("email:1", "email:2");
  w.google.revoke(TOKEN);

  await w.deliver();

  expect(w.captured).toHaveLength(1);
  expect(w.captured[0]!.message).toContain("pnpm google-account sending");
  expect(w.captured[0]!.message).not.toContain(TOKEN);
  expect((await w.connection()).status).toBe("broken");
  expect((await w.state()).state).toBe("broken");
  // What the admins' counts read: pending rows with this exact last_error.
  const rows = await w.rows();
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.doneAt).toBeNull();
    expect(row.lastError).toBe(HELD);
  }
});

describe("a new token in the setting", () => {
  it("Confirm it starts afresh: nothing noted about the old one counts, and the work that waited goes out", async () => {
    const w = await world();
    await w.queue("email:1", "email:2");
    w.google.revoke(TOKEN);
    await w.deliver();

    const next = server(NEW_TOKEN);
    expect(await w.connection(next)).toMatchObject({
      account: "sending",
      email: EMAIL,
      status: "connected",
    });
    expect((await w.state(next)).state).toBe("connected");

    await w.deliver(next);
    for (const row of await w.rows()) expect(row.doneAt).not.toBeNull();
    expect((await w.connection(next)).status).toBe("connected");
  });

  it("Confirm stops noted for the account are cleared the first time it is used", async () => {
    const w = await world();
    w.google.respond(URL_, {
      status: 403,
      json: {
        error: { code: 403, errors: [{ reason: "domainPolicy" }] },
      },
    });
    await expect(w.call()).rejects.toThrow();
    expect((await w.state()).state).toBe("refused");

    // Google answers badly on the first use, which says nothing either way.
    w.google.respond(URL_, { status: 503, json: {} });
    const next = server(NEW_TOKEN);
    await expect(w.call(next)).rejects.toThrow();
    expect((await w.state(next)).state).toBe("connected");
  });

  it("Confirm a first call Google never answers leaves nothing noted, so the System page asks again", async () => {
    const { tryNewAccess } = await load("@root/server/google/ask-again.ts");
    const w = await world();
    const answering = w.google.fetch;
    w.google.fetch = async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    };
    await expect(w.call()).rejects.toThrow();
    expect(await w.db.select().from(w.s.googleAccess)).toEqual([]);

    w.google.revoke(TOKEN);
    await tryNewAccess(w.db, { env: w.env, fetch: answering });
    expect((await w.state()).state).toBe("broken");
  });

  it("Confirm a server still running with the old token doesn't mark the new one ended", async () => {
    const w = await world();
    const next = server(NEW_TOKEN);
    const { stored } = await w.tokens.readRefreshToken(w.db, "sending", w.env);
    await w.call(next);

    await w.tokens.markGoogleConnectionBroken(w.db, "sending", stored);

    expect((await w.connection()).status).toBe("broken");
    expect((await w.connection(next)).status).toBe("connected");
    expect((await w.state(next)).state).toBe("connected");
  });
});

describe("a setting that is missing or malformed", () => {
  const SECRET = "secret-token-value";
  const BAD = [
    undefined,
    "",
    EMAIL,
    `${EMAIL}:`,
    `:${SECRET}`,
    SECRET,
  ] as const;

  it("Confirm it counts as not set up, and no message about it holds a value", async () => {
    const accounts = await load("@root/server/google/accounts.ts");
    const w = await world();
    for (const value of BAD) {
      const env = { ...CLIENT, GOOGLE_SENDING_ACCOUNT: value };
      expect(accounts.googleAccount("sending", env), String(value)).toBeNull();
      expect(accounts.googleAddress("sending", env), String(value)).toBeNull();
      const problems = accounts.accountProblems(env) as string[];
      for (const name of Object.values(ACCOUNT_SETTING))
        expect(problems.join("\n"), String(value)).toContain(name);
      expect(problems.join("\n")).not.toContain(SECRET);
      expect(problems.join("\n")).not.toContain(EMAIL);

      expect(await w.connection(env as Record<string, string>)).toBeNull();
      expect(await w.tokens.readRefreshToken(w.db, "sending", env)).toBeNull();
      const state = await w.state(env as Record<string, string>);
      expect(state, String(value)).toMatchObject({
        state: "never",
        address: null,
      });
    }
  });

  it("Confirm a well-formed one gives the address and the token, and nothing is wrong", async () => {
    const accounts = await load("@root/server/google/accounts.ts");
    const env = {
      ...server(),
      ...accountSetting("calendar", "calendar@example.test"),
      ...accountSetting("files", "files@example.test"),
    };
    expect([...accounts.GOOGLE_ACCOUNT_IDS].sort()).toEqual([
      "calendar",
      "files",
      "sending",
    ]);
    expect(accounts.accountProblems(env)).toEqual([]);
    expect(accounts.googleAddress("sending", env)).toBe(EMAIL);
    const set = accounts.googleAccount("sending", env);
    expect(set).toMatchObject({ email: EMAIL, refreshToken: TOKEN });
    expect(set.tokenHash).not.toContain(TOKEN);
    expect(
      accounts.googleAccount("sending", server(NEW_TOKEN)).tokenHash,
    ).not.toBe(set.tokenHash);
  });

  it("Confirm on the live site a made-up address or token counts as not set up, and anywhere else it counts", async () => {
    const accounts = await load("@root/server/google/accounts.ts");
    const live = { VERCEL_ENV: "production" };
    const real = accountSetting("sending", "notifications@chapter.example");
    expect(accounts.googleAddress("sending", { ...real, ...live })).toBe(
      "notifications@chapter.example",
    );

    for (const made of [
      accountSetting("sending", "notifications@example.test"),
      accountSetting(
        "sending",
        "notifications@chapter.example",
        "made-up-for-the-mocks-sending",
      ),
    ]) {
      expect(
        accounts.googleAccount("sending", { ...made, ...live }),
      ).toBeNull();
      expect(accounts.googleAccount("sending", made)).not.toBeNull();
      expect(
        accounts.googleAccount("sending", {
          ...made,
          VERCEL_ENV: "preview",
        }),
      ).not.toBeNull();
    }
  });

  it("Confirm the status of a working account says its address and nothing about who connected it", async () => {
    const w = await world();
    const state = await w.state();
    expect(state).toMatchObject({ state: "connected", address: EMAIL });
    for (const gone of ["connectedAs", "connectedAt", "connectedBy"])
      expect(state).not.toHaveProperty(gone);
  });

  it("Confirm HQ can't send email before the sending account is set up", async () => {
    const { sendingState } = await load("@root/server/email/state.ts");
    const w = await world(CLIENT as Record<string, string>);
    expect(await sendingState(w.db, w.env)).toBe("stopped");
  });
});

describe("the admins' warning", () => {
  type Kind = "sending" | "calendar" | "files";
  const all = () => ({
    ...server(),
    ...accountSetting("calendar", "calendar@example.test"),
    ...accountSetting("files", "files@example.test"),
  });

  /** A world with all three accounts set, and the warning's words. */
  async function warned(env: Record<string, string> = all()) {
    const { googleWarning } = await load("@root/server/google/warning.ts");
    const w = await world(env);
    const hold = async (account: "sending" | "calendar", n: number) => {
      for (let i = 0; i < n; i++)
        await w.db.insert(w.s.outbox).values({
          key: `held-${account}-${i}`,
          kind: "held-work",
          payload: {},
          lastError: `The app's ${account} Google account needs connecting.`,
        });
    };
    const words = async (due: { count: number; day: string } | null = null) => {
      const warning = googleWarning(await w.loadStatus(w.db, env), due);
      if (!warning) return null;
      expect(warning.link).toBeUndefined();
      return { lead: warning.lead, text: warning.text };
    };
    const end = (account: Kind) =>
      setAccess(w.db, account, { brokenAt: new Date() }, env);
    return { ...w, hold, words, end };
  }

  it("Confirm there is none while all three work", async () => {
    const w = await warned();
    expect(await w.words()).toBeNull();
  });

  it("Confirm the other words about accounts and devices call the app 'the app'", async () => {
    const google = await load("@root/server/google/warning.ts");
    const { pushWarning } = await load("@root/server/admins-warning.ts");
    expect(google.NONE_WORKS).toBe(
      "The app can't use any of its Google accounts right now.",
    );
    expect(google.ASK_SYSTEM_ADMIN).toContain("A setting the app needs is");
    expect(
      pushWarning({
        keysWrong: true,
        refused: [],
        devices: 0,
        otherKey: 0,
        reached: 0,
      }).text,
    ).toContain("They still show in the app.");
  });

  it.each([
    [
      "sending",
      37,
      "The app can't send email.",
      "Google ended its access to the sending account. 37 emails are waiting.",
    ],
    [
      "calendar",
      5,
      "The app can't update calendars.",
      "Google ended its access to the calendar account. 5 changes are waiting.",
    ],
    [
      "files",
      0,
      "The app can't upload files.",
      "Google ended its access to the files account. Uploads to shared files are off.",
    ],
  ] as const)(
    "Confirm ended access to the %s account says what stopped, what waits and who can fix it",
    async (account, waiting, lead, text) => {
      const w = await warned();
      if (account !== "files") await w.hold(account, waiting);
      await w.end(account);
      expect(await w.words()).toEqual({ lead, text: `${text} ${ASK}` });
    },
  );

  it("Confirm a sending account without the permission to send says so", async () => {
    const w = await warned();
    await w.hold("sending", 37);
    w.google.grant(["https://www.googleapis.com/auth/gmail.readonly"]);
    await expect(w.call(w.env, SEND, "POST")).rejects.toThrow();
    expect(await w.words()).toEqual({
      lead: "The app can't send email.",
      text: `It doesn't have permission to send from the sending account. 37 emails are waiting. ${ASK}`,
    });
  });

  it("Confirm when sending and calendar both stop, one warning says email and calendar changes wait", async () => {
    const w = await warned();
    await w.end("sending");
    await w.end("calendar");
    expect(await w.words()).toEqual({
      lead: "The app lost its Google connection.",
      text: `Email and calendar changes are waiting until it's fixed. ${ASK}`,
    });
  });

  it("Confirm an account that isn't set up is warned of once email waits for it", async () => {
    const w = await warned(CLIENT as Record<string, string>);
    expect(await w.words()).toBeNull();
    await w.hold("sending", 37);
    expect(await w.words()).toEqual({
      lead: "The app can't send email.",
      text: `The sending account isn't set up. 37 emails are waiting. ${ASK}`,
    });
  });

  it("Confirm a calendar account that isn't set up is warned of once a change waits for it", async () => {
    const w = await warned({ ...all(), [ACCOUNT_SETTING.calendar]: "" });
    expect(await w.words()).toBeNull();
    await w.hold("calendar", 5);
    const waits = "The calendar account isn't set up. 5 changes are waiting.";
    expect(await w.words()).toEqual({
      lead: "The app can't update calendars.",
      text: `${waits} ${ASK}`,
    });

    await w.end("files");
    expect(await w.words()).toEqual({
      lead: "The app can't update calendars.",
      text: `${waits} Uploads to shared files are off. ${ASK}`,
    });
  });

  it("Confirm when email can't go out either, its warning comes first and the calendar account that isn't set up is added", async () => {
    const waits = "The calendar account isn't set up. 5 changes are waiting.";
    const ended = await warned({
      ...all(),
      [ACCOUNT_SETTING.calendar]: "",
    });
    await ended.hold("sending", 37);
    await ended.hold("calendar", 5);
    await ended.end("sending");
    expect(await ended.words()).toEqual({
      lead: "The app can't send email.",
      text: `Google ended its access to the sending account. 37 emails are waiting. ${waits} ${ASK}`,
    });

    const neither = await warned(CLIENT as Record<string, string>);
    await neither.hold("sending", 37);
    await neither.hold("calendar", 5);
    expect(await neither.words()).toEqual({
      lead: "The app can't send email.",
      text: `The sending account isn't set up. 37 emails are waiting. ${waits} ${ASK}`,
    });
  });

  it("Confirm invitations held for a coming day are warned of while the sending account isn't set up", async () => {
    const w = await warned(CLIENT as Record<string, string>);
    expect(await w.words({ count: 600, day: "January 1" })).toEqual({
      lead: "The app can't send email yet.",
      text: `600 invitations are due to go out on January 1. They won't until the sending account is set up. ${ASK}`,
    });
  });
});

it("Confirm there is no permission to manage HQ's Google accounts in HQ", async () => {
  const { isPermission } = await load("@root/server/permissions/list.ts");
  expect(isPermission("manage-hqs-google-connection")).toBe(false);
});
