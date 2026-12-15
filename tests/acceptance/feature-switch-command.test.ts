// Acceptance tests for the developers' feature switch command
// (`pnpm switch list`, `pnpm switch <name> off|everyone`,
// `pnpm switch <name> some <who...>`). It has no screen, so these are Vitest
// integration tests (PGlite) plus spawns of scripts/switch.ts.
//
// The interface these tests build to:
//
//   server/features/command.ts
//     listSwitches(db)  one row per entry of FEATURES (server/features/list.ts),
//         in that order: { name, label, state, audience, changedAt, changedBy }
//         state      "off" | "some" | "everyone" | "unset" (no row yet)
//         audience   display strings: "Testers (group)", "VP Service
//                    (position)", "Alumni (account type)", "Jane Doe (member)"
//         changedAt  Date, or null when never changed
//         changedBy  the member's name; "a developer" when changedAt is set and
//                    no member did it; null when never changed
//     changeSwitch(db, name, state, who)  changes one switch in one transaction
//         (see the tests for what it writes) or throws SwitchCommandError,
//         whose message ends with "Nothing was changed.", having changed nothing
//     SwitchCommandError
//     formatList(rows)  the text `pnpm switch list` prints for listSwitches'
//         rows: a string (or an array of lines), one line per switch
//
//   scripts/switch.ts, run as the "switch" script in package.json. It checks
//   DATABASE_URL before it connects to anything.
//
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// "Today" is pinned to 2027-02-10 (20:00 UTC) unless a test pins another day;
// the current term runs 2027-01-19 .. 2027-05-14.
import { spawnSync } from "node:child_process";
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

const PINNED = "2027-02-10T20:00:00Z";
const FEATURE = "calendar-reading";
const FEATURE_LABEL = "Calendar reading";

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

/** A fresh database with a current term, groups, positions and members. */
async function world() {
  await pin(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq } = await load("drizzle-orm");
  const list = await load("@root/server/features/list.ts");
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
  const service = await insert(s.groups, { name: "Service Committee" });
  const fellowship = await insert(s.groups, { name: "Fellowship Committee" });
  const vpService = await insert(s.positions, {
    groupId: service.id,
    name: "VP Service",
  });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });
  const jane = await insert(s.members, {
    firstName: "Jane",
    lastName: "Doe",
    email: "jane@example.test",
  });

  const command = await load("@root/server/features/command.ts");

  const switches = async () =>
    (await db.select().from(s.featureSwitches)) as {
      name: string;
      state: string;
      changedAt: Date | null;
      changedByMemberId: string | null;
    }[];
  const audienceRows = async (name: string = FEATURE) =>
    (
      await db
        .select()
        .from(s.featureSwitchAudience)
        .where(eq(s.featureSwitchAudience.switchName, name))
    ).map((a: Record<string, unknown>) => ({
      groupId: a.groupId ?? null,
      positionId: a.positionId ?? null,
      accountTypeId: a.accountTypeId ?? null,
      memberId: a.memberId ?? null,
    })) as {
      groupId: string | null;
      positionId: string | null;
      accountTypeId: string | null;
      memberId: string | null;
    }[];
  const audits = async () =>
    (await db.select().from(s.auditLog)) as {
      at: Date;
      actorMemberId: string | null;
      action: string;
      summary: string;
      recordType: string;
      recordId: string;
      recordName: string;
    }[];
  const snapshot = async () =>
    JSON.stringify([
      await db.select().from(s.featureSwitches),
      await db.select().from(s.featureSwitchAudience),
      await db.select().from(s.auditLog),
    ]);

  return {
    ...t,
    s,
    eq,
    list,
    command,
    insert,
    term,
    groups: { service, fellowship },
    vpService,
    alumni,
    jane,
    switches,
    audienceRows,
    audits,
    snapshot,
    change: (name: string, state: string, who: string[] = []) =>
      command.changeSwitch(db, name, state, who),
  };
}

type World = Awaited<ReturnType<typeof world>>;

