// Acceptance tests for the Testers group and the "Testing" label's data.
// Vitest + PGlite. The label on a page title and the "waits for a switch" text
// are in testing-label.spec.ts and waits-for-switch.*.
//
// The interface these tests build to:
//
//   server/features/check.ts
//     testingFeatures(db, access)  the names of the features whose switch is
//         "some people" and on for this member, in no particular order. Empty
//         for a member who isn't chosen, for features that are off or on for
//         everyone, for nobody signed in (access null), and while APP_SWITCHES
//         forces the switches.
//
//   app/(app)/_shell/load.ts passes it to every page as `shell.testing`.
//
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// "Today" is pinned to 2027-02-10 (20:00 UTC); the current term runs
// 2027-01-19 .. 2027-05-14. Switch lists are kept for a minute, so each test
// moves the pinned clock on by more than that between a change and its check.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "../..");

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
  close: () => Promise<void>;
};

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

const FEATURE = "calendar-reading";

async function world() {
  await pin("2027-02-10T20:00:00Z");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const check = await load("@root/server/features/check.ts");
  const permissions = await load("@root/server/permissions/check.ts");
  const groupActions = await load("@root/server/actions/groups.ts");
  const { eq } = await load("drizzle-orm");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as {
      id: string;
    };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  /** A member who only has the permission to manage groups and positions. */
  const groupManager = async () => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, {
      roleId: role.id,
      permission: "manage-groups-and-positions",
    });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };

  // Managing groups itself sits behind a switch.
  await insert(s.featureSwitches, {
    name: "groups-and-positions",
    state: "everyone",
  });

  const setSwitch = (name: string, state: string) =>
    insert(s.featureSwitches, { name, state });
  const audience = (name: string, target: object) =>
    insert(s.featureSwitchAudience, { switchName: name, ...target });
  const access = async (memberId: string) =>
    permissions.loadAccess(db, memberId);
  const isOn = async (memberId: string, feature: string = FEATURE) =>
    check.isOn(db, feature, await access(memberId)) as Promise<boolean>;
  const testing = async (memberId: string | null) =>
    (await check.testingFeatures(
      db,
      memberId === null ? null : await access(memberId),
    )) as string[];

  // The Testers group comes with the database; a position in it is made here.
  const testerPosition = await insert(s.positions, {
    groupId: s.TESTERS_GROUP_ID,
    name: "Early tester",
  });

  return {
    s,
    db,
    eq,
    check,
    groupActions,
    insert,
    term,
    member,
    groupManager,
    setSwitch,
    audience,
    isOn,
    testing,
    testerPosition,
  };
}

