// Acceptance tests for the home page's blocks, server side: the "home-page"
// switch, the "home-blocks" preference (a member's order and hidden blocks),
// and which blocks a member has and in what order. The screens (Customize
// home, the columns, the event blocks) are in home-blocks.spec.ts, and Home
// with the switches off is in home-blocks.switches-off.spec.ts. Vitest +
// PGlite. The e2e servers force every switch on, so everything that depends
// on one member having a switch off is here.
// What a block does when its data can't be loaded, and how many shared files
// Home asks the database for, are here too: the browser tests have no way to
// make one block fail.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// Public surface the tests expect:
//   server/features/list.ts      FEATURES has a "home-page" entry with a label
//                                and what it covers, and no paths: Customize
//                                home is a dialog over "/", not a page.
//   server/preferences.ts        the registry gains "home-blocks", whose value
//                                is { order: string[]; hidden: string[] } (block
//                                ids). Its default is every block in the
//                                starting order with none hidden. Its schema
//                                refuses an id that isn't a block, an id twice
//                                in order or in hidden, a hidden id that isn't
//                                in order, an empty order, and a value that
//                                hides every block in order.
//   server/actions/preferences.ts  savePreference for "home-blocks" answers
//                                { ok: false, error: "not-found" } while the
//                                home-page switch is off for the member. Other
//                                preference names are not affected.
//   server/home-blocks.ts        HOME_BLOCKS: the blocks in their starting
//                                order (an array, or an object keyed by id),
//                                each with an id and a name:
//                                  my-progress         "My progress"
//                                  announcements       "Announcements"
//                                  my-tasks            "My tasks"
//                                  what-i-owe          "What I owe"
//                                  upcoming-events     "My upcoming events"
//                                  events-to-sign-up   "Events you can sign up for"
//                                  shared-files        "Recently shared files"
//                                homeBlocks(db, access) -> { id, name, shown }[]:
//                                the blocks this member has, in their saved
//                                order, shown: false for the ones they hid.
//                                - A block whose feature is off for the member
//                                  (my-progress: requirements, announcements:
//                                  announcements, my-tasks: tasks, what-i-owe:
//                                  dues, the two event blocks: events,
//                                  shared-files: shared-files) is left out
//                                  entirely, and so is one whose page the
//                                  chapter hides from its menu (/tasks,
//                                  /announcements, /owe, /events, /files).
//                                - A block missing from the saved order (added
//                                  to HQ later) comes after the saved ones,
//                                  shown, in the starting order.
//                                - An id in the saved value that is no longer
//                                  a block is ignored.
//                                - With home-page off for the member, saved
//                                  choices are ignored: the starting order,
//                                  all shown.
//   server/errors.ts             a block that can't load reports the error it
//                                caught through
//                                createErrorClient(process.env).captureException(error, ...).
//   server/shared-files/list.ts  listSharedFiles(db, query, limit?): at most
//                                limit files, asked of the database; with no
//                                limit, every file.
//
// "Today" is pinned to 2027-02-10 (20:00 UTC); the current term is Spring 2027.
import { createElement, type FunctionComponent } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const NAME = "home-blocks";
const SWITCH = "home-page";
const PINNED = new Date("2027-02-10T20:00:00Z");

const BLOCKS = [
  { id: "my-progress", name: "My progress" },
  { id: "announcements", name: "Announcements" },
  { id: "my-tasks", name: "My tasks" },
  { id: "what-i-owe", name: "What I owe" },
  { id: "upcoming-events", name: "My upcoming events" },
  { id: "events-to-sign-up", name: "Events you can sign up for" },
  { id: "shared-files", name: "Recently shared files" },
] as const;
const STARTING = BLOCKS.map((b) => b.id);

const ENV_KEYS = ["VERCEL_ENV", "APP_SWITCHES"] as const;
const savedEnv: Record<string, string | undefined> = {};

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

const open: Opened[] = [];
afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

