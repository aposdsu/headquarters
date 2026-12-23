// The app's own Google accounts when a saved sign-in can't be read: the token's
// key was changed or the token damaged (one account), or the key is missing or
// malformed (every account). It's worked out on each read and never stored, so
// putting the key back repairs it. The screens with a key that can't read a
// token are in the browser specs; a server with no key can't run there, so its
// pages are rendered here.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { createElement } from "react";
import { prerender } from "react-dom/static";
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { z } from "zod";
import GooglePage from "@/app/(app)/(shell)/settings/chapter/google/page.tsx";
import { startGoogleConnect } from "@/app/(app)/(shell)/settings/chapter/google/actions.ts";
import SystemPage from "@/app/(app)/system/page.tsx";
import { connectGoogleAccount } from "@/server/actions/google-connection.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  chapterSettings,
  googleConnections,
  members,
  outbox,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  GoogleConnectionBroken,
  googleRequest,
} from "@/server/google/client.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import {
  getGoogleConnection,
  readRefreshToken,
  saveGoogleConnection,
  type GoogleAccount,
} from "@/server/google/tokens.ts";
import { googleWarning } from "@/server/google/warning.ts";
import { processOutbox, queueSideEffect } from "@/server/jobs/outbox.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { startSystemPage } from "@/server/system-page.ts";
import { createTestDb } from "../support/db.ts";

/** What a request would have: who's asking, and the database. */
const request = vi.hoisted(() => ({
  db: null as unknown,
  memberId: null as string | null,
  /** What a page left for after its answer. */
  after: [] as (() => unknown)[],
  qstash: null as unknown,
}));
vi.mock("@/server/jobs/qstash.ts", async (original) => ({
  ...(await original<object>()),
  getQStash: () => request.qstash,
}));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => request.db,
}));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => request.db,
}));
vi.mock("@/server/request", async () => {
  const { loadAccess } = await import("@/server/permissions/check.ts");
  const access = async () =>
    request.memberId ? loadAccess(request.db as never, request.memberId) : null;
  return {
    getRequestAccess: access,
    getRequestActor: async () =>
      request.memberId ? { memberId: request.memberId } : null,
  };
});
vi.mock("@/server/features/page", () => ({ requireFeature: async () => {} }));
vi.mock("@/server/system-page-access", () => ({
  requireSystemPage: async () => {},
}));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  connection: async () => {},
  after: (work: () => unknown) => void request.after.push(work),
}));
// The frame needs the signed-in shell around it, which isn't under test.
vi.mock("@/app/(app)/_shell/page-frame", () => ({
  Page: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("redirect"), { to });
  },
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const KEY = randomBytes(32).toString("base64");
const OTHER_KEY = randomBytes(32).toString("base64");
const ACCOUNTS = ["sending", "calendar", "files"] as const;
const address = (account: GoogleAccount) => `${account}@example.test`;
const token = (account: GoogleAccount) => `secret-refresh-${account}`;
const NOW = new Date("2027-02-10T20:00:00Z");
const URL_ = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const BAD_KEYS = [
  ["missing", undefined],
  ["empty", ""],
  ["not base64", "not a key!"],
  ["too short", randomBytes(16).toString("base64")],
  ["too long", randomBytes(33).toString("base64")],
] as const;

/** A server's environment. Each one stands for a server of its own. */
const server = (key: string | undefined) => ({
  GOOGLE_TOKEN_ENCRYPTION_KEY: key,
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
});

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let calls: string[];
let logged: MockInstance<typeof console.error>;

const google = (async (input: RequestInfo | URL) => {
  calls.push(String(input));
  return Response.json({ access_token: "access" });
}) as typeof fetch;

beforeEach(async () => {
  calls = [];
  request.after = [];
  request.qstash = null;
  for (const [k, v] of Object.entries(server(KEY))) vi.stubEnv(k, v);
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  clearSwitchCache();
  pinClock(NOW);
  t = await createTestDb();
  request.db = t.db;
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member!.id });
  actor = { memberId: member!.id };
  request.memberId = member!.id;
  await t.db
    .insert(chapterSettings)
    .values(ACCOUNTS.map((a) => ({ name: `${a}Email`, value: address(a) })));
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await t.close();
});

/** Connects the account, its token encrypted with `key`. */
const connect = (account: GoogleAccount, key = KEY, email = address(account)) =>
  saveGoogleConnection(
    t.db,
    { account, email, refreshToken: token(account), scopes: [] },
    { GOOGLE_TOKEN_ENCRYPTION_KEY: key },
  );
