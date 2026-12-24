// Acceptance tests for feature switches in the server layer. There is no
// screen, so these are Vitest integration tests (PGlite). The
// page tests are in feature-switches.spec.ts and
// feature-switches.switches-off.spec.ts (Playwright).
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// Dates (the chapter's time zone is America/Los_Angeles):
//   current term 2027-01-19 .. 2027-05-14
//   next term    2027-08-23 .. 2027-12-17
// "Today" is pinned to 2027-02-10 (20:00 UTC) unless a test pins another day.
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const FEATURE = "calendar-reading";
const PINNED = "2027-02-10T20:00:00Z";

const open: Opened[] = [];
const ENV_KEYS = ["VERCEL_ENV", "APP_SWITCHES"] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

async function pin(iso: string) {
  (await load("@root/server/clock.ts")).pinClock(new Date(iso));
}

/** A fresh database with two terms, two account types and two groups. */
async function world() {
  await pin(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const check = await load("@root/server/features/check.ts");
  const permissions = await load("@root/server/permissions/check.ts");
  const { eq } = await load("drizzle-orm");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as {
      id: string;
    };

  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const next = await insert(s.terms, {
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-17",
    isCurrent: false,
  });
  const active = await insert(s.accountTypes, { name: "Active" });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });
  const committee = await insert(s.groups, { name: "Service Committee" });
  const other = await insert(s.groups, { name: "Fellowship Committee" });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const position = (groupId: string, name: string) =>
    insert(s.positions, { groupId, name });
  const hold = (positionId: string, memberId: string, termId: string) =>
    insert(s.positionHolders, { positionId, memberId, termId });
  /** Removes a holder row, which is keyed by position, member and term. */
  const release = async (
    positionId: string,
    memberId: string,
    termId: string,
  ) => {
    const { and } = await load("drizzle-orm");
    const table = s.positionHolders;
    await db
      .delete(table)
      .where(
        and(
          eq(table.positionId, positionId),
          eq(table.memberId, memberId),
          eq(table.termId, termId),
        ),
      );
  };
  const accountType = (memberId: string, termId: string, typeId: string) =>
    insert(s.memberAccountTypes, { memberId, termId, accountTypeId: typeId });

  const setSwitch = (state: string, name: string = FEATURE) =>
    insert(s.featureSwitches, { name, state });
  /** Changes the stored state without going through any cache. */
  const changeState = (state: string) =>
    db
      .update(s.featureSwitches)
      .set({ state })
      .where(eq(s.featureSwitches.name, FEATURE));
  const audience = (target: {
    groupId?: string;
    positionId?: string;
    accountTypeId?: string;
    memberId?: string;
  }) => insert(s.featureSwitchAudience, { switchName: FEATURE, ...target });

  /** Loads the member's access the way a request does, then asks the switch. */
  const isOn = async (memberId: string | null, feature: string = FEATURE) =>
    check.isOn(
      db,
      feature,
      memberId === null ? null : await permissions.loadAccess(db, memberId),
    ) as Promise<boolean>;

  return {
    ...t,
    s,
    eq,
    check,
    insert,
    terms: { current, next },
    types: { active, alumni },
    groups: { committee, other },
    member,
    position,
    hold,
    release,
    accountType,
    setSwitch,
    changeState,
    audience,
    isOn,
  };
}

/** Type-checks `lines` on their own and returns the errors that name the temp file. */
function typecheck(id: string, lines: string[]) {
  const dir = join(root, "tests/acceptance");
  const file = join(dir, `tmp-feature-switches-typecheck-${id}.ts`);
  const config = join(
    dir,
    `tmp-feature-switches-typecheck-${id}.tsconfig.json`,
  );
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, lines.join("\n"));
    writeFileSync(
      config,
      JSON.stringify({
        extends: "../../tsconfig.json",
        compilerOptions: { incremental: false, noEmit: true, plugins: [] },
        // The repo's own exclude hides tests/acceptance/tmp-*, this file too.
        exclude: [],
        include: [
          `./tmp-feature-switches-typecheck-${id}.ts`,
          "../../next-env.d.ts",
        ],
      }),
    );
    const run = spawnSync(
      process.execPath,
      [
        join(root, "node_modules/typescript/bin/tsc"),
        "-p",
        config,
        "--pretty",
        "false",
      ],
      { cwd: root, encoding: "utf8", timeout: 100_000 },
    );
    const out = `${run.stdout}${run.stderr}`;
    const errors = out
      .split(/\r?\n/)
      .filter((l) => l.includes(`tmp-feature-switches-typecheck-${id}.ts(`));
    return { out, errors };
  } finally {
    rmSync(file, { force: true });
    rmSync(config, { force: true });
  }
}

