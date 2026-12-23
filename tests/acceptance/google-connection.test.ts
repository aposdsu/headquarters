// Acceptance tests for the server half of "a connection breaks,
// HQ notices": the error that reaches error tracking, and the rows the admins'
// counts are read from, then saving the address each account must be signed in
// as. The screens are in google-connection.alone.spec.ts.
//
// The first test guards what the Google client does for the screen and the
// warning. Fake Google: fake-google.ts.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  vi.unstubAllEnvs();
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
  // Reading a connection's state takes the key the token was saved with.
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", env.GOOGLE_TOKEN_ENCRYPTION_KEY);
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

// ---- the accounts' addresses -----------------------------------------------------

describe("saving the accounts' addresses", () => {
  const OLD = "notifications@example.test";
  const NEW = "announcements@example.test";
  const CALENDAR = "calendar@example.test";
  const FILES = "files@example.org";
  const SEND = "https://www.googleapis.com/auth/gmail.send";
  const HELD = "HQ's sending Google account needs connecting.";
  /** What saving answers when no waiting work can go out. */
  const NOTHING = { emails: 0, calendarChanges: 0 };

  let savedSwitches: string | undefined;
  afterEach(async () => {
    vi.unstubAllEnvs();
    (await load("@root/server/clock.ts")).unpinClock();
    if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = savedSwitches;
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  });

  async function switches(value: "on" | "off") {
    process.env.APP_SWITCHES = value;
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  }

  async function world() {
    const clock = await load("@root/server/clock.ts");
    clock.pinClock(new Date("2027-02-10T20:00:00Z"));
    savedSwitches = process.env.APP_SWITCHES;
    await switches("on");
    const env = {
      GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      GOOGLE_INTERNAL_CLIENT_ID: "e2e-internal-client",
      GOOGLE_INTERNAL_CLIENT_SECRET: "e2e-internal-secret",
    };
    vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", env.GOOGLE_TOKEN_ENCRYPTION_KEY);

    const { createTestDb } = await load("@root/tests/support/db.ts");
    const s = await load("@root/server/db/schema.ts");
    const actions = await load("@root/server/actions/google-connection.ts");
    const connect = await load("@root/server/google/connect.ts");
    const t = await createTestDb();
    open.push(t);
    const db = t.db;

    const member = async (firstName: string) => {
      const [row] = await db
        .insert(s.members)
        .values({ firstName, lastName: "Example" })
        .returning();
      return { memberId: row.id as string };
    };
    const admin = await member("Riley");
    await db.insert(s.admins).values({ memberId: admin.memberId });
    const [term] = await db
      .insert(s.terms)
      .values({ name: "Now", startsOn: "2027-01-10", endsOn: "2027-05-14" })
      .returning();
    /** A member who holds exactly these permissions this term. */
    const holding = async (name: string, ...permissions: string[]) => {
      const who = await member(name);
      const [role] = await db.insert(s.roles).values({ name }).returning();
      if (permissions.length)
        await db
          .insert(s.rolePermissions)
          .values(
            permissions.map((permission) => ({ roleId: role.id, permission })),
          );
      await db
        .insert(s.grants)
        .values({ roleId: role.id, termId: term.id, memberId: who.memberId });
      return who;
    };

    const addresses = async () => ({
      sending: await connect.expectedAddress(db, "sending"),
      calendar: await connect.expectedAddress(db, "calendar"),
      files: await connect.expectedAddress(db, "files"),
    });
    const log = async () => db.select().from(s.auditLog);
    const save = (input: object, actor: unknown = admin) =>
      actions.setGoogleAddresses(db, actor, input);
    return { db, env, s, admin, holding, addresses, log, save, actions };
  }

  /**
   * The sending account's address set to OLD, the account connected, two
   * emails queued in the outbox, and HQ calling Google as that account.
   */
  async function connected(connectedAs = OLD) {
    const w = await world();
    const outbox = await load("@root/server/jobs/outbox.ts");
    const tokens = await load("@root/server/google/tokens.ts");
    const client = await load("@root/server/google/client.ts");
    const status = await load("@root/server/google/status.ts");
    expect(await w.save({ sending: OLD })).toMatchObject({ ok: true });
    await tokens.saveGoogleConnection(
      w.db,
      {
        account: "sending",
        email: connectedAs,
        refreshToken: TOKEN,
        scopes: [SEND],
      },
      w.env,
    );

    const google = createFakeGoogle();
    google.respond(URL_, { status: 200, json: {} });
    const call = () =>
      client.googleRequest(
        { db: w.db, account: "sending", url: URL_, schema: z.object({}) },
        { fetch: google.fetch, env: w.env, sleep: async () => {} },
      );
    for (const key of ["email:1", "email:2"])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await w.db.transaction(async (tx: any) => {
        await outbox.queueSideEffect(tx, { key, kind: "email", payload: {} });
      });
    const deliver = () =>
      outbox.processOutbox(w.db, {
        email: async () => {
          await call();
        },
      });
    const rows = async () =>
      (await w.db.select().from(w.s.outbox)) as {
        doneAt: Date | null;
        attempts: number;
        lastError: string | null;
      }[];
    const state = async () => (await status.loadGoogleStatus(w.db)).sending;
    return { ...w, tokens, client, google, call, deliver, rows, state };
  }

  it("Confirm saving one, two or three account addresses changes only those, with one audit entry that holds no address, and saving the same again logs nothing", async () => {
    const w = await world();

    expect(await w.save({ sending: OLD })).toEqual({
      ok: true,
      data: { changed: ["sending"], waiting: NOTHING },
    });
    expect(await w.addresses()).toEqual({
      sending: OLD,
      calendar: null,
      files: null,
    });
    expect(await w.log()).toHaveLength(1);

    const two = await w.save({ calendar: CALENDAR, files: FILES });
    expect(two).toMatchObject({ ok: true, data: { waiting: NOTHING } });
    expect([...two.data.changed].sort()).toEqual(["calendar", "files"]);
    expect(await w.addresses()).toEqual({
      sending: OLD,
      calendar: CALENDAR,
      files: FILES,
    });
    expect(await w.log()).toHaveLength(2);

    const all = {
      sending: NEW,
      calendar: "dates@example.test",
      files: "uploads@example.org",
    };
    const three = await w.save(all);
    expect([...three.data.changed].sort()).toEqual([
      "calendar",
      "files",
      "sending",
    ]);
    expect(await w.addresses()).toEqual(all);
    expect(await w.log()).toHaveLength(3);

    expect(await w.save(all)).toEqual({
      ok: true,
      data: { changed: [], waiting: NOTHING },
    });
    expect(await w.addresses()).toEqual(all);
    const entries = await w.log();
    expect(entries).toHaveLength(3);
    // No address anywhere in an entry, old or new.
    expect(JSON.stringify(entries)).not.toMatch(/@|example\.(test|org)/);
  });

  it("Confirm an address that isn't one is refused under its field with nothing saved, and surrounding spaces are trimmed", async () => {
    const w = await world();

    const bad = await w.save({
      sending: OLD,
      calendar: "not-an-address",
      files: FILES,
    });
    expect(bad).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(bad.fieldErrors)).toEqual(["calendar"]);
    expect(await w.addresses()).toEqual({
      sending: null,
      calendar: null,
      files: null,
    });
    expect(await w.log()).toHaveLength(0);

    expect(await w.save({})).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await w.log()).toHaveLength(0);

    expect(await w.save({ sending: `  ${OLD}  ` })).toMatchObject({ ok: true });
    expect((await w.addresses()).sending).toBe(OLD);

    // A set address can be changed, not cleared.
    for (const empty of ["", "   "]) {
      const cleared = await w.save({ sending: empty });
      expect(cleared).toMatchObject({ ok: false, error: "invalid-input" });
      expect(Object.keys(cleared.fieldErrors)).toEqual(["sending"]);
    }
    expect((await w.addresses()).sending).toBe(OLD);
    expect(await w.log()).toHaveLength(1);
  });

  it("Confirm only someone who may both change chapter settings and manage HQ's Google connection can save an address, and only while chapter setup is switched on", async () => {
    const w = await world();
    const settings = "change-chapter-settings";
    const googles = "manage-hqs-google-connection";
    const onlySettings = await w.holding("Settings", settings);
    const onlyGoogle = await w.holding("Connector", googles);
    const neither = await w.holding("Nothing");

    for (const actor of [onlySettings, onlyGoogle, neither])
      expect(await w.save({ sending: OLD }, actor)).toEqual({
        ok: false,
        error: "forbidden",
      });
    expect(await w.save({ sending: OLD }, null)).toMatchObject({ ok: false });

    await switches("off");
    expect(await w.save({ sending: OLD })).toMatchObject({ ok: false });
    await switches("on");

    expect((await w.addresses()).sending).toBeNull();
    expect(await w.log()).toHaveLength(0);

    // Holding both, without being a system admin, is enough.
    const both = await w.holding("Both", settings, googles);
    expect(await w.save({ sending: OLD }, both)).toMatchObject({ ok: true });
    expect((await w.addresses()).sending).toBe(OLD);
  });

  it("Confirm changing a connected account's address stops HQ calling Google as the old account, holds its work and shows it as the wrong account", async () => {
    const w = await connected();
    await w.call();
    expect(w.google.calls.length).toBeGreaterThan(0);
    w.google.calls.length = 0;

    expect(await w.save({ sending: NEW })).toEqual({
      ok: true,
      data: { changed: ["sending"], waiting: NOTHING },
    });

    await expect(w.call()).rejects.toBeInstanceOf(
      w.client.GoogleConnectionBroken,
    );
    await w.deliver();
    // Not even a request for an access token.
    expect(w.google.calls).toEqual([]);
    const rows = await w.rows();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.doneAt).toBeNull();
      expect(row.attempts).toBe(0);
      expect(row.lastError).toBe(HELD);
    }
    expect(await w.state()).toMatchObject({
      state: "wrong-account",
      address: NEW,
      connectedAs: OLD,
      waiting: 2,
    });
    // Google didn't end anything, so the connection isn't marked broken.
    const saved = await w.tokens.getGoogleConnection(w.db, "sending");
    expect(saved.brokenAt).toBeNull();
  });

  it("Confirm connecting as the new address, or changing the address back, puts the account to work again and says how much was waiting", async () => {
    const w = await connected();
    await w.save({ sending: NEW });
    await w.deliver();
    expect(w.google.calls).toEqual([]);

    expect(await w.save({ sending: OLD })).toEqual({
      ok: true,
      data: {
        changed: ["sending"],
        waiting: { emails: 2, calendarChanges: 0 },
      },
    });
    await w.call();
    expect(w.google.calls.length).toBeGreaterThan(0);
    expect((await w.state()).state).toBe("connected");

    await w.save({ sending: NEW });
    w.google.calls.length = 0;
    await expect(w.call()).rejects.toBeInstanceOf(
      w.client.GoogleConnectionBroken,
    );
    expect(w.google.calls).toEqual([]);

    expect(
      await w.actions.connectGoogleAccount(w.db, w.admin, {
        account: "sending",
        email: NEW,
        refreshToken: "1//0g-new-account",
        scopes: [SEND],
      }),
    ).toEqual({ ok: true, data: { account: "sending", waiting: 2 } });
    await w.deliver();
    for (const row of await w.rows()) expect(row.doneAt).not.toBeNull();
    expect((await w.state()).state).toBe("connected");
  });

  it("Confirm changing both addresses back says how many emails and how many calendar changes were waiting", async () => {
    const w = await connected();
    await w.save({ calendar: CALENDAR });
    await w.tokens.saveGoogleConnection(
      w.db,
      {
        account: "calendar",
        email: CALENDAR,
        refreshToken: "1//0g-calendar",
        scopes: [],
      },
      w.env,
    );
    const away = { sending: NEW, calendar: "dates@example.test" };
    expect(await w.save(away)).toMatchObject({
      ok: true,
      data: { waiting: NOTHING },
    });
    await w.deliver();
    await w.db.insert(w.s.outbox).values({
      key: "calendar:1",
      kind: "calendar",
      payload: {},
      lastError: "HQ's calendar Google account needs connecting.",
    });

    const back = await w.save({ sending: OLD, calendar: CALENDAR });
    expect(back).toMatchObject({ ok: true });
    expect([...back.data.changed].sort()).toEqual(["calendar", "sending"]);
    expect(back.data.waiting).toEqual({ emails: 2, calendarChanges: 1 });
  });

  it("Confirm a difference in letter case alone never stops a connected account", async () => {
    const w = await connected("Notifications@Example.test");
    for (const address of [OLD, OLD.toUpperCase()]) {
      expect(await w.save({ sending: address })).toMatchObject({ ok: true });
      w.google.calls.length = 0;
      await w.call();
      expect(w.google.calls.length).toBeGreaterThan(0);
      expect((await w.state()).state).toBe("connected");
    }
  });
});