const damage = (account: GoogleAccount, stored: string) =>
  t.db
    .update(googleConnections)
    .set({ refreshToken: stored })
    .where(eq(googleConnections.account, account));
const endedByGoogle = (account: GoogleAccount) =>
  t.db
    .update(googleConnections)
    .set({ brokenAt: NOW })
    .where(eq(googleConnections.account, account));
const storedBrokenAt = async () =>
  (await t.db.select().from(googleConnections)).map((c) => c.brokenAt);

/** An email and two calendar changes waiting to go. */
async function queueWork() {
  for (const [key, kind] of [
    ["email:1", "email"],
    ["calendar:1", "calendar"],
    ["calendar:2", "calendar"],
  ])
    await t.db.transaction(async (tx) => {
      await queueSideEffect(tx as never, {
        key: key!,
        kind: kind!,
        payload: {},
      });
    });
}
function deliver(env: ReturnType<typeof server>) {
  const as = (account: GoogleAccount) => async () => {
    await googleRequest(
      { db: t.db, account, url: URL_, schema: z.object({}) },
      { fetch: google, env, sleep: async () => {} },
    );
  };
  return processOutbox(t.db, {
    email: as("sending"),
    calendar: as("calendar"),
  });
}
const rows = () => t.db.select().from(outbox);

async function expectAllWaiting() {
  const all = await rows();
  expect(all).toHaveLength(3);
  for (const row of all) {
    expect(row.doneAt).toBeNull();
    expect(row.attempts).toBe(0);
  }
}

// ---- a key that can't read the token --------------------------------------------

it("reads an account whose token was saved with another key as unreadable, and keeps its work waiting", async () => {
  await connect("sending", OTHER_KEY);
  await connect("calendar", OTHER_KEY);
  await connect("files");
  await queueWork();
  const env = server(KEY);

  expect(await readRefreshToken(t.db, "sending", env)).toBeNull();
  expect((await getGoogleConnection(t.db, "sending", env))?.status).toBe(
    "broken",
  );
  await deliver(env);
  expect(calls).toEqual([]);
  await expectAllWaiting();

  const status = await loadGoogleStatus(t.db, env);
  expect(status.sending).toMatchObject({ state: "unreadable", waiting: 1 });
  expect(status.calendar).toMatchObject({ state: "unreadable", waiting: 2 });
  expect(status.files.state).toBe("connected");
  // With no environment given, the server's own is read.
  expect((await loadGoogleStatus(t.db)).sending.state).toBe("unreadable");
  expect(await storedBrokenAt()).toEqual([null, null, null]);
});

it.each([
  ["cut short", "v1.AAAA.AAAA.AAAA"],
  ["in no format HQ knows", "v9.AAAA.AAAA.AAAA"],
  ["not a token at all", "nonsense"],
])("reads an account whose saved token is %s as unreadable", async (_, bad) => {
  await connect("sending");
  await damage("sending", bad);
  const env = server(KEY);

  expect((await loadGoogleStatus(t.db, env)).sending.state).toBe("unreadable");
  expect(await readRefreshToken(t.db, "sending", env)).toBeNull();
});

it("says Google ended the access before saying the token can't be read, and that before the wrong account", async () => {
  await connect("sending", OTHER_KEY);
  await endedByGoogle("sending");
  await connect("calendar", OTHER_KEY, "someone-else@example.test");

  const status = await loadGoogleStatus(t.db, server(KEY));

  expect(status.sending.state).toBe("broken");
  expect(status.calendar.state).toBe("unreadable");
});

it("works again by itself when the right key is put back", async () => {
  await connect("sending");
  await connect("calendar");
  await queueWork();
  await deliver(server(OTHER_KEY));
  await expectAllWaiting();
  expect((await loadGoogleStatus(t.db, server(OTHER_KEY))).sending.state).toBe(
    "unreadable",
  );

  const env = server(KEY);
  // Held until the next delivery.
  expect((await loadGoogleStatus(t.db, env)).sending).toMatchObject({
    state: "connected",
    waiting: 1,
  });
  await deliver(env);
  for (const row of await rows()) expect(row.doneAt).not.toBeNull();
});