type Row = { memberId: string; name: string; value: unknown };
type Block = { id: string; name: string; shown: boolean };

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const check = await load("@root/server/features/check.ts");
  const { eq, and } = await load("drizzle-orm");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  await db.insert(s.terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  const member = async () => {
    n += 1;
    return (
      await db
        .insert(s.members)
        .values({
          firstName: "Test",
          lastName: `Person${n}`,
          email: `person${n}@example.test`,
        })
        .returning()
    )[0] as { id: string };
  };
  const as = (m: { id: string }) => ({ memberId: m.id });

  const rows = async (memberId?: string) =>
    (await db
      .select()
      .from(s.memberPreferences)
      .where(
        memberId ? eq(s.memberPreferences.memberId, memberId) : undefined,
      )) as Row[];
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];

  const { savePreference } = await load("@root/server/actions/preferences.ts");
  const save = (
    actor: { memberId: string } | null,
    value: unknown,
    name: string = NAME,
  ) => savePreference(db, actor, { name, value });

  /** What an older HQ (or a later one) left in the database, bypassing the action. */
  const store = async (m: { id: string }, value: unknown) =>
    db
      .insert(s.memberPreferences)
      .values({ memberId: m.id, name: NAME, value })
      .onConflictDoUpdate({
        target: [s.memberPreferences.memberId, s.memberPreferences.name],
        set: { value },
      });

  /** A switch's state, and for "some" the members it is on for. */
  const setSwitch = async (
    name: string,
    state: "off" | "some" | "everyone",
    onFor: { id: string }[] = [],
  ) => {
    await db
      .insert(s.featureSwitches)
      .values({ name, state })
      .onConflictDoUpdate({ target: s.featureSwitches.name, set: { state } });
    await db
      .delete(s.featureSwitchAudience)
      .where(eq(s.featureSwitchAudience.switchName, name));
    for (const m of onFor) {
      await db
        .insert(s.featureSwitchAudience)
        .values({ switchName: name, memberId: m.id });
    }
    check.clearSwitchCache();
  };

  /** Hides pages from the chapter's menu, as Chapter settings › Menu keeps them. */
  const hideMenuPages = async (...hrefs: string[]) => {
    const value = JSON.stringify({ order: [], hidden: hrefs, links: [] });
    await db
      .insert(s.chapterSettings)
      .values({ name: "menu", value })
      .onConflictDoUpdate({ target: s.chapterSettings.name, set: { value } });
  };

  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const blocks = async (m: { id: string }): Promise<Block[]> => {
    const { homeBlocks } = await load("@root/server/home-blocks.ts");
    return (await homeBlocks(db, await loadAccess(db, m.id))).map(
      ({ id, name, shown }: Block) => ({ id, name, shown }),
    );
  };
  const ids = async (m: { id: string }) =>
    (await blocks(m)).map((b: Block) => b.id);
  const read = async (m: { id: string }) =>
    (await load("@root/server/preferences.ts")).getPreference(db, as(m), NAME);

  return {
    ...t,
    s,
    eq,
    and,
    clock,
    member,
    as,
    rows,
    auditRows,
    save,
    store,
    setSwitch,
    hideMenuPages,
    blocks,
    ids,
    read,
  };
}

/** A value for the preference: these ids in this order, these hidden. */
const value = (order: readonly string[], hidden: readonly string[] = []) => ({
  order: [...order],
  hidden: [...hidden],
});

const reversed = [...STARTING].reverse();

describe("The home-page switch", () => {
  it("Confirm home-page is in the list of feature switches with a label, what it covers and no pages of its own", async () => {
    const list = await load("@root/server/features/list.ts");
    const entry = list.FEATURES.find(
      (f: { name: string }) => f.name === SWITCH,
    );
    expect(entry, "a home-page entry in FEATURES").toBeTruthy();
    expect(entry.label.trim().length).toBeGreaterThan(0);
    expect(entry.covers.trim().length).toBeGreaterThan(0);
    // Customize home is a dialog over "/", so the proxy has nothing to answer
    // not found for.
    expect(entry.paths).toEqual([]);
    expect(list.isFeature(SWITCH)).toBe(true);
    expect(list.featureForPath("/")).toBeNull();
  });
});