describe("The list of features and the Testers group", () => {
  it("Confirm the fixed list names calendar-reading, with a label and what it covers, and isFeature tells real names from others", async () => {
    const list = await load("@root/server/features/list.ts");
    const names = list.FEATURES.map((f: { name: string }) => f.name);
    expect(names).toContain(FEATURE);
    for (const feature of list.FEATURES) {
      expect(typeof feature.label).toBe("string");
      expect(feature.label.length).toBeGreaterThan(0);
      expect(typeof feature.covers).toBe("string");
      expect(feature.covers.length).toBeGreaterThan(0);
    }
    expect(list.isFeature(FEATURE)).toBe(true);
    expect(list.isFeature("not-a-feature")).toBe(false);
    expect(list.isFeature("Calendar reading")).toBe(false);
  });

  it("Confirm every database already has the Testers group, and the database refuses to delete it", async () => {
    const w = await world();
    const rows = (await w.db.select().from(w.s.groups)) as {
      id: string;
      name: string;
      isTesters: boolean;
    }[];
    const testers = rows.filter((g) => g.isTesters);
    expect(testers).toHaveLength(1);
    expect(testers[0].name).toBe("Testers");
    expect(testers[0].id).toBe(w.s.TESTERS_GROUP_ID);

    await expect(
      w.db.delete(w.s.groups).where(w.eq(w.s.groups.id, w.s.TESTERS_GROUP_ID)),
    ).rejects.toThrow();
    const after = (await w.db.select().from(w.s.groups)) as { id: string }[];
    expect(after.map((g) => g.id)).toContain(w.s.TESTERS_GROUP_ID);
  });
});

describe("The switch tables hold the rules", () => {
  it("Confirm a switch's state must be off, some or everyone, and its name is unique", async () => {
    const w = await world();
    await expect(w.setSwitch("maybe")).rejects.toThrow();
    await w.setSwitch("off");
    await expect(w.setSwitch("everyone")).rejects.toThrow();
  });

  it("Confirm an audience row names exactly one of a group, position, account type or member, and the same target can't be added twice", async () => {
    const w = await world();
    await w.setSwitch("some");
    const m = await w.member();
    const pos = await w.position(w.groups.committee.id, "Chair");

    await expect(w.audience({}), "nobody").rejects.toThrow();
    await expect(
      w.audience({ groupId: w.groups.committee.id, memberId: m.id }),
      "two targets",
    ).rejects.toThrow();
    await expect(
      w.audience({ positionId: pos.id, accountTypeId: w.types.active.id }),
      "two targets",
    ).rejects.toThrow();

    await w.audience({ memberId: m.id });
    await expect(w.audience({ memberId: m.id }), "a repeat").rejects.toThrow();
    await w.audience({ groupId: w.groups.committee.id });
    await w.audience({ positionId: pos.id });
    await w.audience({ accountTypeId: w.types.active.id });
  });
});

describe("A switch set to off", () => {
  it("Confirm a switch set to off is off for every member, an admin included, and for nobody signed in", async () => {
    const w = await world();
    await w.setSwitch("off");
    const plain = await w.member();
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const tester = await w.member();
    const pos = await w.position(w.s.TESTERS_GROUP_ID, "Tester");
    await w.hold(pos.id, tester.id, w.terms.current.id);

    expect(await w.isOn(plain.id)).toBe(false);
    expect(await w.isOn(admin.id)).toBe(false);
    expect(await w.isOn(tester.id)).toBe(false);
    expect(await w.isOn(null)).toBe(false);
  });

  it("Confirm a switch set to everyone is on for every member, and for nobody signed in too", async () => {
    const w = await world();
    await w.setSwitch("everyone");
    const plain = await w.member();
    expect(await w.isOn(plain.id)).toBe(true);
    expect(await w.isOn(null)).toBe(true);
  });

  it("Confirm a switch set to some people is off for nobody signed in", async () => {
    const w = await world();
    await w.setSwitch("some");
    const m = await w.member();
    await w.audience({ memberId: m.id });
    expect(await w.isOn(null)).toBe(false);
  });
});

describe("Some people with the Testers group", () => {
  it("Confirm a holder of a Testers position this term is on and a member outside the group is off", async () => {
    const w = await world();
    await w.setSwitch("some");
    await w.audience({ groupId: w.s.TESTERS_GROUP_ID });
    const inside = await w.member();
    const outside = await w.member();
    const pos = await w.position(w.s.TESTERS_GROUP_ID, "Tester");
    await w.hold(pos.id, inside.id, w.terms.current.id);
    // Holding a position in another group doesn't make a member a tester.
    const elsewhere = await w.position(w.groups.committee.id, "Chair");
    await w.hold(elsewhere.id, outside.id, w.terms.current.id);

    expect(await w.isOn(inside.id)).toBe(true);
    expect(await w.isOn(outside.id)).toBe(false);
  });

  it("Confirm a Testers position held only in a term that isn't today's doesn't count", async () => {
    const w = await world();
    await w.setSwitch("some");
    await w.audience({ groupId: w.s.TESTERS_GROUP_ID });
    const m = await w.member();
    const pos = await w.position(w.s.TESTERS_GROUP_ID, "Tester");
    await w.hold(pos.id, m.id, w.terms.next.id);
    expect(await w.isOn(m.id)).toBe(false);
  });
});