it("saves with the key the server has now when the account is connected again, and sends what waited", async () => {
  await connect("sending", OTHER_KEY);
  await connect("calendar");
  await queueWork();
  await deliver(server(KEY));
  expect((await loadGoogleStatus(t.db)).sending).toMatchObject({
    state: "unreadable",
    waiting: 1,
  });

  const r = await connectGoogleAccount(t.db, actor, {
    account: "sending",
    email: address("sending"),
    refreshToken: "a-new-refresh-token",
    scopes: [],
  });

  expect(r).toMatchObject({ ok: true, data: { waiting: 1 } });
  expect((await loadGoogleStatus(t.db)).sending.state).toBe("connected");
  await deliver(server(KEY));
  for (const row of await rows()) expect(row.doneAt).not.toBeNull();
});

// ---- no key, or a malformed one --------------------------------------------------

it.each(BAD_KEYS)(
  "reads every account that was connected as not working when the key is %s, and keeps the work waiting",
  async (_, key) => {
    await connect("sending");
    await connect("calendar", KEY, "someone-else@example.test");
    await endedByGoogle("calendar");
    await queueWork();
    const env = server(key);

    await deliver(env);
    expect(calls).toEqual([]);
    await expectAllWaiting();

    const status = await loadGoogleStatus(t.db, env);
    expect(status.sending).toMatchObject({
      state: "not-working",
      waiting: 1,
      missingAccess: false,
    });
    expect(status.calendar).toMatchObject({
      state: "not-working",
      waiting: 2,
      missingAccess: false,
    });
    expect(status.files.state).toBe("never");
  },
);

// ---- the admins' warning ---------------------------------------------------------

const warning = async (key: string | undefined = KEY) =>
  googleWarning(await loadGoogleStatus(t.db, server(key)));

it.each([
  [
    "sending",
    "HQ can't send email.",
    "Its saved sign-in to the sending account doesn't work anymore. 1 email is waiting.",
  ],
  [
    "calendar",
    "HQ can't update calendars.",
    "Its saved sign-in to the calendar account doesn't work anymore. 2 changes are waiting.",
  ],
] as const)(
  "warns that the %s account's saved sign-in doesn't work, with what's waiting",
  async (account, lead, text) => {
    await connect("sending");
    await connect("calendar");
    await connect(account, OTHER_KEY);
    await queueWork();
    await deliver(server(KEY));

    expect(await warning()).toEqual({ lead, text });
  },
);

it("warns about the files account's saved sign-in", async () => {
  await connect("files", OTHER_KEY);

  const said = await warning();

  expect(said?.lead).toBe("HQ can't upload files.");
  expect(said?.text).toMatch(
    /^Its saved sign-in to the files account doesn't work anymore\./,
  );
});

it("counts unreadable accounts as needing reconnecting when several are, never as ended by Google", async () => {
  const lead = "HQ lost its Google connection.";
  await connect("sending", OTHER_KEY);
  await connect("files", OTHER_KEY);
  expect(await warning()).toEqual({
    lead,
    text: "2 of HQ's accounts need reconnecting.",
  });

  await connect("calendar", OTHER_KEY);
  expect(await warning()).toEqual({
    lead,
    text: "All 3 of HQ's accounts need reconnecting.",
  });

  // One Google ended beside one that can't be read.
  await connect("calendar");
  await connect("files");
  await endedByGoogle("files");
  expect(await warning()).toEqual({
    lead,
    text: "2 of HQ's accounts need reconnecting.",
  });

  // Sending and calendar together keep their own words.
  await connect("files");
  await connect("calendar", OTHER_KEY);
  expect(await warning()).toEqual({
    lead,
    text: "Email and calendar changes are waiting until it's reconnected.",
  });
});

it("gives one warning with no link when the key is missing, once any account has been connected", async () => {
  expect(await warning("")).toBeNull();

  await connect("calendar");

  expect(await warning("")).toEqual({
    lead: "HQ can't send email.",
    text: "Calendar changes and uploads to shared files have stopped too. Ask the system admin to fix it. The System page tells them how.",
    noLink: true,
  });
});

// ---- the System page's readings --------------------------------------------------

const aboutGoogle = (needsLook: { kind: string }[]) =>
  needsLook
    .map((n) => n.kind)
    .filter((kind) => /sending|calendar|files|google|account/.test(kind));
const reading = (key: string | undefined) =>
  startSystemPage({ db: t.db, env: server(key), fetch: google }).all;

it("lists an unreadable account on the System page as disconnected, with what's waiting and since when", async () => {
  await connect("sending", OTHER_KEY);
  await connect("calendar");
  await queueWork();
  await deliver(server(KEY));

  const page = await reading(KEY);

  if (!page.google.read) throw new Error("Couldn't read the accounts.");
  expect(page.google.accounts.sending.state).toBe("unreadable");
  expect(page.google.waiting.emails).toBe(1);
  expect(page.google.waiting.oldestAt).toBeInstanceOf(Date);
  expect(aboutGoogle(page.needsLook)).toEqual(["sending-disconnected"]);
});