describe("The blocks HQ has", () => {
  it("Confirm the blocks are My progress, Announcements, My tasks, What I owe, My upcoming events, Events you can sign up for and Recently shared files, in that starting order", async () => {
    const { HOME_BLOCKS } = await load("@root/server/home-blocks.ts");
    const registry: { id?: string; name: string }[] = Array.isArray(HOME_BLOCKS)
      ? HOME_BLOCKS
      : Object.entries(
          HOME_BLOCKS as Record<string, { id?: string; name: string }>,
        ).map(([id, block]) => ({ id, ...block }));
    expect(registry.map((b) => ({ id: b.id, name: b.name }))).toEqual(
      BLOCKS.map((b) => ({ id: b.id, name: b.name })),
    );
  });
});

describe("The home-blocks preference", () => {
  it("Confirm a member who hasn't chosen has every block in the starting order and none hidden", async () => {
    const { preferences } = await load("@root/server/preferences.ts");
    const entry = preferences[NAME];
    expect(entry, "a home-blocks entry in the registry").toBeTruthy();
    expect(entry.default).toEqual(value(STARTING));
    expect(entry.schema.safeParse(entry.default).success).toBe(true);

    const w = await world();
    const me = await w.member();
    expect(await w.read(me)).toEqual(value(STARTING));
  });

  it("Confirm the schema accepts the blocks in any order with some hidden, and keeps what it was given", async () => {
    const { preferences } = await load("@root/server/preferences.ts");
    const { schema } = preferences[NAME];

    for (const good of [
      value(STARTING),
      value(reversed),
      value(reversed, ["what-i-owe", "announcements"]),
      value(STARTING, STARTING.slice(1)),
    ]) {
      const parsed = schema.safeParse(good);
      expect(parsed.success, JSON.stringify(good)).toBe(true);
      expect(parsed.data).toEqual(good);
    }
  });

  it("Confirm the schema refuses an id that isn't a block, an id twice, a hidden id that isn't in the order, an empty order, a value that hides every block, and anything that isn't an order and a hidden list", async () => {
    const { preferences } = await load("@root/server/preferences.ts");
    const { schema } = preferences[NAME];

    const refused: [string, unknown][] = [
      ["an id that isn't a block", value(["my-progress", "my-blog"])],
      ["an id with the wrong case", value(["My progress", "announcements"])],
      ["an unknown id in hidden", value(STARTING, ["my-blog"])],
      ["an id twice in order", value(["my-progress", "my-progress"])],
      ["an id twice among the rest", value([...STARTING, "announcements"])],
      ["an id twice in hidden", value(STARTING, ["what-i-owe", "what-i-owe"])],
      [
        "a hidden id that isn't in order",
        value(["my-progress", "announcements"], ["what-i-owe"]),
      ],
      ["an empty order", value([])],
      ["every block hidden", value(STARTING, STARTING)],
      [
        "every block in a shorter order hidden",
        value(["announcements", "what-i-owe"], ["what-i-owe", "announcements"]),
      ],
      ["no order", { hidden: [] }],
      ["order that isn't a list", { order: "my-progress", hidden: [] }],
      ["ids that aren't text", value([1, 2] as unknown as string[])],
      ["a list", [...STARTING]],
      ["text", "my-progress"],
      ["null", null],
      ["nothing", undefined],
    ];
    for (const [label, bad] of refused) {
      expect(schema.safeParse(bad).success, label).toBe(false);
    }
  });
});