describe("Adding and removing a tester", () => {
  it("Confirm adding someone to the Testers group turns on a feature that is on for the Testers group within a minute, and removing them turns it off again", async () => {
    const w = await world();
    await w.setSwitch(FEATURE, "some");
    await w.audience(FEATURE, { groupId: w.s.TESTERS_GROUP_ID });
    const manager = await w.groupManager();
    const person = await w.member();
    const actor = { memberId: manager.id };

    expect(await w.isOn(person.id), "before they're added").toBe(false);

    const added = await w.groupActions.addHolders(w.db, actor, {
      positionId: w.testerPosition.id,
      termId: w.term.id,
      memberIds: [person.id],
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    await pin("2027-02-10T20:01:01Z");
    expect(await w.isOn(person.id), "a minute after they're added").toBe(true);

    const removed = await w.groupActions.removeHolder(w.db, actor, {
      positionId: w.testerPosition.id,
      termId: w.term.id,
      memberId: person.id,
    });
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    await pin("2027-02-10T20:02:02Z");
    expect(await w.isOn(person.id), "a minute after they're removed").toBe(
      false,
    );
  });

  it("Confirm a member outside the Testers group stays off while a tester is on", async () => {
    const w = await world();
    await w.setSwitch(FEATURE, "some");
    await w.audience(FEATURE, { groupId: w.s.TESTERS_GROUP_ID });
    const manager = await w.groupManager();
    const tester = await w.member();
    const bystander = await w.member();
    await w.groupActions.addHolders(
      w.db,
      { memberId: manager.id },
      {
        positionId: w.testerPosition.id,
        termId: w.term.id,
        memberIds: [tester.id],
      },
    );
    await pin("2027-02-10T20:01:01Z");
    expect(await w.isOn(tester.id)).toBe(true);
    expect(await w.isOn(bystander.id)).toBe(false);
  });
});

describe("Which features are being tested", () => {
  it("Confirm a member added to the Testers group is told about a feature on for Testers, and no longer once removed", async () => {
    const w = await world();
    await w.setSwitch(FEATURE, "some");
    await w.audience(FEATURE, { groupId: w.s.TESTERS_GROUP_ID });
    const manager = await w.groupManager();
    const person = await w.member();
    const actor = { memberId: manager.id };
    const hold = { positionId: w.testerPosition.id, termId: w.term.id };

    expect(await w.testing(person.id)).toEqual([]);
    await w.groupActions.addHolders(w.db, actor, {
      ...hold,
      memberIds: [person.id],
    });
    await pin("2027-02-10T20:01:01Z");
    expect(await w.testing(person.id)).toEqual([FEATURE]);
    await w.groupActions.removeHolder(w.db, actor, {
      ...hold,
      memberId: person.id,
    });
    await pin("2027-02-10T20:02:02Z");
    expect(await w.testing(person.id)).toEqual([]);
  });

  async function features() {
    const w = await world();
    const tester = await w.member();
    const other = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: w.testerPosition.id,
      memberId: tester.id,
      termId: w.term.id,
    });
    // On for some people, with the Testers group.
    await w.setSwitch("calendar-reading", "some");
    await w.audience("calendar-reading", { groupId: w.s.TESTERS_GROUP_ID });
    // On for some people, but only one other member.
    await w.setSwitch("requirements", "some");
    await w.audience("requirements", { memberId: other.id });
    // Not "some people".
    await w.setSwitch("notifications", "everyone");
    await w.setSwitch("roster", "off");
    return { w, tester, other };
  }

  it("Confirm a tester is told only the features that are on for some people and for them", async () => {
    const { w, tester } = await features();
    expect(await w.testing(tester.id)).toEqual(["calendar-reading"]);
  });

  it("Confirm a member who is chosen for a different feature gets that one, and a member who isn't chosen for any gets none", async () => {
    const { w, other } = await features();
    expect(await w.testing(other.id)).toEqual(["requirements"]);
    const nobody = await w.member();
    expect(await w.testing(nobody.id)).toEqual([]);
  });

  it("Confirm nobody signed in is told no features", async () => {
    const { w } = await features();
    expect(await w.testing(null)).toEqual([]);
  });

  it("Confirm a feature with no switch row yet, which is on for everyone in development, isn't listed", async () => {
    const w = await world();
    const m = await w.member();
    expect(await w.testing(m.id)).toEqual([]);
  });

  it("Confirm the test-only setting that forces every switch on or off lists nothing", async () => {
    const { w, tester } = await features();
    process.env.APP_SWITCHES = "on";
    w.check.clearSwitchCache();
    expect(await w.testing(tester.id)).toEqual([]);
    process.env.APP_SWITCHES = "off";
    w.check.clearSwitchCache();
    expect(await w.testing(tester.id)).toEqual([]);
  });

  it("Confirm the list follows the switch: on for everyone, it stops being a testing feature within a minute", async () => {
    const { w, tester } = await features();
    expect(await w.testing(tester.id)).toEqual(["calendar-reading"]);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "everyone" })
      .where(w.eq(w.s.featureSwitches.name, "calendar-reading"));
    await pin("2027-02-10T20:01:01Z");
    expect(await w.testing(tester.id)).toEqual([]);
  });
});

describe("The shell", () => {
  it("Confirm the signed-in shell is given the testing features it passes to every page", () => {
    const source = readFileSync(
      path.join(root, "app/(app)/_shell/load.ts"),
      "utf8",
    );
    expect(source).toContain("testingFeatures");
    expect(source).toMatch(/\btesting\b/);
  });
});