it("lists a missing key once on the System page, not once for each account", async () => {
  for (const account of ACCOUNTS) await connect(account);
  await queueWork();
  await deliver(server(undefined));

  const page = await reading(undefined);

  if (!page.google.read) throw new Error("Couldn't read the accounts.");
  for (const account of ACCOUNTS)
    expect(page.google.accounts[account].state).toBe("not-working");
  expect(page.google.waiting).toMatchObject({
    emails: 1,
    calendarChanges: 2,
    oldestAt: expect.any(Date),
  });
  expect(aboutGoogle(page.needsLook)).toHaveLength(1);
  expect(aboutGoogle(page.needsLook)[0]).not.toMatch(
    /^(sending|calendar|files)-/,
  );
});

// ---- the pages when the server has no key ----------------------------------------

/** The page's words, with the markup taken out. */
async function words(page: React.ReactNode) {
  // Everything in place, with no loading state left behind it.
  const { prelude } = await prerender(page, {
    progressiveChunkSize: Number.POSITIVE_INFINITY,
  });
  const html = await new Response(prelude).text();
  let text = "";
  // Each piece is a tag or the words between two. A closed block ends a word.
  for (const [, block, between] of html.matchAll(
    /<(?:\/(p|div|li|h\d|span|a|button)|[^>]*)>|([^<]+)/g,
  )) {
    text += block ? " " : (between ?? "");
  }
  return text.replaceAll("&#x27;", "'").replace(/\s+/g, " ");
}
const count = (text: string, part: string) => text.split(part).length - 1;

const CANT_USE = "HQ can't use any of its Google accounts right now.";
const ASK =
  "A setting HQ needs is missing or wrong, and only the system admin can fix it. Ask them to open the System page, which tells them how.";

async function noKeyWithWork() {
  await connect("sending");
  await connect("calendar");
  await endedByGoogle("calendar");
  await queueWork();
  await deliver(server(undefined));
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", "");
}

it("shows Not working on the Google connection page, with only what stops, no button on any row and its own flash", async () => {
  await noKeyWithWork();

  const text = await words(
    await GooglePage({
      searchParams: Promise.resolve({ result: "cancelled" }),
    }),
  );

  expect(count(text, "Not working")).toBe(2);
  expect(count(text, "Not connected")).toBe(1);
  expect(text).toContain(CANT_USE);
  expect(text).toContain(ASK);
  expect(text).toContain("1 email is waiting to go out.");
  expect(text).toContain("2 calendar changes are waiting.");
  for (const gone of [
    "Continue with Google",
    "Reconnect",
    "Disconnected",
    "Google ended HQ's access",
    "Google wasn't connected.",
    "GOOGLE_TOKEN_ENCRYPTION_KEY",
  ])
    expect(text).not.toContain(gone);
});

it.each([
  ["an admin", true],
  ["the system admin", false],
])(
  "says on the System page, to %s, that no Google account can be used",
  async (_, isMember) => {
    await noKeyWithWork();
    if (!isMember) request.memberId = null;

    const text = await words(createElement(SystemPage));

    expect(text).toContain(CANT_USE);
    expect(text).toContain("Google accounts not working");
    expect(count(text, "Not working")).toBe(2);
    expect(text).not.toContain("Sending account disconnected");
    expect(text).not.toContain("An admin reconnects it");
    if (isMember) {
      expect(text).toContain(ASK);
      expect(text).not.toContain("GOOGLE_TOKEN_ENCRYPTION_KEY");
    } else {
      expect(text).toContain(
        "GOOGLE_TOKEN_ENCRYPTION_KEY is missing or wrong in HQ's settings on Vercel. Put back the copy from the password manager, then redeploy. If there's no copy, HQ's environment variables guide says how to make a new one, and then an admin reconnects each account.",
      );
    }
  },
);