describe("Saving the order and hidden blocks", () => {
  it("Confirm any signed-in member saves their own order and hidden blocks in one row, one audit entry, and the newest save is the one they read back", async () => {
    const w = await world();
    const me = await w.member();
    const first = value(reversed, ["what-i-owe"]);

    const saved = await w.save(w.as(me), first);
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await w.rows()).toMatchObject([
      { memberId: me.id, name: NAME, value: first },
    ]);
    expect(await w.read(me)).toEqual(first);
    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorMemberId: me.id,
      action: "preferences.save",
      recordType: "member-preference",
      recordId: me.id,
      recordName: NAME,
    });
    // The entry says what changed in words and never holds the blocks chosen.
    expect(JSON.stringify(audit[0])).not.toMatch(
      new RegExp(STARTING.join("|")),
    );

    const second = value(STARTING, ["announcements", "upcoming-events"]);
    expect((await w.save(w.as(me), second)).ok).toBe(true);
    expect(await w.rows()).toHaveLength(1);
    expect(await w.read(me)).toEqual(second);
    expect(await w.auditRows()).toHaveLength(2);
  });

  it("Confirm a value that isn't a valid order is refused under value and changes nothing, including one that hides every block", async () => {
    const w = await world();
    const me = await w.member();
    const kept = value(reversed, ["what-i-owe"]);
    expect((await w.save(w.as(me), kept)).ok).toBe(true);
    const auditBefore = await w.auditRows();

    for (const bad of [
      value([]),
      value(["my-blog", "my-progress"]),
      value(["my-progress", "my-progress"]),
      value(["my-progress"], ["announcements"]),
      value(STARTING, STARTING),
      value(["announcements"], ["announcements"]),
      "my-progress",
      null,
    ]) {
      const result = await w.save(w.as(me), bad);
      const label = JSON.stringify(bad);
      expect(result, label).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(result.fieldErrors?.value?.length ?? 0, label).toBeGreaterThan(0);
    }

    expect(await w.read(me)).toEqual(kept);
    expect(await w.rows()).toMatchObject([{ value: kept }]);
    expect(await w.auditRows()).toEqual(auditBefore);
  });

  it("Confirm saving is refused with not found while the home-page switch is off for the member, nothing is saved, and the member's other preferences still save", async () => {
    const w = await world();
    const me = await w.member();
    await w.setSwitch(SWITCH, "off");

    expect(await w.save(w.as(me), value(reversed))).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.rows()).toEqual([]);
    expect(await w.auditRows()).toEqual([]);

    const other = await w.save(w.as(me), "icons", "shared-files-view");
    expect(other.ok, JSON.stringify(other)).toBe(true);
  });

  it("Confirm a switch that is on for some members refuses the ones it isn't on for, and only them", async () => {
    const w = await world();
    const chosen = await w.member();
    const left = await w.member();
    await w.setSwitch(SWITCH, "some", [chosen]);

    expect((await w.save(w.as(chosen), value(reversed))).ok).toBe(true);
    expect(await w.save(w.as(left), value(reversed))).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.rows(left.id)).toEqual([]);
    expect(await w.read(chosen)).toEqual(value(reversed));
  });
});

