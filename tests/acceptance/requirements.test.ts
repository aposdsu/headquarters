// Acceptance tests for Requirements, server and pure code.
// Vitest + PGlite. The screens are in requirements.spec.ts (Playwright).
//
// The interface these tests build to (written before any code):
//   lib/duration.ts            parseDuration(text): number | null  (minutes; null when unreadable)
//                              formatDuration(minutes): string     ("1h 30m", "15h", "45m", "12h 30m")
//                              durationInWords(minutes): string    ("1 hour 30 minutes", "15 hours", "45 minutes")
//   lib/requirement-colors.ts  REQUIREMENT_COLORS: the eight ids in the order a new requirement takes them:
//                              blue, green, purple, orange, pink, yellow, red, gray
//                              nextRequirementColor(used: string[]): string  (first unused; one of the eight when all are used)
//   server/requirements.ts     listRequirements(db, termId?) -> rows for that term (default: the current term):
//                              { id, name, color, kind, parts: string[], blockHandCredit: boolean,
//                                cap: number | null (minutes for hours, a number for a count), termId }
//                              kind is "hours" | "count" | "percentage" | "counter"
//   server/actions/requirements.ts   (permission "set-requirements", feature switch "requirements")
//     createRequirement(db, actor, { name, color?, kind, parts?, blockHandCredit?, cap? }) -> data { id }
//         cap is the text typed in the cap field (hours: a duration; count: a whole number), or null.
//         color left out = the first color no requirement of the term uses. Saved for the current term.
//     updateRequirement(db, actor, { id, ...same fields })
//     deleteRequirement(db, actor, { id })
//     describeRequirementDelete(db, actor, { id }) -> data { credits, members, events, upcomingMainEvents, calendar }
//   server/features/list.ts    a "requirements" entry whose paths include "/requirements"
//
// Gap: credit and events don't exist yet, so "what will change" can only be
// proven with zeros here ("Nobody has credit for it yet."). The counts for a
// requirement WITH credit can only be tested once credit exists.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
const COUNT_ERROR = "Enter a whole number, like 6.";

// ---- the duration field's reading ------------------------------------------

describe("The duration field", () => {
  it("Confirm 1:30, 1h 30m, 1.5h, 90m and 1.5 all read as 1 hour 30 minutes", async () => {
    const { parseDuration } = await load("@root/lib/duration.ts");
    for (const text of ["1:30", "1h 30m", "1.5h", "90m", "1.5"]) {
      expect(parseDuration(text), text).toBe(90);
    }
  });

  it("Confirm a bare number is hours, and spaces, hrs, hours and min are fine", async () => {
    const { parseDuration } = await load("@root/lib/duration.ts");
    expect(parseDuration("2")).toBe(120);
    expect(parseDuration("15")).toBe(900);
    expect(parseDuration(" 1 hr 30 min ")).toBe(90);
    expect(parseDuration("15 hours")).toBe(900);
    expect(parseDuration("2 hrs")).toBe(120);
    expect(parseDuration("45 minutes")).toBe(45);
    expect(parseDuration("0:45")).toBe(45);
    expect(parseDuration("12:30")).toBe(750);
  });

  it("Confirm input it can't read gives nothing: 1:75, minutes after a colon over 59, words and negatives", async () => {
    const { parseDuration } = await load("@root/lib/duration.ts");
    for (const text of [
      "1:75",
      "1:60",
      "15 hrs and a half",
      "abc",
      "-1",
      "1:",
    ]) {
      expect(parseDuration(text), text).toBeNull();
    }
  });

  it("Confirm hours are written 1h 30m, 15h, 45m and 12h 30m, never as decimals", async () => {
    const { formatDuration } = await load("@root/lib/duration.ts");
    expect(formatDuration(90)).toBe("1h 30m");
    expect(formatDuration(900)).toBe("15h");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(750)).toBe("12h 30m");
  });

  it("Confirm the line under the field says what it read, in words", async () => {
    const { durationInWords } = await load("@root/lib/duration.ts");
    expect(durationInWords(90)).toBe("1 hour 30 minutes");
    expect(durationInWords(900)).toBe("15 hours");
    expect(durationInWords(60)).toBe("1 hour");
    expect(durationInWords(45)).toBe("45 minutes");
  });
});