describe("Some people follow changes without editing the switch", () => {
  it("Confirm when a named position's holder is replaced, the new holder is on and the old one off", async () => {
    const w = await world();
    await w.setSwitch("some");
    const pos = await w.position(w.groups.committee.id, "Chair");
    await w.audience({ positionId: pos.id });
    const oldHolder = await w.member();
    const newHolder = await w.member();
    await w.hold(pos.id, oldHolder.id, w.terms.current.id);

    expect(await w.isOn(oldHolder.id)).toBe(true);
    expect(await w.isOn(newHolder.id)).toBe(false);

    await w.release(pos.id, oldHolder.id, w.terms.current.id);
    await w.hold(pos.id, newHolder.id, w.terms.current.id);

    expect(await w.isOn(oldHolder.id)).toBe(false);
    expect(await w.isOn(newHolder.id)).toBe(true);
  });

  it("Confirm when a new term starts with a different holder, the new holder is on and the old one off", async () => {
    const w = await world();
    await w.setSwitch("some");
    const pos = await w.position(w.groups.committee.id, "Chair");
    await w.audience({ positionId: pos.id });
    const oldHolder = await w.member();
    const newHolder = await w.member();
    await w.hold(pos.id, oldHolder.id, w.terms.current.id);
    await w.hold(pos.id, newHolder.id, w.terms.next.id);

    expect(await w.isOn(oldHolder.id)).toBe(true);
    expect(await w.isOn(newHolder.id)).toBe(false);

    await pin("2027-09-01T20:00:00Z");
    expect(await w.isOn(oldHolder.id)).toBe(false);
    expect(await w.isOn(newHolder.id)).toBe(true);
  });

  it("Confirm when a group's members change, the new member is on and the one who left is off", async () => {
    const w = await world();
    await w.setSwitch("some");
    await w.audience({ groupId: w.groups.committee.id });
    const pos = await w.position(w.groups.committee.id, "Member");
    const leaver = await w.member();
    const joiner = await w.member();
    await w.hold(pos.id, leaver.id, w.terms.current.id);

    expect(await w.isOn(leaver.id)).toBe(true);
    expect(await w.isOn(joiner.id)).toBe(false);

    await w.release(pos.id, leaver.id, w.terms.current.id);
    await w.hold(pos.id, joiner.id, w.terms.current.id);

    expect(await w.isOn(leaver.id)).toBe(false);
    expect(await w.isOn(joiner.id)).toBe(true);
  });

  it("Confirm when an account type's members change, the new member is on and the one who changed type is off", async () => {
    const w = await world();
    await w.setSwitch("some");
    await w.audience({ accountTypeId: w.types.active.id });
    const changer = await w.member();
    const joiner = await w.member();
    await w.accountType(changer.id, w.terms.current.id, w.types.active.id);
    await w.accountType(joiner.id, w.terms.current.id, w.types.alumni.id);

    expect(await w.isOn(changer.id)).toBe(true);
    expect(await w.isOn(joiner.id)).toBe(false);

    const table = w.s.memberAccountTypes;
    await w.db.delete(table).where(w.eq(table.memberId, changer.id));
    await w.accountType(changer.id, w.terms.current.id, w.types.alumni.id);
    await w.db.delete(table).where(w.eq(table.memberId, joiner.id));
    await w.accountType(joiner.id, w.terms.current.id, w.types.active.id);

    expect(await w.isOn(changer.id)).toBe(false);
    expect(await w.isOn(joiner.id)).toBe(true);
  });

  it("Confirm a member named directly is on, and a member who isn't named is off", async () => {
    const w = await world();
    await w.setSwitch("some");
    const named = await w.member();
    const unnamed = await w.member();
    await w.audience({ memberId: named.id });
    expect(await w.isOn(named.id)).toBe(true);
    expect(await w.isOn(unnamed.id)).toBe(false);
  });

  it("Confirm isOn decides from the access it is given and reads no permission or position data itself", async () => {
    const w = await world();
    await w.setSwitch("some");
    const pos = await w.position(w.groups.committee.id, "Chair");
    await w.audience({ groupId: w.groups.other.id });
    await w.audience({ positionId: pos.id });
    await w.audience({ accountTypeId: w.types.active.id });
    // Nobody holds anything in the database: only the access object says so.
    const access = (over: Record<string, unknown>) => ({
      memberId: "00000000-0000-4000-8000-000000000001",
      isAdmin: false,
      groupIds: [],
      positionIds: [],
      accountTypeId: null,
      ...over,
    });
    const on = (over: Record<string, unknown>) =>
      w.check.isOn(w.db, FEATURE, access(over));
    expect(await on({})).toBe(false);
    expect(await on({ groupIds: [w.groups.other.id] })).toBe(true);
    expect(await on({ positionIds: [pos.id] })).toBe(true);
    expect(await on({ accountTypeId: w.types.active.id })).toBe(true);
    expect(await on({ accountTypeId: w.types.alumni.id })).toBe(false);
  });
});