describe("The blocks a member has", () => {
  it("Confirm a member who hasn't customized has every block, shown, in the starting order, with each block's name", async () => {
    const w = await world();
    const me = await w.member();

    expect(await w.blocks(me)).toEqual(
      BLOCKS.map((b) => ({ id: b.id, name: b.name, shown: true })),
    );
  });

  it("Confirm the saved order is kept, and a hidden block stays in its place marked not shown", async () => {
    const w = await world();
    const me = await w.member();
    await w.save(
      w.as(me),
      value(
        [
          "events-to-sign-up",
          "announcements",
          "my-progress",
          "shared-files",
          "upcoming-events",
          "what-i-owe",
          "my-tasks",
        ],
        ["my-progress", "what-i-owe", "shared-files"],
      ),
    );

    expect(await w.blocks(me)).toEqual([
      {
        id: "events-to-sign-up",
        name: "Events you can sign up for",
        shown: true,
      },
      { id: "announcements", name: "Announcements", shown: true },
      { id: "my-progress", name: "My progress", shown: false },
      { id: "shared-files", name: "Recently shared files", shown: false },
      { id: "upcoming-events", name: "My upcoming events", shown: true },
      { id: "what-i-owe", name: "What I owe", shown: false },
      { id: "my-tasks", name: "My tasks", shown: true },
    ]);
  });

  it("Confirm one member's choices never change another member's blocks", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    await w.save(w.as(a), value(reversed, ["announcements"]));

    expect(await w.ids(b)).toEqual(STARTING);
    expect((await w.blocks(b)).every((x) => x.shown)).toBe(true);
    expect(await w.ids(a)).toEqual(reversed);
  });

  it("Confirm a block added to HQ after the member chose comes after the ones they ordered, shown, in the starting order", async () => {
    const w = await world();
    const me = await w.member();
    // Saved before the other blocks existed.
    await w.store(
      me,
      value(["events-to-sign-up", "announcements"], ["announcements"]),
    );

    expect(await w.blocks(me)).toEqual([
      {
        id: "events-to-sign-up",
        name: "Events you can sign up for",
        shown: true,
      },
      { id: "announcements", name: "Announcements", shown: false },
      { id: "my-progress", name: "My progress", shown: true },
      { id: "my-tasks", name: "My tasks", shown: true },
      { id: "what-i-owe", name: "What I owe", shown: true },
      { id: "upcoming-events", name: "My upcoming events", shown: true },
      { id: "shared-files", name: "Recently shared files", shown: true },
    ]);
  });

  it("Confirm an id in the saved value that is no longer a block is ignored, and the member's order for the others is kept", async () => {
    const w = await world();
    const me = await w.member();
    // Saved while a block that HQ has since removed still existed.
    await w.store(
      me,
      value(
        ["retired-block", "what-i-owe", "my-progress"],
        ["retired-block", "what-i-owe"],
      ),
    );

    expect(await w.blocks(me)).toEqual([
      { id: "what-i-owe", name: "What I owe", shown: false },
      { id: "my-progress", name: "My progress", shown: true },
      { id: "announcements", name: "Announcements", shown: true },
      { id: "my-tasks", name: "My tasks", shown: true },
      { id: "upcoming-events", name: "My upcoming events", shown: true },
      {
        id: "events-to-sign-up",
        name: "Events you can sign up for",
        shown: true,
      },
      { id: "shared-files", name: "Recently shared files", shown: true },
    ]);
  });

  it("Confirm a stored value that isn't an order at all gives the starting order", async () => {
    const w = await world();
    const me = await w.member();
    for (const junk of ["reversed", 42, ["announcements"], { order: 1 }]) {
      await w.store(me, junk);
      expect(await w.ids(me), JSON.stringify(junk)).toEqual(STARTING);
    }
  });
});

describe("A block whose feature or page is off", () => {
  // The feature each block belongs to, and the menu page that goes with it.
  // Requirements (/tasks) holds two features' blocks, so hiding it takes both.
  const parts: {
    feature: string;
    page: string;
    blocks: string[];
  }[] = [
    { feature: "requirements", page: "/tasks", blocks: ["my-progress"] },
    {
      feature: "announcements",
      page: "/announcements",
      blocks: ["announcements"],
    },
    { feature: "tasks", page: "/tasks", blocks: ["my-tasks"] },
    { feature: "dues", page: "/owe", blocks: ["what-i-owe"] },
    { feature: "shared-files", page: "/files", blocks: ["shared-files"] },
    {
      feature: "events",
      page: "/events",
      blocks: ["upcoming-events", "events-to-sign-up"],
    },
  ];

  it("Confirm a block whose feature is off for the member is left out entirely and the others keep their saved order, while a member it is on for still has it", async () => {
    const w = await world();
    for (const part of parts) {
      const me = await w.member();
      const chosen = await w.member();
      await w.save(w.as(me), value(reversed, ["announcements"]));
      await w.save(w.as(chosen), value(reversed, ["announcements"]));
      await w.setSwitch(part.feature, "some", [chosen]);

      const label = `${part.feature} off for me`;
      expect(await w.ids(me), label).toEqual(
        reversed.filter((id) => !part.blocks.includes(id)),
      );
      expect(await w.ids(chosen), `${part.feature} on for them`).toEqual(
        reversed,
      );
      const announcements = (await w.blocks(me)).find(
        (b) => b.id === "announcements",
      );
      if (announcements) expect(announcements.shown, label).toBe(false);
      await w.setSwitch(part.feature, "everyone");
    }
  });

  it("Confirm every feature a block needs being off for everyone leaves the member no blocks", async () => {
    const w = await world();
    const me = await w.member();
    for (const part of parts) await w.setSwitch(part.feature, "off");

    expect(await w.blocks(me)).toEqual([]);
  });

  it("Confirm a page the chapter hides from its menu takes its block with it, and nothing else", async () => {
    const w = await world();
    const me = await w.member();
    for (const part of parts) {
      await w.hideMenuPages(part.page);
      const gone = parts
        .filter((p) => p.page === part.page)
        .flatMap((p) => p.blocks);
      expect(await w.ids(me), `${part.page} hidden`).toEqual(
        STARTING.filter((id) => !gone.includes(id)),
      );
    }
    await w.hideMenuPages();
    expect(await w.ids(me)).toEqual(STARTING);
  });
});

