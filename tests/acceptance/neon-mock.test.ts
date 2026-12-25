// Acceptance tests for the mock of Neon's usage call. Vitest integration tests
// (PGlite). The daily database-hours alert and the System page read the
// month's usage the way they do on the dev site, through the mock, and any call
// that gets past it fails.
import { afterEach, describe, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "../../server/clock.ts";
import { checkDatabaseHours, readUsage } from "../../server/database-hours.ts";
import {
  chapterSettings,
  outbox,
  systemAdmins,
} from "../../server/db/schema.ts";
import { FAILURES } from "../../server/mocks/failures.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { readSystemPage } from "../../server/system-page.ts";
import { createTestDb } from "../support/db.ts";
import nearlyUsed from "../../server/mocks/answers/neon/project-transfer-nearly-used.json";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const ADMIN = "sysadmin@example.test";
const ADVISOR = "advisor@example.test";
const FEB = new Date("2027-02-01T00:00:00Z"); // 28 days
const GB = 1_000_000_000;
const DATA = /data transfer/i;
const HOURS = /database hours/i;

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

async function world() {
  pinClock(new Date("2027-02-15T00:00:00Z"));
  const t = await createTestDb();
  open.push(t);
  const { db } = t;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  const settings = mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ });
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);
  vi.spyOn(console, "error").mockImplementation(() => {});

  const now = new Date();
  await db.insert(systemAdmins).values({
    id: "a1",
    name: "a1",
    email: ADMIN,
    emailVerified: true,
    twoFactorEnabled: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "advisorEmail", value: ADVISOR },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);

  const reported: unknown[] = [];
  const errors = { captureException: (e: unknown) => void reported.push(e) };
  const daily = (env?: Record<string, string | undefined>) =>
    checkDatabaseHours({ errors, ...(env && { env }) })({ db, qstash: null });
  /** The emails the daily check queued: who each goes to and what it says. */
  const queued = async () => {
    const rows = await db.select().from(outbox);
    return rows.flatMap(
      (row) =>
        (
          row.payload as {
            emails: { address: string; subject: string; text: string }[];
          }
        ).emails,
    );
  };
  const page = async (env: Record<string, string | undefined> = process.env) =>
    (await readSystemPage({ db, fetch: mocks.fetch, env })).database;
  return { db, mocks, settings, reported, daily, queued, page };
}

const subjects = (mail: { subject: string }[], what: RegExp) =>
  mail.filter((m) => what.test(m.subject));

describe("The usage read through the mock Neon", () => {
  it("Confirm the daily check reads the project once, and a month 55 of 100 hours in at the half-way mark emails the system admin and the advisor with the hours", async () => {
    const w = await world();
    await w.mocks.neon.setUsage({
      hours: 55,
      transferBytes: 1_000_000,
      periodStart: FEB,
    });
    await w.daily();
    expect(await w.mocks.neon.reads()).toBe(1);
    const mail = await w.queued();
    expect(mail.map((m) => m.address).sort()).toEqual([ADMIN, ADVISOR].sort());
    for (const m of mail) {
      expect(m.subject).toMatch(HOURS);
      expect(m.text).toMatch(/\b55(\.\d+)?\b/);
    }
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm the mock, not the network, answered: the read is counted by the mock and no call left HQ", async () => {
    const w = await world();
    await w.daily();
    expect(await w.mocks.neon.reads()).toBe(1);
    expect(network).not.toHaveBeenCalled();
  });

  it("Confirm readUsage gives the hours, the data sent out and the period the mock was told", async () => {
    const w = await world();
    await w.mocks.neon.setUsage({
      hours: 12.5,
      transferBytes: 3 * GB,
      periodStart: FEB,
    });
    expect(await readUsage(w.mocks.fetch, w.settings)).toEqual({
      hours: 12.5,
      transferBytes: 3 * GB,
      periodStart: FEB,
    });
  });

  it("Confirm a period given no start begins on the first of the month the clock is in, and the example's usage is reported when none is set or it is cleared", async () => {
    const w = await world();
    const example = await readUsage(w.mocks.fetch, w.settings);
    expect(example.periodStart).toEqual(FEB);
    await w.mocks.neon.setUsage({ hours: 1, transferBytes: 2 });
    expect(await readUsage(w.mocks.fetch, w.settings)).toMatchObject({
      hours: 1,
      transferBytes: 2,
    });
    await w.mocks.neon.setUsage(null);
    expect(await readUsage(w.mocks.fetch, w.settings)).toEqual(example);
  });

  it("Confirm the System page shows the month's hours and data sent out, and that the month runs out early at that pace", async () => {
    const w = await world();
    await w.mocks.neon.setUsage({
      hours: 55,
      transferBytes: 1 * GB,
      periodStart: FEB,
    });
    const database = await w.page();
    expect(database).toMatchObject({
      read: true,
      hours: {
        used: 55,
        limit: 100,
        status: "runs-out-early",
        runsOutOn: "2027-02-26",
      },
      transfer: { usedBytes: 1 * GB, status: "within-limit" },
    });
    expect(await w.mocks.neon.reads()).toBe(1);
  });
});