// ---- the eight colors -------------------------------------------------------

describe("Requirement colors", () => {
  it("Confirm there are eight colors, handed out Blue, Green, Purple, Orange, Pink, Yellow, Red, Gray", async () => {
    const { REQUIREMENT_COLORS } = await load(
      "@root/lib/requirement-colors.ts",
    );
    expect(REQUIREMENT_COLORS).toEqual([
      "blue",
      "green",
      "purple",
      "orange",
      "pink",
      "yellow",
      "red",
      "gray",
    ]);
  });

  it("Confirm a new one starts on the first color nothing else uses, and repeats once all eight are used", async () => {
    const { REQUIREMENT_COLORS, nextRequirementColor } = await load(
      "@root/lib/requirement-colors.ts",
    );
    expect(nextRequirementColor([])).toBe("blue");
    expect(nextRequirementColor(["blue"])).toBe("green");
    expect(nextRequirementColor(["blue", "purple"])).toBe("green");
    expect(nextRequirementColor(["green", "purple"])).toBe("blue");
    expect(REQUIREMENT_COLORS).toContain(
      nextRequirementColor([...REQUIREMENT_COLORS]),
    );
  });
});

// ---- the world --------------------------------------------------------------

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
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
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  /** A member whose only grants this term are these permissions. */
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const switchState = (state: string) =>
    insert(s.featureSwitches, { name: "requirements", state });

  const actions = await load("@root/server/actions/requirements.ts");
  const { listRequirements } = await load("@root/server/requirements.ts");

  const setter = await grantedOnly("set-requirements");
  const actor = { memberId: setter.id };
  const create = (over: Record<string, unknown> = {}) =>
    actions.createRequirement(db, actor, {
      name: "Service",
      kind: "hours",
      ...over,
    });

  return {
    ...t,
    s,
    fall,
    term,
    actions,
    listRequirements,
    admin,
    grantedOnly,
    switchState,
    setter,
    actor,
    create,
    all: async (termId?: string) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await listRequirements(db, termId)) as any[],
  };
}

// ---- creating ---------------------------------------------------------------

describe("Creating a requirement", () => {
  it("Confirm a member with 'set requirements' saves a requirement with named parts, a kind and a cap, for the current term", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({
      name: "Service",
      kind: "hours",
      parts: ["Chapter", "Campus", "Community"],
      cap: "5h",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.all()).toEqual([
      expect.objectContaining({
        id: r.data.id,
        name: "Service",
        kind: "hours",
        parts: ["Chapter", "Campus", "Community"],
        cap: 300,
        blockHandCredit: false,
        termId: w.term.id,
      }),
    ]);
    // Saved for the current term only.
    expect(await w.all(w.fall.id)).toEqual([]);
  });

  it("Confirm all four kinds save: hours, a count, a percentage of events and counter only", async () => {
    const w = await world();
    await w.switchState("everyone");
    for (const kind of ["hours", "count", "percentage", "counter"]) {
      const r = await w.create({ name: `K ${kind}`, kind });
      expect(r.ok, `${kind}: ${JSON.stringify(r)}`).toBe(true);
    }
    expect((await w.all()).map((x) => x.kind).sort()).toEqual([
      "count",
      "counter",
      "hours",
      "percentage",
    ]);
    const bad = await w.create({ name: "Nope", kind: "target" });
    expect(bad.error).toBe("invalid-input");
  });

  it("Confirm a requirement with no target is a plain counter with no cap", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({ name: "Rush events", kind: "counter" });
    expect(r.ok).toBe(true);
    expect(await w.all()).toEqual([
      expect.objectContaining({ kind: "counter", cap: null }),
    ]);
  });

  it("Confirm an empty name is refused with the screen's message", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({ name: "  " });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.name).toEqual(["Give the requirement a name."]);
    expect(await w.all()).toEqual([]);
  });

  it("Confirm a count cap that isn't a whole number is refused and nothing is saved", async () => {
    const w = await world();
    await w.switchState("everyone");
    for (const cap of ["2.5", "six", "-1"]) {
      const r = await w.create({ name: "Interviews", kind: "count", cap });
      expect(r.error, cap).toBe("invalid-input");
      expect(r.fieldErrors.cap, cap).toEqual([COUNT_ERROR]);
    }
    expect(await w.all()).toEqual([]);
    const ok = await w.create({ name: "Interviews", kind: "count", cap: "6" });
    expect(ok.ok).toBe(true);
    expect((await w.all())[0].cap).toBe(6);
  });

  it("Confirm an hours cap typed as 1:30, 1h 30m, 1.5h, 90m or 1.5 is saved as 90 minutes, and 1:75 is refused", async () => {
    const w = await world();
    await w.switchState("everyone");
    for (const cap of ["1:30", "1h 30m", "1.5h", "90m", "1.5"]) {
      const r = await w.create({ name: `Cap ${cap}`, kind: "hours", cap });
      expect(r.ok, cap).toBe(true);
    }
    expect((await w.all()).map((x) => x.cap)).toEqual([90, 90, 90, 90, 90]);
    const bad = await w.create({ name: "Bad", kind: "hours", cap: "1:75" });
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.cap).toEqual([HOURS_ERROR]);
    expect(await w.all()).toHaveLength(5);
  });

  it("Confirm 'Block credit added by hand' is saved", async () => {
    const w = await world();
    await w.switchState("everyone");
    await w.create({
      name: "Chapter meetings",
      kind: "percentage",
      blockHandCredit: true,
    });
    expect((await w.all())[0].blockHandCredit).toBe(true);
  });
});