describe("Home with the home-page switch off", () => {
  it("Confirm a member the switch is off for gets the starting order with every block shown, whatever they saved while it was on, and has their choices back when it is on again", async () => {
    const w = await world();
    const me = await w.member();
    const chosen = value(reversed, ["announcements"]);
    expect((await w.save(w.as(me), chosen)).ok).toBe(true);
    expect(await w.ids(me)).toEqual(reversed);

    await w.setSwitch(SWITCH, "off");
    expect(await w.blocks(me)).toEqual(
      BLOCKS.map((b) => ({ id: b.id, name: b.name, shown: true })),
    );

    await w.setSwitch(SWITCH, "everyone");
    expect(await w.ids(me)).toEqual(reversed);
    expect(await w.read(me)).toEqual(chosen);
  });

  it("Confirm a switch that is on for some members gives the others the starting order while the chosen ones keep theirs", async () => {
    const w = await world();
    const chosen = await w.member();
    const left = await w.member();
    await w.save(w.as(chosen), value(reversed));
    await w.store(left, value(reversed));
    await w.setSwitch(SWITCH, "some", [chosen]);

    expect(await w.ids(chosen)).toEqual(reversed);
    expect(await w.ids(left)).toEqual(STARTING);
  });

  it("Confirm blocks whose own feature is off stay out while the home-page switch is off", async () => {
    const w = await world();
    const me = await w.member();
    await w.setSwitch(SWITCH, "off");
    await w.setSwitch("dues", "off");

    expect(await w.ids(me)).toEqual(
      STARTING.filter((id) => id !== "what-i-owe"),
    );
  });
});

// The modules the failing-block tests replace, put back after each test.
const REPLACED = [
  "react",
  "next/navigation",
  "@/server/errors",
  "@/server/db",
  "@/server/request",
  "@/server/features/check",
  "@/server/chapter-settings",
  "@/server/actions/progress",
  "@/server/actions/tasks",
  "@/server/announcements",
  "@/server/dues",
  "@/server/store",
  "@/server/home-events",
  "@/server/shared-files/list",
];

/** Replaces some of a module's exports for the modules loaded after this. */
function replace(specifier: string, exports: Record<string, unknown>) {
  vi.doMock(specifier, async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ...exports,
  }));
}

/**
 * React's per-request cache, which outside a server render calls through every
 * time. Within a test it behaves as it does within one request: one call per
 * set of arguments, and a failed load stays failed for everyone who shares it.
 */
function requestCache<A extends unknown[], R>(fn: (...args: A) => R) {
  const calls: { args: A; result: R }[] = [];
  return (...args: A): R => {
    const same = calls.find(
      (c) =>
        c.args.length === args.length &&
        c.args.every((a, i) => Object.is(a, args[i])),
    );
    if (same) return same.result;
    const result = fn(...args);
    calls.push({ args, result });
    return result;
  };
}