describe("Counting a switch's reach", () => {
  it("Confirm a member chosen through a group and by name counts once", async () => {
    const w = await world();
    await w.setSwitch("some");
    const both = await w.member();
    const viaGroup = await w.member();
    const nobody = await w.member();
    const pos = await w.position(w.groups.committee.id, "Member");
    await w.hold(pos.id, both.id, w.terms.current.id);
    await w.hold(pos.id, viaGroup.id, w.terms.current.id);
    await w.audience({ groupId: w.groups.committee.id });
    await w.audience({ memberId: both.id });

    const reach = (await w.check.listReach(w.db, FEATURE)) as string[];
    expect(reach).toHaveLength(2);
    expect([...reach].sort()).toEqual([both.id, viaGroup.id].sort());
    expect(reach).not.toContain(nobody.id);
  });

  it("Confirm a member reached by a position, its group, their account type and their name still counts once", async () => {
    const w = await world();
    await w.setSwitch("some");
    const m = await w.member();
    const pos = await w.position(w.groups.committee.id, "Chair");
    await w.hold(pos.id, m.id, w.terms.current.id);
    await w.accountType(m.id, w.terms.current.id, w.types.active.id);
    await w.audience({ positionId: pos.id });
    await w.audience({ groupId: w.groups.committee.id });
    await w.audience({ accountTypeId: w.types.active.id });
    await w.audience({ memberId: m.id });

    expect(await w.check.listReach(w.db, FEATURE)).toEqual([m.id]);
  });

  it("Confirm the reach is nobody when off, every member when everyone, and today's people when some", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const c = await w.member();
    const pos = await w.position(w.groups.committee.id, "Chair");
    await w.hold(pos.id, a.id, w.terms.current.id);
    await w.accountType(b.id, w.terms.current.id, w.types.active.id);
    // c holds the position only in a term that isn't today's.
    await w.hold(pos.id, c.id, w.terms.next.id);

    await w.setSwitch("off");
    expect(await w.check.listReach(w.db, FEATURE)).toEqual([]);

    await w.changeState("everyone");
    w.check.clearSwitchCache();
    const all = (await w.check.listReach(w.db, FEATURE)) as string[];
    expect([...all].sort()).toEqual([a.id, b.id, c.id].sort());

    await w.audience({ positionId: pos.id });
    await w.audience({ accountTypeId: w.types.active.id });
    await w.changeState("some");
    w.check.clearSwitchCache();
    const some = (await w.check.listReach(w.db, FEATURE)) as string[];
    expect([...some].sort()).toEqual([a.id, b.id].sort());
  });
});