describe("Requirement colors, saved", () => {
  it("Confirm a new requirement starts on the first color nothing else uses, and a picked color is saved", async () => {
    const w = await world();
    await w.switchState("everyone");
    await w.create({ name: "One" });
    await w.create({ name: "Two", color: "purple" });
    await w.create({ name: "Three" });
    const byName = Object.fromEntries(
      (await w.all()).map((x) => [x.name, x.color]),
    );
    expect(byName).toEqual({ One: "blue", Two: "purple", Three: "green" });
  });

  it("Confirm a color outside the eight is refused, and a color can be changed", async () => {
    const w = await world();
    await w.switchState("everyone");
    const bad = await w.create({ name: "Teal one", color: "teal" });
    expect(bad.error).toBe("invalid-input");
    const r = await w.create({ name: "Service", color: "blue" });
    const u = await w.actions.updateRequirement(w.db, w.actor, {
      id: r.data.id,
      name: "Service",
      kind: "hours",
      color: "pink",
    });
    expect(u.ok, JSON.stringify(u)).toBe(true);
    expect((await w.all())[0].color).toBe("pink");
  });
});

// ---- changing and deleting --------------------------------------------------

describe("Editing and deleting", () => {
  it("Confirm an edit saves the new name, parts and cap", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({ name: "Service", parts: ["Campus"], cap: "5h" });
    const u = await w.actions.updateRequirement(w.db, w.actor, {
      id: r.data.id,
      name: "Community service",
      kind: "hours",
      parts: ["Campus", "Community"],
      cap: "2h 30m",
    });
    expect(u.ok, JSON.stringify(u)).toBe(true);
    expect(await w.all()).toEqual([
      expect.objectContaining({
        name: "Community service",
        parts: ["Campus", "Community"],
        cap: 150,
      }),
    ]);
  });

  it("Confirm blocking credit added by hand keeps the cap, even though the form sends none while the box is ticked", async () => {
    const w = await world();
    const made = await w.create({ name: "Service", kind: "hours", cap: "5h" });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const save = async (blockHandCredit: boolean, cap: string | null) => {
      const r = await w.actions.updateRequirement(w.db, w.actor, {
        id: made.data.id,
        name: "Service",
        kind: "hours",
        blockHandCredit,
        cap,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return (await w.all())[0];
    };
    expect(await save(true, null)).toEqual(
      expect.objectContaining({ blockHandCredit: true, cap: 300 }),
    );
    expect(await save(false, "5h")).toEqual(
      expect.objectContaining({ blockHandCredit: false, cap: 300 }),
    );
  });

  it("Confirm a requirement nobody has credit for says so before it is deleted, then deleting removes it", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({ name: "Service" });
    const summary = await w.actions.describeRequirementDelete(w.db, w.actor, {
      id: r.data.id,
    });
    expect(summary).toEqual({
      ok: true,
      data: {
        credits: 0,
        members: 0,
        events: 0,
        upcomingMainEvents: 0,
        calendar: { name: "Service", whoLosesIt: "everyone" },
      },
    });
    const d = await w.actions.deleteRequirement(w.db, w.actor, {
      id: r.data.id,
    });
    expect(d.ok).toBe(true);
    expect(await w.all()).toEqual([]);
    expect(
      (await w.actions.deleteRequirement(w.db, w.actor, { id: r.data.id }))
        .error,
    ).toBe("not-found");
  });

  it("Confirm a past term's requirements can't be changed or deleted", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.create({ name: "Service" });
    // The chapter moves on: Fall 2026 is current again and Spring 2027 is past.
    await w.db.update(w.s.terms).set({ isCurrent: false });
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: true })
      .where((await load("drizzle-orm")).eq(w.s.terms.id, w.fall.id));
    expect(await w.all()).toEqual([]);
    expect(await w.all(w.term.id)).toHaveLength(1);
    const u = await w.actions.updateRequirement(w.db, w.actor, {
      id: r.data.id,
      name: "Renamed",
      kind: "hours",
    });
    expect(u.ok).toBe(false);
    expect(
      (await w.actions.deleteRequirement(w.db, w.actor, { id: r.data.id })).ok,
    ).toBe(false);
    expect((await w.all(w.term.id))[0].name).toBe("Service");
  });
});