describe("Listing the switches", () => {
  it("Confirm every switch in the fixed list shows once, in the list's order, as unset when it has never been changed", async () => {
    const w = await world();
    const rows = await w.command.listSwitches(w.db);
    expect(rows.map((r: { name: string }) => r.name)).toEqual(
      w.list.FEATURES.map((f: { name: string }) => f.name),
    );
    for (const row of rows) {
      const feature = w.list.FEATURES.find(
        (f: { name: string }) => f.name === row.name,
      );
      expect(row).toMatchObject({
        label: feature.label,
        state: "unset",
        audience: [],
        changedAt: null,
        changedBy: null,
      });
    }
  });

  it("Confirm a switch on for some people lists who it is on for, by name and kind, and who changed it and when", async () => {
    const w = await world();
    const at = new Date("2027-02-01T18:30:00Z");
    await w.insert(w.s.featureSwitches, {
      name: FEATURE,
      state: "some",
      changedAt: at,
      changedByMemberId: w.jane.id,
    });
    const target = (t: object) =>
      w.insert(w.s.featureSwitchAudience, { switchName: FEATURE, ...t });
    await target({ groupId: w.s.TESTERS_GROUP_ID });
    await target({ positionId: w.vpService.id });
    await target({ accountTypeId: w.alumni.id });
    await target({ memberId: w.jane.id });

    const rows = await w.command.listSwitches(w.db);
    const row = rows.find((r: { name: string }) => r.name === FEATURE);
    expect(row.state).toBe("some");
    expect([...row.audience].sort()).toEqual(
      [
        "Alumni (account type)",
        "Jane Doe (member)",
        "Testers (group)",
        "VP Service (position)",
      ].sort(),
    );
    expect(new Date(row.changedAt).getTime()).toBe(at.getTime());
    expect(row.changedBy).toBe("Jane Doe");
    // The others are untouched.
    const other = rows.find((r: { name: string }) => r.name !== FEATURE);
    expect(other.state).toBe("unset");
  });

  it("Confirm a change made by the command, with no member behind it, says a developer did it", async () => {
    const w = await world();
    await w.insert(w.s.featureSwitches, {
      name: FEATURE,
      state: "everyone",
      changedAt: new Date("2027-02-01T18:30:00Z"),
      changedByMemberId: null,
    });
    const rows = await w.command.listSwitches(w.db);
    const row = rows.find((r: { name: string }) => r.name === FEATURE);
    expect(row.state).toBe("everyone");
    expect(row.changedBy).toBe("a developer");
  });
});