describe("An action behind a switch", () => {
  async function actionWorld() {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    let calls = 0;
    const act = defineAction({
      name: "tests.switch-guarded",
      feature: FEATURE,
      input: z.object({ note: z.string().min(1) }),
      permission: "edit-all-calendars",
      run: async () => {
        calls++;
        return { done: true };
      },
      audit: () => ({
        summary: "Did a guarded thing",
        recordType: "test",
        recordId: "1",
        recordName: "Guarded thing",
      }),
    });
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const plain = await w.member();
    const auditCount = async () =>
      ((await w.db.select().from(w.s.auditLog)) as unknown[]).length;
    return { w, act, admin, plain, calls: () => calls, auditCount };
  }

  it("Confirm an action defined with a feature refuses not-found when the switch is off, and changes nothing", async () => {
    const a = await actionWorld();
    await a.w.setSwitch("off");
    const result = await a.act(
      a.w.db,
      { memberId: a.admin.id },
      { note: "hello" },
    );
    expect(result).toEqual({ ok: false, error: "not-found" });
    expect(a.calls()).toBe(0);
    expect(await a.auditCount()).toBe(0);
  });

  it("Confirm the action works when the switch is on for the member by name, and when it is on for everyone", async () => {
    const a = await actionWorld();
    await a.w.setSwitch("some");
    await a.w.audience({ memberId: a.admin.id });

    const named = await a.act(
      a.w.db,
      { memberId: a.admin.id },
      { note: "hello" },
    );
    expect(named).toEqual({ ok: true, data: { done: true } });
    expect(a.calls()).toBe(1);
    expect(await a.auditCount()).toBe(1);

    await a.w.changeState("everyone");
    a.w.check.clearSwitchCache();
    const everyone = await a.act(
      a.w.db,
      { memberId: a.admin.id },
      { note: "again" },
    );
    expect(everyone).toEqual({ ok: true, data: { done: true } });
  });

  it("Confirm a member the switch isn't on for gets not-found, even with the permission", async () => {
    const a = await actionWorld();
    const other = await a.w.member();
    await a.w.insert(a.w.s.admins, { memberId: other.id });
    await a.w.setSwitch("some");
    await a.w.audience({ memberId: a.admin.id });
    const result = await a.act(
      a.w.db,
      { memberId: other.id },
      { note: "hello" },
    );
    expect(result).toEqual({ ok: false, error: "not-found" });
    expect(a.calls()).toBe(0);
  });

  it("Confirm the switch is checked right after sign-in and before input and permission", async () => {
    const a = await actionWorld();
    await a.w.setSwitch("off");

    expect(await a.act(a.w.db, null, { note: "hello" })).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    // Bad input and no permission, but the feature is off: not found.
    expect(await a.act(a.w.db, { memberId: a.plain.id }, {})).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(
      await a.act(a.w.db, { memberId: a.plain.id }, { note: "hello" }),
    ).toEqual({ ok: false, error: "not-found" });

    // With the switch on, the usual checks apply again.
    await a.w.changeState("everyone");
    a.w.check.clearSwitchCache();
    expect(
      await a.act(a.w.db, { memberId: a.plain.id }, { note: "hello" }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await a.act(a.w.db, { memberId: a.admin.id }, {})).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
  });
});

describe("The switch list is kept for up to 60 seconds", () => {
  it("Confirm after a switch changes, the old state holds within a minute and the new one applies after", async () => {
    const w = await world();
    const m = await w.member();
    await w.setSwitch("off");
    expect(await w.isOn(m.id)).toBe(false);

    await w.changeState("everyone");

    await pin("2027-02-10T20:00:30Z");
    expect(await w.isOn(m.id), "30 seconds later").toBe(false);

    await pin("2027-02-10T20:01:01Z");
    expect(await w.isOn(m.id), "just over a minute later").toBe(true);
  });

  it("Confirm clearSwitchCache makes the next check read the table again", async () => {
    const w = await world();
    const m = await w.member();
    await w.setSwitch("off");
    expect(await w.isOn(m.id)).toBe(false);
    await w.changeState("everyone");
    expect(await w.isOn(m.id)).toBe(false);
    w.check.clearSwitchCache();
    expect(await w.isOn(m.id)).toBe(true);
  });

  it("Confirm a changed audience also waits for the minute", async () => {
    const w = await world();
    const m = await w.member();
    await w.setSwitch("some");
    expect(await w.isOn(m.id)).toBe(false);
    await w.audience({ memberId: m.id });
    await pin("2027-02-10T20:00:30Z");
    expect(await w.isOn(m.id)).toBe(false);
    await pin("2027-02-10T20:01:01Z");
    expect(await w.isOn(m.id)).toBe(true);
  });
});

describe("A new switch with no row", () => {
  it("Confirm a switch with no row is off in production", async () => {
    const w = await world();
    const m = await w.member();
    process.env.VERCEL_ENV = "production";
    expect(await w.isOn(m.id)).toBe(false);
    expect(await w.isOn(null)).toBe(false);
  });

  it("Confirm a switch with no row is on in development and in previews", async () => {
    const w = await world();
    const m = await w.member();
    expect(await w.isOn(m.id), "VERCEL_ENV unset").toBe(true);
    for (const env of ["development", "preview"]) {
      process.env.VERCEL_ENV = env;
      w.check.clearSwitchCache();
      expect(await w.isOn(m.id), env).toBe(true);
    }
  });

  it("Confirm a row decides over the default, in production too", async () => {
    const w = await world();
    const m = await w.member();
    process.env.VERCEL_ENV = "production";
    await w.setSwitch("everyone");
    expect(await w.isOn(m.id)).toBe(true);
  });
});

describe("The test-only setting", () => {
  it("Confirm APP_SWITCHES=on makes every switch on and APP_SWITCHES=off makes every switch off", async () => {
    const w = await world();
    const m = await w.member();
    await w.setSwitch("off");

    process.env.APP_SWITCHES = "on";
    w.check.clearSwitchCache();
    expect(await w.isOn(m.id)).toBe(true);

    await w.changeState("everyone");
    process.env.APP_SWITCHES = "off";
    w.check.clearSwitchCache();
    expect(await w.isOn(m.id)).toBe(false);
  });

  it("Confirm HQ refuses to start in production when APP_SWITCHES is set, and not otherwise", async () => {
    const { checkTestSettings } = await load(
      "@root/server/features/startup.ts",
    );
    expect(() =>
      checkTestSettings({ VERCEL_ENV: "production", APP_SWITCHES: "on" }),
    ).toThrow();
    expect(() =>
      checkTestSettings({ VERCEL_ENV: "production", APP_SWITCHES: "off" }),
    ).toThrow();
    // Production requires its variables (database, Neon, QStash), so supply them here.
    expect(() =>
      checkTestSettings({
        VERCEL_ENV: "production",
        DATABASE_URL: "x",
        DATABASE_URL_UNPOOLED: "x",
        BETTER_AUTH_SECRET: "x",
        BETTER_AUTH_URL: "x",
        NEON_API_KEY: "x",
        NEON_PROJECT_ID: "x",
        QSTASH_URL: "x",
        QSTASH_TOKEN: "x",
        QSTASH_CURRENT_SIGNING_KEY: "x",
        QSTASH_NEXT_SIGNING_KEY: "x",
      }),
    ).not.toThrow();
    expect(() => checkTestSettings({})).not.toThrow();
    expect(() =>
      checkTestSettings({ VERCEL_ENV: "preview", APP_SWITCHES: "on" }),
    ).not.toThrow();
    expect(() =>
      checkTestSettings({ VERCEL_ENV: "development", APP_SWITCHES: "on" }),
    ).not.toThrow();
    // The e2e server has no VERCEL_ENV.
    expect(() => checkTestSettings({ APP_SWITCHES: "on" })).not.toThrow();
  });

  it("Confirm the server's start-up hook runs the check with the process environment", () => {
    const source = readFileSync(join(root, "instrumentation.ts"), "utf8");
    expect(source).toContain("checkTestSettings");
    expect(source).toContain("process.env");
  });
});

/** The e2e config, leaving this process's environment as it was. */
async function e2eConfig() {
  const touched = [
    "APP_TEST_PAGES",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
  ] as const;
  const before = Object.fromEntries(touched.map((k) => [k, process.env[k]]));
  try {
    return (await load("@root/playwright.config.ts")).default;
  } finally {
    for (const k of touched) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
}

describe("CI runs every switch on, plus a switched-off set", () => {
  it("Confirm the e2e config starts the main server with every switch on, a second server with every switch off, and a switches-off project for it", async () => {
    const config = await e2eConfig();

    const servers = [config.webServer].flat() as {
      command: string;
      url: string;
      env?: Record<string, string>;
    }[];
    const { PORT, OFF_PORT } = await load("@root/tests/support/ports.ts");
    const main = servers.find((s) => s.url.includes(`:${PORT}`));
    const off = servers.find((s) => s.url.includes(`:${OFF_PORT}`));
    expect(main, "the main server on its port").toBeTruthy();
    expect(main!.env?.APP_SWITCHES).toBe("on");
    expect(off, "a second server on the next port").toBeTruthy();
    expect(off!.env?.APP_SWITCHES).toBe("off");
    expect(off!.command).toContain(String(OFF_PORT));

    // Every switched-off spec points itself at the second server.
    const dir = join(root, "tests/acceptance");
    const offSpecs = readdirSync(dir).filter((f) =>
      f.endsWith(".switches-off.spec.ts"),
    );
    expect(offSpecs.length).toBeGreaterThan(0);
    for (const file of offSpecs) {
      expect(
        readFileSync(join(dir, file), "utf8"),
        `${file} points at the second server via offURL`,
      ).toMatch(/baseURL:\s*offURL\b/);
    }
  });
});

describe("Specs that change something the whole chapter shares run apart", () => {
  it("Confirm specs named *.alone run one at a time after all other specs, at both widths, and the parallel projects skip them", async () => {
    type Project = {
      name: string;
      testMatch?: RegExp;
      testIgnore?: RegExp;
      workers?: number;
      dependencies?: string[];
    };
    const projects = (await e2eConfig()).projects as Project[];
    expect(projects.map((p) => p.name).sort()).toEqual([
      "desktop",
      "desktop-alone",
      "phone",
      "phone-alone",
    ]);
    const project = (name: string) => projects.find((p) => p.name === name)!;

    const alone = ["a.alone.spec.ts", "a.alone.switches-off.spec.ts"];
    const together = ["a.spec.ts", "a.switches-off.spec.ts"];
    for (const width of ["phone", "desktop"]) {
      const parallel = project(width);
      const serial = project(`${width}-alone`);
      for (const file of alone) {
        expect(parallel.testIgnore?.test(file), `${width}, ${file}`).toBe(true);
        expect(serial.testMatch?.test(file), `${serial.name}, ${file}`).toBe(
          true,
        );
      }
      for (const file of together) {
        expect(parallel.testIgnore?.test(file), `${width}, ${file}`).toBe(
          false,
        );
        expect(serial.testMatch?.test(file), `${serial.name}, ${file}`).toBe(
          false,
        );
      }
      expect(serial.workers, `${serial.name} runs one test at a time`).toBe(1);
      expect(serial.dependencies).toEqual(
        expect.arrayContaining(["phone", "desktop"]),
      );
    }
    // With one local database, the two serial projects can't overlap either.
    expect(project("desktop-alone").dependencies).toContain("phone-alone");
  });
});

describe("An unknown feature name fails the type check", () => {
  it("Confirm using a name outside the fixed list is a type error, and a real name compiles", () => {
    const lines = [
      `import type { Database } from "../../server/db/index.ts";`,
      `import { isOn } from "../../server/features/check.ts";`,
      ``,
      `declare const db: Database;`,
      ``,
      `export async function realName() {`,
      `  return isOn(db, "calendar-reading", null);`,
      `}`,
      ``,
      `export async function unknownName() {`,
      `  return isOn(db, "not-a-feature", null);`,
      `}`,
      ``,
    ];
    const realLine =
      lines.findIndex((l) => l.includes('"calendar-reading"')) + 1;
    const badLine = lines.findIndex((l) => l.includes('"not-a-feature"')) + 1;
    const { out, errors } = typecheck(`${process.pid}-${Date.now()}`, lines);
    expect(
      out,
      "the switch module exists (otherwise tsc can't find it)",
    ).not.toMatch(/TS2307/);
    expect(errors, out).toHaveLength(1);
    expect(errors[0]).toContain(`(${badLine},`);
    expect(errors[0]).toContain("not-a-feature");
    expect(errors[0]).toMatch(/error TS2345/);
    expect(errors[0]).not.toContain(`(${realLine},`);
  }, 120_000);

  it("Confirm an action's feature must also be a name from the list", () => {
    const lines = [
      `import { z } from "zod";`,
      `import { defineAction } from "../../server/actions/define.ts";`,
      ``,
      `const base = {`,
      `  name: "tests.x",`,
      `  input: z.object({}),`,
      `  permission: "edit-all-calendars" as const,`,
      `  run: async () => 1,`,
      `  audit: () => ({ summary: "s", recordType: "t", recordId: "1", recordName: "n" }),`,
      `};`,
      ``,
      `export const real = defineAction({ ...base, feature: "calendar-reading" });`,
      `export const bad = defineAction({ ...base, feature: "not-a-feature" });`,
      ``,
    ];
    const badLine = lines.findIndex((l) => l.includes('"not-a-feature"')) + 1;
    const { out, errors } = typecheck(`${process.pid}-${Date.now()}-a`, lines);
    expect(out).not.toMatch(/TS2307/);
    expect(errors, out).toHaveLength(1);
    expect(errors[0]).toContain(`(${badLine},`);
    expect(errors[0]).toContain("not-a-feature");
  }, 120_000);
});

describe("Every switch forced on except the named ones (test only)", () => {
  const EXCEPT = "on except calendar-reading,calendar-adding";

  it("Confirm the named switches are off and every other is on, whatever the switch table says", async () => {
    const w = await world();
    await w.setSwitch("everyone", "calendar-reading");
    await w.setSwitch("everyone", "calendar-adding");
    await w.setSwitch("off", "events");
    const m = await w.member();
    process.env.APP_SWITCHES = EXCEPT;

    for (const who of [m.id, null]) {
      expect(await w.isOn(who, "calendar-reading")).toBe(false);
      expect(await w.isOn(who, "calendar-adding")).toBe(false);
      expect(await w.isOn(who, "events")).toBe(true);
      // No row at all.
      expect(await w.isOn(who, "store")).toBe(true);
    }
  });

  it("Confirm forcedSwitch answers for each feature, and nothing when nothing is forced", async () => {
    const check = await load("@root/server/features/check.ts");
    expect(check.forcedSwitch("events")).toBeNull();
    process.env.APP_SWITCHES = "on";
    expect(check.forcedSwitch("events")).toBe(true);
    process.env.APP_SWITCHES = "off";
    expect(check.forcedSwitch("events")).toBe(false);
    process.env.APP_SWITCHES = EXCEPT;
    expect(check.forcedSwitch("calendar-reading")).toBe(false);
    expect(check.forcedSwitch("calendar-adding")).toBe(false);
    expect(check.forcedSwitch("events")).toBe(true);
  });

  it("Confirm an unknown name or an empty list is refused with an error that names it", async () => {
    const w = await world();
    process.env.APP_SWITCHES = "on except calendar-reading";
    expect(await w.isOn(null, "events")).toBe(true);

    process.env.APP_SWITCHES = "on except calendar-reading,not-a-feature";
    // Refused whichever feature is asked about, a listed one included.
    for (const feature of ["events", "calendar-reading"]) {
      await expect(w.isOn(null, feature)).rejects.toThrow(/not-a-feature/);
    }
    for (const empty of ["on except", "on except "]) {
      process.env.APP_SWITCHES = empty;
      await expect(w.isOn(null, "events")).rejects.toThrow(/APP_SWITCHES/);
      // The message says the list is what's wrong, not only "on" or "off".
      await expect(w.isOn(null, "events")).rejects.toThrow(/except/);
    }
  });

  it("Confirm production refuses the except form like any other forced switches", async () => {
    const check = await load("@root/server/features/check.ts");
    process.env.APP_SWITCHES = EXCEPT;
    expect(check.forcedSwitch("events")).toBe(true);
    process.env.VERCEL_ENV = "production";
    expect(() => check.forcedSwitch("events")).toThrow(/APP_SWITCHES/);
    const startup = await load("@root/server/features/startup.ts");
    expect(() => startup.checkTestSettings(process.env)).toThrow();
  });

  // Work HQ does by itself asks whether a feature is on for anyone at all.
  it("Confirm a named feature is on for nobody and every other for someone, whatever the switch table says", async () => {
    const w = await world();
    await w.setSwitch("everyone", "waiting-list");
    await w.setSwitch("everyone", "guests");
    await w.setSwitch("off", "events");
    process.env.APP_SWITCHES = "on except waiting-list,guests";

    expect(await w.check.isOnForAnyone(w.db, "waiting-list")).toBe(false);
    expect(await w.check.isOnForAnyone(w.db, "guests")).toBe(false);
    expect(await w.check.isOnForAnyone(w.db, "events")).toBe(true);
    // No row at all.
    expect(await w.check.isOnForAnyone(w.db, "store")).toBe(true);
  });

  it("Confirm a feature is on for someone unless it's off, and on or off forces every one", async () => {
    const w = await world();
    await w.setSwitch("off", "events");
    await w.setSwitch("some", "guests");
    await w.setSwitch("everyone", "waiting-list");
    const forAnyone = async () => [
      await w.check.isOnForAnyone(w.db, "events"),
      await w.check.isOnForAnyone(w.db, "guests"),
      await w.check.isOnForAnyone(w.db, "waiting-list"),
    ];

    expect(await forAnyone()).toEqual([false, true, true]);
    process.env.APP_SWITCHES = "on";
    expect(await forAnyone()).toEqual([true, true, true]);
    process.env.APP_SWITCHES = "off";
    expect(await forAnyone()).toEqual([false, false, false]);
  });

  it("Confirm no page shows the Testing label while some switches are forced off", async () => {
    const w = await world();
    await w.setSwitch("some");
    const m = await w.member();
    await w.audience({ memberId: m.id });
    const permissions = await load("@root/server/permissions/check.ts");
    const access = await permissions.loadAccess(w.db, m.id);
    expect(await w.check.testingFeatures(w.db, access)).toEqual([FEATURE]);

    process.env.APP_SWITCHES = "on except events";
    expect(await w.check.testingFeatures(w.db, access)).toEqual([]);
  });

  it("Confirm a named feature's pages answer not found before they render, and other features' pages open", async () => {
    const { featureGate } = await load("@root/server/features/gate.ts");
    process.env.APP_SWITCHES = EXCEPT;
    const noDatabase = () => {
      throw new Error("read the database");
    };
    // The test page stands in for the calendar-reading feature's pages.
    for (const headers of [
      new Headers(),
      new Headers({ cookie: "better-auth.session_token=any" }),
    ]) {
      process.env.APP_TEST_PAGES = "1";
      try {
        expect(
          await featureGate("/test/feature-switch", headers, noDatabase),
        ).toBe("not-found");
        process.env.APP_SWITCHES = "on except events";
        expect(
          await featureGate("/test/feature-switch", headers, noDatabase),
        ).toBe("pass");
        process.env.APP_SWITCHES = EXCEPT;
      } finally {
        delete process.env.APP_TEST_PAGES;
      }
    }
  });

  it("Confirm a page's own switch check shows not found for a named feature only", async () => {
    vi.resetModules();
    vi.doMock("next/server", () => ({ connection: async () => {} }));
    vi.doMock("next/navigation", () => ({
      notFound: () => {
        throw new Error("not found");
      },
    }));
    try {
      const { requireFeature } = await load("@root/server/features/page.ts");
      process.env.APP_SWITCHES = EXCEPT;
      await expect(requireFeature("calendar-reading")).rejects.toThrow(
        "not found",
      );
      await expect(requireFeature("events")).resolves.toBeUndefined();
    } finally {
      vi.doUnmock("next/server");
      vi.doUnmock("next/navigation");
      vi.resetModules();
    }
  });

  it("Confirm Google sign-in, invitations, notifications and the waiting list treat a named switch as off", async () => {
    const w = await world();
    const { signInAvailable } = await load("@root/server/google/sign-in.ts");
    const { invitationsOpen } = await load("@root/server/onboarding.ts");
    const { withNotificationsOn } = await load(
      "@root/server/notifications/switch.ts",
    );
    const { fillSpot } = await load("@root/server/waitlist.ts");
    for (const name of ["google-sign-in", "invitations", "notifications"]) {
      await w.setSwitch("everyone", name);
    }
    const m = await w.member();

    process.env.APP_SWITCHES =
      "on except google-sign-in,invitations,notifications,waiting-list";
    expect(await signInAvailable(w.db)).toBe(false);
    expect(await invitationsOpen(w.db)).toBe(false);
    expect(await withNotificationsOn(w.db, [m.id])).toEqual([]);
    // Switched off, the waiting list moves nobody and reads nothing. The
    // event's chat still follows its sign-up list, since someone may just have
    // cancelled; given an array, that is noted there for the caller to do.
    const untouchable = new Proxy(
      {},
      {
        get: () => {
          throw new Error("the waiting list read the database");
        },
      },
    );
    const later: unknown[] = [];
    await expect(
      fillSpot(untouchable, "any-event", later),
    ).resolves.toBeUndefined();
    expect(later).toEqual([{ eventId: "any-event", signedUp: [] }]);

    process.env.APP_SWITCHES = "on except events";
    expect(await signInAvailable(w.db)).toBe(true);
    expect(await invitationsOpen(w.db)).toBe(true);
    expect(await withNotificationsOn(w.db, [m.id])).toEqual([m.id]);
  });
});