// ---- who may, and the switch ------------------------------------------------

describe("Who may set requirements, and the requirements switch", () => {
  it("Confirm a member without 'set requirements' is refused every action, even with other requirement permissions, and nothing changes", async () => {
    const w = await world();
    await w.switchState("everyone");
    const made = await w.create({ name: "Service" });
    const other = await w.grantedOnly("add-credit-by-hand", "create-tasks");
    const who = { memberId: other.id };
    const a = w.actions;
    const results = [
      await a.createRequirement(w.db, who, { name: "Mine", kind: "hours" }),
      await a.updateRequirement(w.db, who, {
        id: made.data.id,
        name: "Mine",
        kind: "hours",
      }),
      await a.deleteRequirement(w.db, who, { id: made.data.id }),
      await a.describeRequirementDelete(w.db, who, { id: made.data.id }),
    ];
    for (const r of results)
      expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(await w.all()).toEqual([
      expect.objectContaining({ name: "Service" }),
    ]);
  });

  it("Confirm nobody signed in can set requirements", async () => {
    const w = await world();
    await w.switchState("everyone");
    const r = await w.actions.createRequirement(w.db, null, {
      name: "X",
      kind: "hours",
    });
    expect(r.error).toBe("not-signed-in");
  });

  it("Confirm an admin can set requirements", async () => {
    const w = await world();
    await w.switchState("everyone");
    const me = await w.admin();
    const r = await w.actions.createRequirement(
      w.db,
      { memberId: me.id },
      { name: "X", kind: "hours" },
    );
    expect(r.ok).toBe(true);
  });

  it("Confirm the executive board has 'set requirements' by default", async () => {
    const { defaultPermissions } = await load(
      "@root/server/permissions/list.ts",
    );
    expect(defaultPermissions("executive-board")).toContain("set-requirements");
  });

  it("Confirm the requirements switch is on the list, covering /requirements", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const f = FEATURES.find((x: { name: string }) => x.name === "requirements");
    expect(f, "a 'requirements' entry in FEATURES").toBeTruthy();
    expect(f.paths).toContain("/requirements");
  });

  it("Confirm every action answers not found while the requirements switch is off, even for an admin, and nothing is saved", async () => {
    const w = await world();
    await w.switchState("everyone");
    const made = await w.create({ name: "Service" });
    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const me = await w.admin();
    const who = { memberId: me.id };
    const a = w.actions;
    for (const r of [
      await a.createRequirement(w.db, who, { name: "Mine", kind: "hours" }),
      await a.updateRequirement(w.db, who, {
        id: made.data.id,
        name: "Mine",
        kind: "hours",
      }),
      await a.deleteRequirement(w.db, who, { id: made.data.id }),
      await a.describeRequirementDelete(w.db, who, { id: made.data.id }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    expect(await w.all()).toEqual([
      expect.objectContaining({ name: "Service" }),
    ]);
  });
});