it.each(["Google connection", "System"])(
  "shows the %s page without waiting for the delivery it asks for, or failing with it",
  async (name) => {
    await connect("sending");
    await connect("calendar");
    await queueWork();
    await deliver(server(OTHER_KEY));
    const published: unknown[] = [];
    request.qstash = {
      publish: async (message: unknown) => {
        published.push(message);
        throw new Error("QStash is down.");
      },
    };
    const open = async () => {
      request.after = [];
      const page =
        name === "System"
          ? createElement(SystemPage)
          : await GooglePage({ searchParams: Promise.resolve({}) });
      const text = await words(page);
      expect(count(text, "Connected")).toBeGreaterThan(1);
      expect(request.after).toHaveLength(1);
      return request.after[0]!;
    };

    // Nothing is asked while the page is made, so a slow QStash can't hold it up.
    const ask = await open();
    expect(published).toHaveLength(0);
    await ask();
    expect(published).toHaveLength(1);

    // The database fails once the page is shown.
    const again = await open();
    const { db } = t;
    vi.spyOn(db, "$count").mockRejectedValue(new Error("Down."));
    vi.spyOn(db, "insert").mockImplementation(() => {
      throw new Error("Down.");
    });
    await again();
    expect(published).toHaveLength(1);
  },
);

/** Where pressing connect for the sending account sends the admin. */
async function pressConnect() {
  const form = new FormData();
  form.set("account", "sending");
  return startGoogleConnect(form).then(
    () => "nowhere",
    (e: { to?: string }) => {
      if (!e.to) throw e;
      return e.to;
    },
  );
}

it("never sends an admin to Google to connect while the key is missing or wrong", async () => {
  expect(await pressConnect()).toContain("accounts.google.com");

  for (const [, key] of BAD_KEYS) {
    vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", key);
    expect(await pressConnect()).toMatch(/^\/settings\/chapter\/google/);
  }
});

// ---- errors ----------------------------------------------------------------------

it("throws when the database fails, and marks nothing as broken", async () => {
  await connect("sending");
  const env = server(KEY);
  await t.client.query(
    "alter table google_connections rename to google_connections_gone",
  );

  for (const read of [
    () => loadGoogleStatus(t.db, env),
    () => loadGoogleStatus(t.db, server(undefined)),
    () => readRefreshToken(t.db, "sending", env),
    () => getGoogleConnection(t.db, "sending", env),
  ])
    await expect(read()).rejects.toThrow();
  const failed = await googleRequest(
    { db: t.db, account: "sending", url: URL_, schema: z.object({}) },
    { fetch: google, env },
  ).catch((e: unknown) => e);
  expect(failed).toBeInstanceOf(Error);
  expect(failed).not.toBeInstanceOf(GoogleConnectionBroken);

  await t.client.query(
    "alter table google_connections_gone rename to google_connections",
  );
  expect((await loadGoogleStatus(t.db, env)).sending.state).toBe("connected");
  expect(await storedBrokenAt()).toEqual([null]);
});

/** Everything logged as an error, one string for each time. */
const lines = () =>
  logged.mock.calls.map((args) =>
    args
      .map((a) =>
        a instanceof Error
          ? `${a.message} ${a.stack} ${JSON.stringify(a)}`
          : typeof a === "string"
            ? a
            : JSON.stringify(a),
      )
      .join(" "),
  );

async function readOften(env: ReturnType<typeof server>) {
  for (let i = 0; i < 3; i++) {
    await loadGoogleStatus(t.db, env);
    for (const account of ACCOUNTS) {
      await readRefreshToken(t.db, account, env).catch(() => null);
      await getGoogleConnection(t.db, account, env);
    }
  }
}

async function expectNoSecrets() {
  const stored = (await t.db.select().from(googleConnections)).map(
    (c) => c.refreshToken,
  );
  for (const secret of [
    KEY,
    OTHER_KEY,
    "secret-refresh-",
    "@example.test",
    ...stored,
  ])
    expect(lines().join("\n")).not.toContain(secret);
}

it("logs an unreadable account once for each server, naming the account and no token, key or address", async () => {
  await connect("sending", OTHER_KEY);
  await connect("calendar", OTHER_KEY);
  await connect("files");

  await readOften(server(KEY));

  expect(lines()).toHaveLength(2);
  expect(lines().filter((l) => /sending/i.test(l))).toHaveLength(1);
  expect(lines().filter((l) => /calendar/i.test(l))).toHaveLength(1);
  await readOften(server(KEY));
  expect(lines()).toHaveLength(4);
  await expectNoSecrets();
});

it.each([
  ["missing", undefined],
  ["malformed", randomBytes(16).toString("base64")],
])(
  "logs a %s key once for each server, naming the setting and no token or address",
  async (_, key) => {
    for (const account of ACCOUNTS) await connect(account);

    await readOften(server(key));

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("GOOGLE_TOKEN_ENCRYPTION_KEY");
    if (key) expect(lines()[0]).not.toContain(key);
    await expectNoSecrets();
  },
);