/**
 * A signed-in member whose Home blocks all load with nothing in them, except
 * for the reads named in `reads`, and a stand-in for error tracking.
 */
async function request(reads: Record<string, () => unknown> = {}) {
  vi.resetModules();
  const report = vi.fn();
  const read = (name: string, otherwise: unknown) =>
    vi.fn(async () => (reads[name] ? reads[name]() : otherwise));

  vi.doMock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    return { ...actual, default: actual, cache: requestCache };
  });
  replace("next/navigation", { useRouter: () => ({ refresh() {} }) });
  replace("@/server/errors", {
    createErrorClient: () => ({ captureException: report }),
  });
  replace("@/server/db", { getDb: () => ({}) });
  const me = { memberId: "00000000-0000-4000-8000-000000000001" };
  replace("@/server/request", {
    getRequestAccess: async () => me,
    getRequestActor: async () => me,
  });
  replace("@/server/features/check", { isOn: async () => true });
  replace("@/server/chapter-settings", {
    getChapterSettings: async () => ({ timeZone: "America/New_York" }),
  });
  replace("@/server/actions/progress", {
    viewMemberProgress: read("progress", { ok: false, error: "not-found" }),
  });
  replace("@/server/actions/tasks", {
    viewOwnTasks: read("tasks", { ok: false, error: "not-found" }),
  });
  replace("@/server/announcements", {
    listAnnouncements: read("announcements", []),
  });
  replace("@/server/dues", { getWhatIOwe: read("dues", null) });
  replace("@/server/store", {
    listUnpaidOrders: read("orders", []),
    getVenmoAccount: read("venmo", null),
  });
  const homeEvents = read("events", {
    signedUp: { rows: [], more: false },
    open: { rows: [], more: false },
  });
  replace("@/server/home-events", { homeEvents });
  const listSharedFiles = read("files", []);
  replace("@/server/shared-files/list", { listSharedFiles });

  /** A block as it arrives in the page: its words, and its markup. */
  const show = async (file: string, name: string) => {
    const loaded = await load(`@root/app/(app)/(shell)/${file}`);
    const errors: unknown[] = [];
    const stream = await renderToReadableStream(
      createElement(loaded[name] as FunctionComponent),
      { onError: (error: unknown) => void errors.push(error) },
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    // A block that throws takes more than its own box down.
    expect(errors, `${name} failed instead of showing its message`).toEqual([]);
    // Read in one pass: a comment joins the text on either side of it (React
    // puts them between pieces of one sentence), and a tag separates words.
    const words = (part: string) =>
      Array.from(part.matchAll(/<!--[\s\S]*?-->|<[^>]*>|[^<]+/g), ([token]) => {
        if (token.startsWith("<!--")) return "";
        return token.startsWith("<") ? " " : token;
      })
        .join("")
        .replace(/&#x27;|\u2019/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    return { html, words };
  };

  return { show, report, listSharedFiles, homeEvents };
}

type Shown = Awaited<ReturnType<Awaited<ReturnType<typeof request>>["show"]>>;

/** The block is its own box: its heading, a danger message and Try again. */
function expectFailed({ html, words }: Shown, title: string, message: string) {
  const heading = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? "";
  expect(words(heading)).toBe(title);
  const alert = html.slice(html.indexOf('role="alert"'));
  expect(html, "a danger message").toContain('role="alert"');
  expect(words(alert)).toContain(message);
  expect(alert).toMatch(/<button[^>]*>Try again<\/button>/);
}

const down = () => new Error("the database is down");

describe("A Home block whose data fails to load", () => {
  afterEach(() => {
    for (const specifier of REPLACED) vi.doUnmock(specifier);
    vi.resetModules();
  });

  it.each([
    {
      title: "My progress",
      file: "my-progress-box.tsx",
      name: "MyProgressBox",
      read: "progress",
      message: "Couldn't load your progress.",
    },
    {
      title: "Announcements",
      file: "announcements/home-box.tsx",
      name: "AnnouncementsBox",
      read: "announcements",
      message: "Couldn't load announcements.",
    },
    {
      title: "My tasks",
      file: "tasks/home-box.tsx",
      name: "MyTasksBox",
      read: "tasks",
      message: "Couldn't load your tasks.",
    },
    {
      title: "What I owe",
      file: "owe/home-box.tsx",
      name: "WhatIOweBox",
      read: "dues",
      message: "Couldn't load what you owe.",
    },
    {
      title: "Recently shared files",
      file: "files/home-box.tsx",
      name: "SharedFilesBox",
      read: "files",
      message: "Couldn't load shared files.",
    },
  ])(
    "Confirm when $title can't load, its box says so with Try again and the error is reported once to error tracking",
    async ({ title, file, name, read, message }) => {
      const error = down();
      const page = await request({
        [read]: () => {
          throw error;
        },
      });

      expectFailed(await page.show(file, name), title, message);
      expect(page.report).toHaveBeenCalledTimes(1);
      expect(page.report.mock.calls[0]![0]).toBe(error);
    },
  );

  it("Confirm when events can't load, both event blocks say so and the one failure is reported once to error tracking", async () => {
    const error = down();
    const page = await request({
      events: () => {
        throw error;
      },
    });

    for (const [name, title, message] of [
      [
        "UpcomingEventsBox",
        "My upcoming events",
        "Couldn't load your upcoming events.",
      ],
      [
        "EventsToSignUpBox",
        "Events you can sign up for",
        "Couldn't load events you can sign up for.",
      ],
    ] as const) {
      expectFailed(
        await page.show("home/event-blocks.tsx", name),
        title,
        message,
      );
    }
    expect(page.homeEvents, "one read shared by both").toHaveBeenCalledTimes(1);
    expect(page.report).toHaveBeenCalledTimes(1);
    expect(page.report.mock.calls[0]![0]).toBe(error);
  });
});

describe("The shared files Home reads", () => {
  afterEach(() => {
    for (const specifier of REPLACED) vi.doUnmock(specifier);
    vi.resetModules();
  });

  it("Confirm Recently shared files asks for only the three newest files it shows", async () => {
    const page = await request();

    await page.show("files/home-box.tsx", "SharedFilesBox");

    expect(page.listSharedFiles).toHaveBeenCalledTimes(1);
    expect(page.listSharedFiles).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sort: "added", dir: "desc" }),
      3,
    );
  });

  it("Confirm a limit on the shared files list is asked of the database and gives the newest, and no limit gives every file", async () => {
    vi.resetModules();
    const w = await world();
    const me = await w.member();
    for (const day of [3, 1, 5, 2, 4]) {
      await w.db.insert(w.s.sharedFiles).values({
        key: `key-${day}`,
        url: `https://example.org/${day}`,
        name: `File ${day}`,
        title: `File ${day}`,
        kind: "link",
        site: "example.org",
        addedByMemberId: me.id,
        addedAt: new Date(`2027-02-0${day}T12:00:00Z`),
        slug: `file-${day}`,
      });
    }
    const { listSharedFiles } = await load("@root/server/shared-files/list.ts");
    const { parseAddress } = await load("@root/server/shared-files/address.ts");
    const names = (files: { name: string }[]) => files.map((f) => f.name);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sent = vi.spyOn((w as any).client, "query");

    const some = await listSharedFiles(w.db, parseAddress({}), 3);

    expect(names(some)).toEqual(["File 5", "File 4", "File 3"]);
    const asked = sent.mock.calls.filter(([text]) =>
      /from "shared_files"/.test(String(text)),
    );
    expect(asked, "one read of the files").toHaveLength(1);
    expect(String(asked[0]![0])).toMatch(/ limit \$\d+/);
    expect(asked[0]![1]).toContain(3);

    expect(names(await listSharedFiles(w.db, parseAddress({})))).toEqual([
      "File 5",
      "File 4",
      "File 3",
      "File 2",
      "File 1",
    ]);
  });
});