describe("Changing a switch", () => {
  it("Confirm turning a switch on for everyone saves it, and writes one audit entry made by a developer", async () => {
    const w = await world();
    await w.change(FEATURE, "everyone");

    const rows = await w.switches();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: FEATURE,
      state: "everyone",
      changedByMemberId: null,
    });
    expect(new Date(rows[0].changedAt!).getTime()).toBe(
      new Date(PINNED).getTime(),
    );

    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorMemberId: null,
      action: "feature-switches.change",
      recordType: "feature-switch",
      recordId: FEATURE,
      recordName: FEATURE_LABEL,
    });
    expect(audits[0].summary.startsWith("A developer turned")).toBe(true);
    expect(audits[0].summary).toContain(FEATURE_LABEL);
    expect(audits[0].summary).toContain("on for everyone");
    expect(new Date(audits[0].at).getTime()).toBe(new Date(PINNED).getTime());
  });

  it("Confirm turning a switch off saves it and the audit entry says it is off", async () => {
    const w = await world();
    await w.change(FEATURE, "off");
    expect((await w.switches())[0]).toMatchObject({
      name: FEATURE,
      state: "off",
      changedByMemberId: null,
    });
    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe("feature-switches.change");
    expect(audits[0].summary.startsWith("A developer turned")).toBe(true);
    expect(audits[0].summary).toContain(FEATURE_LABEL);
    expect(audits[0].summary).toMatch(/\boff\b/);
  });

  it("Confirm turning a switch on for some people with testers names the Testers group in its audience and in the audit entry", async () => {
    const w = await world();
    await w.change(FEATURE, "some", ["testers"]);

    expect((await w.switches())[0]).toMatchObject({
      name: FEATURE,
      state: "some",
      changedByMemberId: null,
    });
    expect(await w.audienceRows()).toEqual([
      {
        groupId: w.s.TESTERS_GROUP_ID,
        positionId: null,
        accountTypeId: null,
        memberId: null,
      },
    ]);
    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0].summary.startsWith("A developer turned")).toBe(true);
    expect(audits[0].summary).toContain(FEATURE_LABEL);
    expect(audits[0].summary).toContain("on for some people (Testers)");
  });

  it("Confirm names given as a group, position, account type and member each pick that kind, whatever the capital letters, and the audit entry names them", async () => {
    const w = await world();
    await w.change(FEATURE, "some", [
      "group:TESTERS",
      "position:vp service",
      "type:ALUMNI",
      "member:Jane Doe",
    ]);
    const rows = await w.audienceRows();
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(
      expect.objectContaining({ groupId: w.s.TESTERS_GROUP_ID }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ positionId: w.vpService.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ accountTypeId: w.alumni.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ memberId: w.jane.id }),
    );
    const [audit] = await w.audits();
    expect(audit.summary).toContain("on for some people (");
    for (const name of ["Testers", "VP Service", "Alumni", "Jane Doe"]) {
      expect(audit.summary, name).toContain(name);
    }
  });

  it("Confirm a bare name finds the one group, position, account type or member it matches, a member by full name or email", async () => {
    const w = await world();
    await w.change(FEATURE, "some", [
      "Service Committee",
      "vp service",
      "alumni",
      "jane@example.test",
    ]);
    const rows = await w.audienceRows();
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(
      expect.objectContaining({ groupId: w.groups.service.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ positionId: w.vpService.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ accountTypeId: w.alumni.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ memberId: w.jane.id }),
    );

    await w.change("notifications", "some", ["jane doe"]);
    expect(await w.audienceRows("notifications")).toEqual([
      expect.objectContaining({ memberId: w.jane.id }),
    ]);
  });

  it("Confirm changing a switch again replaces its audience, keeps one row for it, and adds another audit entry", async () => {
    const w = await world();
    await w.change(FEATURE, "some", ["testers"]);
    await pin("2027-02-10T20:05:00Z");
    await w.change(FEATURE, "some", ["position:vp service"]);

    expect(await w.switches()).toHaveLength(1);
    expect(await w.audienceRows()).toEqual([
      {
        groupId: null,
        positionId: w.vpService.id,
        accountTypeId: null,
        memberId: null,
      },
    ]);
    expect(await w.audits()).toHaveLength(2);
    expect(new Date((await w.switches())[0].changedAt!).getTime()).toBe(
      new Date("2027-02-10T20:05:00Z").getTime(),
    );
  });

  it("Confirm turning a switch off or on for everyone keeps who it was on for", async () => {
    const w = await world();
    await w.change(FEATURE, "some", ["testers", "alumni"]);
    const before = await w.audienceRows();
    expect(before).toHaveLength(2);

    await w.change(FEATURE, "off");
    expect((await w.switches())[0].state).toBe("off");
    expect(await w.audienceRows()).toHaveLength(2);

    await w.change(FEATURE, "everyone");
    expect((await w.switches())[0].state).toBe("everyone");
    expect(await w.audienceRows()).toHaveLength(2);

    // And it reads back as it was, so turning it to some people again is easy.
    const rows = await w.command.listSwitches(w.db);
    const row = rows.find((r: { name: string }) => r.name === FEATURE);
    expect([...row.audience].sort()).toEqual(
      ["Alumni (account type)", "Testers (group)"].sort(),
    );
    expect(row.changedBy).toBe("a developer");
  });

  it("Confirm the change reaches isOn within a minute", async () => {
    const w = await world();
    const check = await load("@root/server/features/check.ts");
    const permissions = await load("@root/server/permissions/check.ts");
    const holder = await w.insert(w.s.members, {
      firstName: "Tess",
      lastName: "Tester",
      email: "tess@example.test",
    });
    // The Testers group comes with the database; a position in it is made here.
    const tester = await w.insert(w.s.positions, {
      groupId: w.s.TESTERS_GROUP_ID,
      name: "Early tester",
    });
    await w.insert(w.s.positionHolders, {
      positionId: tester.id,
      memberId: holder.id,
      termId: w.term.id,
    });
    const isOn = async (memberId: string) =>
      check.isOn(
        w.db,
        FEATURE,
        await permissions.loadAccess(w.db, memberId),
      ) as Promise<boolean>;

    // In production a switch nobody has changed is off.
    process.env.VERCEL_ENV = "production";
    expect(await isOn(holder.id)).toBe(false);

    await w.change(FEATURE, "some", ["testers"]);
    await pin("2027-02-10T20:01:01Z");
    expect(await isOn(holder.id)).toBe(true);
    expect(await isOn(w.jane.id)).toBe(false);
  });
});