describe("What the mock Neon refuses", () => {
  const ask = (
    w: Awaited<ReturnType<typeof world>>,
    key: string,
    project: string,
  ) =>
    w.mocks.fetch(`https://console.neon.tech/api/v2/projects/${project}`, {
      headers: { authorization: `Bearer ${key}` },
    });

  it("Confirm a key that isn't HQ's is refused with 401, and a project that isn't HQ's with 404", async () => {
    const w = await world();
    const id = w.settings.NEON_PROJECT_ID;
    expect((await ask(w, "wrong-key", id)).status).toBe(401);
    expect(
      (await ask(w, w.settings.NEON_API_KEY, "other-project")).status,
    ).toBe(404);
    expect((await ask(w, w.settings.NEON_API_KEY, id)).status).toBe(200);
    const none = await w.mocks.fetch(
      `https://console.neon.tech/api/v2/projects/${id}`,
    );
    expect(none.status).toBe(401);
  });

  it("Confirm HQ with a wrong key sends no alert, reports the failure once, and the System page says it couldn't read the database", async () => {
    const w = await world();
    const env = { ...w.settings, NEON_API_KEY: "wrong-key" };
    await w.daily(env);
    expect(w.reported).toHaveLength(1);
    expect(String(w.reported[0])).toMatch(/401/);
    expect(await w.queued()).toEqual([]);
    expect(await w.page(env)).toEqual({ read: false });
  });

  it("Confirm HQ with a wrong project id is told 404, reports it once, and the System page couldn't read the database", async () => {
    const w = await world();
    const env = { ...w.settings, NEON_PROJECT_ID: "other-project" };
    await w.daily(env);
    expect(w.reported).toHaveLength(1);
    expect(String(w.reported[0])).toMatch(/404/);
    expect(await w.page(env)).toEqual({ read: false });
  });
});

const FAILING = [
  "key-refused",
  "not-found",
  "too-many",
  "down",
  "answer-lost",
  "broken-answer",
] as const;

describe("A failure of Neon, played for the daily check and the System page", () => {
  it.each(FAILING)(
    "Confirm %s: the daily check reports it once and still finishes without an alert, and the System page couldn't read the database",
    async (failure) => {
      const w = await world();
      await w.mocks.neon.setUsage({
        hours: 95,
        transferBytes: 1 * GB,
        periodStart: FEB,
      });
      await w.mocks.setFailure("neon", failure, { times: 1 });
      await expect(w.daily()).resolves.toBeUndefined();
      expect(w.reported).toHaveLength(1);
      expect(await w.queued()).toEqual([]);

      await w.mocks.setFailure("neon", failure, { times: 1 });
      expect(await w.page()).toEqual({ read: false });
      // Then Neon is back and both read it.
      expect(await w.page()).toMatchObject({ read: true, hours: { used: 95 } });
      await w.daily();
      expect(subjects(await w.queued(), HOURS).length).toBeGreaterThan(0);
    },
  );

  it("Confirm slow: a Neon that never answers is given up on within HQ's ten seconds by the daily check, which reports it once", async () => {
    const w = await world();
    await w.mocks.setFailure("neon", "slow", { times: 1 });
    await w.daily();
    expect(w.reported).toHaveLength(1);
    expect(await w.queued()).toEqual([]);
  }, 40_000);

  it("Confirm slow: a Neon that never answers is given up on within HQ's ten seconds by the System page, which couldn't read the database", async () => {
    const w = await world();
    await w.mocks.setFailure("neon", "slow", { times: 1 });
    expect(await w.page()).toEqual({ read: false });
  }, 40_000);

  it("Confirm hours-nearly-used: the System page shows 95 of 100 hours and the check emails at both levels about database hours only", async () => {
    const w = await world();
    await w.mocks.neon.setUsage({
      hours: 1,
      transferBytes: 1_000_000,
      periodStart: FEB,
    });
    await w.mocks.setFailure("neon", "hours-nearly-used", { times: 2 });
    expect(await w.page()).toMatchObject({ read: true, hours: { used: 95 } });
    await w.daily();
    const mail = await w.queued();
    expect(subjects(mail, HOURS).length).toBeGreaterThan(0);
    expect(subjects(mail, DATA)).toEqual([]);
    expect(mail.some((m) => /\b95(\.\d+)?\b/.test(m.text))).toBe(true);
  });

  it("Confirm transfer-nearly-used: the System page shows the data sent out nearly all used, and the check emails about data transfer", async () => {
    const w = await world();
    await w.mocks.neon.setUsage({
      hours: 1,
      transferBytes: 1_000_000,
      periodStart: FEB,
    });
    await w.mocks.setFailure("neon", "transfer-nearly-used", { times: 2 });
    const database = await w.page();
    expect(database).toMatchObject({
      read: true,
      transfer: {
        usedBytes: nearlyUsed.project.data_transfer_bytes,
        limitBytes: 5 * GB,
      },
    });
    await w.daily();
    expect(subjects(await w.queued(), DATA).length).toBeGreaterThan(0);
  });

  it("Confirm the failures the page names are the ones the mock can play, and others are refused", async () => {
    const w = await world();
    for (const failure of Object.keys(FAILURES.neon))
      await w.mocks.setFailure("neon", failure as never);
    await w.mocks.setFailure("neon", null);
    await expect(
      w.mocks.setFailure("neon", "invented" as never),
    ).rejects.toThrow(/can't happen to neon/);
  });
});