describe("Refusing a change", () => {
  async function refused(w: World, run: () => Promise<unknown>) {
    const before = await w.snapshot();
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, "it throws").toBeInstanceOf(w.command.SwitchCommandError);
    const message = (error as Error).message;
    expect(message.endsWith("Nothing was changed.")).toBe(true);
    expect(message.length).toBeGreaterThan("Nothing was changed.".length + 10);
    expect(await w.snapshot(), "nothing was written").toBe(before);
    return message;
  }

  it("Confirm a name that isn't in the fixed list is refused", async () => {
    const w = await world();
    await refused(w, () => w.change("not-a-feature", "everyone"));
    await refused(w, () => w.change("Calendar reading", "off"));
    await refused(w, () => w.change("", "off"));
  });

  it("Confirm a state other than off, some or everyone is refused", async () => {
    const w = await world();
    await refused(w, () => w.change(FEATURE, "maybe"));
    await refused(w, () => w.change(FEATURE, "unset"));
    await refused(w, () => w.change(FEATURE, ""));
  });

  it("Confirm some with nobody named is refused", async () => {
    const w = await world();
    await refused(w, () => w.change(FEATURE, "some", []));
  });

  it("Confirm names given with off or everyone are refused", async () => {
    const w = await world();
    await refused(w, () => w.change(FEATURE, "off", ["testers"]));
    await refused(w, () => w.change(FEATURE, "everyone", ["testers"]));
  });

  it("Confirm a name that matches nothing is refused, and so is a list with one good name and one that matches nothing", async () => {
    const w = await world();
    const message = await refused(w, () =>
      w.change(FEATURE, "some", ["nobody at all"]),
    );
    expect(message).toContain("nobody at all");
    await refused(w, () => w.change(FEATURE, "some", ["testers", "nobody"]));
    await refused(w, () => w.change(FEATURE, "some", ["group:vp service"]));
  });

  it("Confirm a refused change leaves an existing switch, its audience and the audit log as they were", async () => {
    const w = await world();
    await w.change(FEATURE, "some", ["testers"]);
    await refused(w, () => w.change(FEATURE, "some", ["testers", "nobody"]));
    await refused(w, () => w.change(FEATURE, "everyone", ["alumni"]));
    expect((await w.switches())[0].state).toBe("some");
    expect(await w.audienceRows()).toHaveLength(1);
    expect(await w.audits()).toHaveLength(1);
  });

  it("Confirm a deleted group or position isn't found", async () => {
    const w = await world();
    await w.insert(w.s.groups, {
      name: "Old Committee",
      deletedAt: new Date("2026-12-01T00:00:00Z"),
    });
    await w.insert(w.s.positions, {
      groupId: w.groups.service.id,
      name: "Old Chair",
      deletedAt: new Date("2026-12-01T00:00:00Z"),
    });
    await refused(w, () => w.change(FEATURE, "some", ["Old Committee"]));
    await refused(w, () => w.change(FEATURE, "some", ["position:Old Chair"]));
  });

  it("Confirm a bare name that matches more than one kind is refused as ambiguous, and naming the kind makes it work", async () => {
    const w = await world();
    // "Outreach" is both a group and a position.
    await w.insert(w.s.groups, { name: "Outreach" });
    await w.insert(w.s.positions, {
      groupId: w.groups.fellowship.id,
      name: "Outreach",
    });
    const message = await refused(w, () =>
      w.change(FEATURE, "some", ["outreach"]),
    );
    expect(message.toLowerCase()).toMatch(/more than one|ambiguous/);

    await w.change(FEATURE, "some", ["group:outreach"]);
    const rows = await w.audienceRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].groupId).not.toBeNull();
  });

  it("Confirm a name that matches more than one entry of one kind is refused, with or without its kind", async () => {
    const w = await world();
    // Two positions called Chair, in two groups; two members called Sam Lee.
    await w.insert(w.s.positions, {
      groupId: w.groups.service.id,
      name: "Chair",
    });
    await w.insert(w.s.positions, {
      groupId: w.groups.fellowship.id,
      name: "Chair",
    });
    await w.insert(w.s.members, {
      firstName: "Sam",
      lastName: "Lee",
      email: "sam1@example.test",
    });
    await w.insert(w.s.members, {
      firstName: "Sam",
      lastName: "Lee",
      email: "sam2@example.test",
    });
    await refused(w, () => w.change(FEATURE, "some", ["chair"]));
    await refused(w, () => w.change(FEATURE, "some", ["position:chair"]));
    await refused(w, () => w.change(FEATURE, "some", ["Sam Lee"]));
    await refused(w, () => w.change(FEATURE, "some", ["member:sam lee"]));
    // Their email still picks one of them.
    await w.change(FEATURE, "some", ["sam1@example.test"]);
    expect(await w.audienceRows()).toHaveLength(1);
  });
});

describe("The list printed by the command", () => {
  const rows = () => {
    return [
      {
        name: "audit-log",
        label: "Audit log",
        state: "unset",
        audience: [],
        changedAt: null,
        changedBy: null,
      },
      {
        name: "calendar-reading",
        label: "Calendar reading",
        state: "some",
        audience: ["Testers (group)", "VP Service (position)"],
        changedAt: new Date("2027-02-01T18:30:00Z"),
        changedBy: "a developer",
      },
      {
        name: "notifications",
        label: "Notifications",
        state: "everyone",
        audience: [],
        changedAt: new Date("2027-02-03T09:00:00Z"),
        changedBy: "Jane Doe",
      },
      {
        name: "roster",
        label: "Members",
        state: "off",
        audience: [],
        changedAt: new Date("2027-02-04T09:00:00Z"),
        changedBy: "a developer",
      },
    ];
  };

  async function lines() {
    const { formatList } = await load("@root/server/features/command.ts");
    const out = formatList(rows());
    const all: string[] = Array.isArray(out) ? out : String(out).split("\n");
    return all.map((l) => l.trimEnd()).filter((l) => l.length > 0);
  }
  const lineFor = (all: string[], name: string) => {
    const found = all.filter((l) => l.includes(name));
    expect(found, `exactly one line names ${name}`).toHaveLength(1);
    return found[0];
  };

  it("Confirm the list has one line for each switch with its name and state", async () => {
    const all = await lines();
    expect(all).toHaveLength(rows().length);
    expect(lineFor(all, "audit-log")).toMatch(/unset|not set|no state/i);
    expect(lineFor(all, "calendar-reading")).toMatch(/some/i);
    expect(lineFor(all, "notifications")).toMatch(/everyone/i);
    expect(lineFor(all, "roster")).toMatch(/\boff\b/i);
  });

  it("Confirm a switch on for some people lists who it is on for", async () => {
    const line = lineFor(await lines(), "calendar-reading");
    expect(line).toContain("Testers (group)");
    expect(line).toContain("VP Service (position)");
  });

  it("Confirm a switch that was never changed says so, and a changed one says who changed it, a developer included", async () => {
    const all = await lines();
    expect(lineFor(all, "audit-log")).toMatch(/never/i);
    expect(lineFor(all, "calendar-reading")).toContain("a developer");
    expect(lineFor(all, "notifications")).toContain("Jane Doe");
    expect(lineFor(all, "notifications")).not.toMatch(/never/i);
    expect(lineFor(all, "notifications")).toMatch(/2027/);
  });
});

describe("The switch command line", () => {
  const runScript = (args: string[]) => {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    return spawnSync(process.execPath, ["scripts/switch.ts", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
  };

  it("Confirm package.json has a switch script that runs scripts/switch.ts", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts.switch).toBeTruthy();
    expect(pkg.scripts.switch).toContain("scripts/switch.ts");
  });

  for (const args of [
    ["list"],
    [FEATURE, "everyone"],
    [FEATURE, "off"],
    [FEATURE, "some", "testers"],
  ]) {
    it(`Confirm "switch ${args.join(" ")}" without a database address stops, says to set DATABASE_URL and that nothing was changed`, () => {
      const run = runScript(args);
      expect(run.status).not.toBeNull();
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain("DATABASE_URL");
      expect(run.stderr).toContain("Nothing was changed.");
    });
  }
});
