// Acceptance tests for the setup checklist, server side: when each step counts
// as done, who the two leader choices go to, and the permissions finishing
// gives. Vitest + PGlite. The screens are in setup-checklist.alone.spec.ts and
// setup-checklist.alone.switches-off.spec.ts (Playwright). Finishing gives real
// permissions, so what exactly it gives is tested here, where each test has its
// own database, and not in the browser.
//
// The interface these tests build to:
//
//   server/setup.ts
//     setupProgress(db) -> {
//       steps: { key, done, optional, locked, summary, unmarked?, note? }[],
//       finished: null | { at: Date, by: string | null },
//       startsLater: null | { name, startsOn },
//       gaps: { id, name, soon, nobody: Who[],
//         missing: { who: Who, all, admins, permissions: string[] }[] }[],
//     }
//     Step keys in order: "chapter", "terms", "account-types", "groups",
//     "leaders", "roles", "invitations"; the last two are optional. `summary`
//     is what was set up, read here only for done steps. `by` is the name of
//     the member who finished.
//     Done when: chapter, a chapter name is saved; terms, a term is marked
//     current (one that only includes today doesn't count: the step then has
//     `unmarked`, { id, name } of the term today is in, else the next to start,
//     else the last); account-types, one exists that isn't deleted; groups, one
//     position exists that isn't deleted; leaders (locked until groups is
//     done), a live group is the executive board and a live position is chosen
//     as Treasurer; roles, someone added or changed a role or grant (the audit
//     log); invitations, there is one.
//     While no term includes today and one is still to start, officers'
//     permissions haven't started: `startsLater` is the next to start,
//     whichever term is marked current. The terms step, still done, then has a
//     `note` saying when: it calls that term "this term" when it's the marked
//     one, and by its name when the marked one is over. Once a term includes
//     today, `startsLater` is null and there's no `note`.
//     Once setup is finished, both go by the grants. A term "has roles" when a
//     role is given for it to the executive board group, a position in it, or
//     the Treasurer position. `startsLater` is then the term with roles that
//     the day setup was finished falls in, or else the first one to start after
//     that day, and only while that term is still ahead of today: what was
//     given at once, or has since started, isn't waiting.
//     `gaps` is what each term's officers lack, by what their holders can do in
//     that term by any route; Who is "board" or "treasurer". `nobody`: no one
//     holds a position on the board, or Treasurer. `missing`: the permissions
//     finishing would give them that they don't have, as the Permissions page
//     writes them; `all` when they have no permission of any kind. Only terms with something to say,
//     soonest first: the term today is in (there `missing` only when `all`),
//     the next to start when no term includes today, or it starts within 30
//     days, or it's marked current, and any later term marked current. Before
//     setup is finished it's always [].
//     `soon`: the term is running, starts within 30 days or is marked current.
//     `admins`: some of those holding the positions are admins and some
//     aren't, so what's said of them isn't true of the admins.
//
//   server/actions/setup.ts, called as action(db, { memberId }, input), both
//   needing "change-permissions" and behind the "chapter-setup" switch (off:
//   "not-found"):
//     chooseLeaders { groupId, positionId }: marks the group the executive
//                   board and remembers the position as the Treasurer.
//                   It also takes `presidentPositionId`: an id saves the
//                   President, null clears it, left out changes nothing. The
//                   step is done with or without a President.
//     choosePositions { positionId (the Treasurer's), presidentPositionId:
//                   id or null }: the two positions only, for Settings.
//     finishSetup   {}: "invalid-input" until the five required steps are
//                   done. It gives the starting roles for the term officers
//                   will be in: the one that includes today, else the next to
//                   start, whichever term is marked current. With every term
//                   over it's "invalid-input" under fieldErrors[""]. Calling it
//                   again changes nothing.
//
// Two settings rows other tests and the seed rely on:
//   chapter_settings "treasurerPositionId": the chosen position's id.
//   chapter_settings "presidentPositionId": the same for the President; no row
//   while none is chosen.
//   chapter_settings "setupFinishedAt": when setup was finished, ISO 8601.
//   That row alone means finished (`by` null): the seeded chapter is an
//   established one and has it.
//
// Manual checks left out: none.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");

const KEYS = [
  "chapter",
  "terms",
  "account-types",
  "groups",
  "leaders",
  "roles",
  "invitations",
];

const EXEC_PERMISSIONS = [
  "approve-form-answers",
  "assign-roles",
  "change-a-members-status",
  "create-tasks",
  "delete-an-account",
  "download-csvs",
  "edit-all-calendars",
  "edit-the-family-tree",
  "manage-calendars",
  "manage-chapter-chats",
  "manage-families",
  "manage-shared-files",
  "publish-blog-posts",
  "set-requirements",
  "view-reports",
];

type Step = {
  key: string;
  done: boolean;
  optional: boolean;
  locked: boolean;
  summary: string | null;
  unmarked?: { id: string; name: string };
  note?: string;
};

type Who = "board" | "treasurer";
type Gap = {
  id: string;
  name: string;
  soon: boolean;
  nobody: Who[];
  missing: {
    who: Who;
    all: boolean;
    admins: boolean;
    permissions: string[];
  }[];
};

/** What finishing gives the board, as the Permissions page writes them. */
const BOARD_LABELS = [
  "Approve form answers",
  "Assign roles",
  "Change a member's status",
  "Create tasks",
  "Delete an account",
  "Download CSVs",
  "Edit all calendars",
  "Edit the family tree",
  "Manage calendars",
  "Manage chapter chats",
  "Manage families",
  "Manage shared files",
  "Post announcements",
  "Publish blog posts",
  "Set requirements",
  "View reports",
];
const TREASURER_PERMISSIONS = [
  "manage-dues-and-fees",
  "manage-the-ledger",
  "manage-the-store",
];
const TREASURER_LABELS = [
  "Manage dues and fees",
  "Manage the ledger",
  "Manage the store",
];
const BOARD_PERMISSIONS = [...EXEC_PERMISSIONS, "post-announcements"];

/** Gaps with their lists in a settled order, to compare whole. */
const settled = (gaps: Gap[]) =>
  gaps.map((g) => ({
    ...g,
    nobody: [...g.nobody].sort(),
    missing: g.missing
      .map((m) => ({ ...m, permissions: [...m.permissions].sort() }))
      .sort((a, b) => a.who.localeCompare(b.who)),
  }));
const labels = (who: Who) =>
  [...(who === "board" ? BOARD_LABELS : TREASURER_LABELS)].sort();
/** None of the starting permissions, and no other permission either. */
const lacksAll = (who: Who, admins = false) => ({
  who,
  all: true,
  admins,
  permissions: labels(who),
});
/** None of the starting permissions, while having some other one. */
const lacksStarting = (who: Who) => ({
  who,
  all: false,
  admins: false,
  permissions: labels(who),
});

/** A new chapter: an empty, migrated database, its switches on and one admin. */
async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  (await load("@root/server/clock.ts")).pinClock(NOW);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  for (const name of [
    "chapter-setup",
    "groups-and-positions",
    "roles-and-grants",
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  // Private messages' switch, which decides whether "Manage chapter chats" is
  // said anywhere.
  await insert(s.featureSwitches, { name: "messages", state: "everyone" });
  const messages = async (state: "off" | "some" | "everyone") => {
    const { eq } = await load("drizzle-orm");
    await db
      .update(s.featureSwitches)
      .set({ state })
      .where(eq(s.featureSwitches.name, "messages"));
    // The app keeps the switch list for a minute, so drop the cached list.
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const me = await member();
  await insert(s.admins, { memberId: me.id });
  const actor = { memberId: me.id };

  const setup = await load("@root/server/setup.ts");
  const actions = await load("@root/server/actions/setup.ts");
  const roleActions = await load("@root/server/actions/roles.ts");
  const read = await load("@root/server/roles.ts");
  const check = await load("@root/server/permissions/check.ts");

  const progress = () =>
    setup.setupProgress(db) as Promise<{
      steps: Step[];
      finished: null | { at: Date; by: string | null };
      startsLater: null | { name: string; startsOn: string };
      gaps: Gap[];
    }>;
  const step = async (key: string) =>
    (await progress()).steps.find((x) => x.key === key)!;
  const done = async () =>
    (await progress()).steps.filter((x) => x.done).map((x) => x.key);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };

  /** Whether a member has a permission today, read fresh as every request does. */
  const has = async (memberId: string, permission: string) =>
    check.can(await check.loadAccess(db, memberId), permission) as boolean;

  const group = (name: string, isExecutiveBoard = false) =>
    insert(s.groups, { name, isExecutiveBoard });
  const position = (groupId: string, name: string) =>
    insert(s.positions, { groupId, name });
  const hold = async (positionId: string, termId: string) => {
    const m = await member();
    await insert(s.positionHolders, { positionId, memberId: m.id, termId });
    return m;
  };

  /** Completes the five required steps and nothing else. */
  const ready = async () => {
    await insert(s.chapterSettings, {
      name: "name",
      value: "Alpha Phi Omega",
    });
    const term = await insert(s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      requirementsStartOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    await insert(s.accountTypes, { name: "Active", pluralName: "Actives" });
    const board = await group("Board");
    const president = await position(board.id, "President");
    const money = await position(board.id, "Money person");
    await ok(
      actions.chooseLeaders(db, actor, {
        groupId: board.id,
        positionId: money.id,
      }),
    );
    return { term, board, president, money };
  };

  /** Every role with its permissions, and every grant: what finishing may change. */
  const permissionsState = async () => ({
    roles: (
      (await read.listRoles(db)) as { name: string; permissions: string[] }[]
    )
      .map((r) => ({ ...r, permissions: [...r.permissions].sort() }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    grants: (
      (await db.select().from(s.grants)) as Record<string, string | null>[]
    ).sort((a, b) => a.id!.localeCompare(b.id!)),
  });
  const role = async (name: string) =>
    (
      (await read.listRoles(db)) as {
        id: string;
        name: string;
        permissions: string[];
        grantCount: number;
      }[]
    ).find((r) => r.name === name)!;
  /** Who a term's grants give each role to, as "role: kind holder". */
  const grantedTo = async (termId: string) =>
    (
      (await read.listGrants(db, termId)) as {
        roleName: string;
        holder: { kind: string; id: string };
      }[]
    )
      .map((g) => `${g.roleName}: ${g.holder.kind} ${g.holder.id}`)
      .sort();
  const auditCount = async () =>
    ((await db.select().from(s.auditLog)) as unknown[]).length;

  return {
    db,
    s,
    insert,
    member,
    me,
    actor,
    actions,
    roleActions,
    progress,
    step,
    done,
    ok,
    has,
    group,
    position,
    hold,
    ready,
    permissionsState,
    role,
    grantedTo,
    auditCount,
    messages,
  };
}

// ---------------------------------------------------------------------------

describe("what a term's officers lack once setup is finished", () => {
  /**
   * Spring 2027 is running with its officers and everything they start with.
   * Summer 2027 starts June 1, 30 days after the day the clock is pinned to,
   * with a holder for both positions and nothing given.
   */
  async function officers() {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const clock = await load("@root/server/clock.ts");
    const { term: spring, board, president, money } = await w.ready();
    const summer = await w.insert(w.s.terms, {
      name: "Summer 2027",
      startsOn: "2027-06-01",
      requirementsStartOn: "2027-06-01",
      endsOn: "2027-07-30",
      isCurrent: false,
    });
    const on = (day: string) => clock.pinClock(new Date(`${day}T20:00:00Z`));
    on("2027-05-02");

    let roles = 0;
    const give = async (
      termId: string,
      permissions: string[],
      to: Record<string, string>,
    ) => {
      const role = await w.insert(w.s.roles, { name: `Role ${++roles}` });
      for (const permission of permissions) {
        await w.insert(w.s.rolePermissions, { roleId: role.id, permission });
      }
      await w.insert(w.s.grants, { roleId: role.id, termId, ...to });
    };
    const staff = async (termId: string) => ({
      chair: await w.hold(president.id, termId),
      keeper: await w.hold(money.id, termId),
    });
    const boards = (termId: string, permissions = BOARD_PERMISSIONS) =>
      give(termId, permissions, { groupId: board.id });
    const treasurers = (termId: string, permissions = TREASURER_PERMISSIONS) =>
      give(termId, permissions, { positionId: money.id });

    await staff(spring.id);
    await boards(spring.id);
    await treasurers(spring.id);
    const next = await staff(summer.id);

    const finish = () =>
      w.insert(w.s.chapterSettings, {
        name: "setupFinishedAt",
        value: "2027-01-20T20:00:00.000Z",
      });
    const gaps = async () => settled((await w.progress()).gaps);
    const remove = (memberId: string) =>
      w.db
        .update(w.s.members)
        .set({ removedAt: new Date("2027-03-01T20:00:00Z") })
        .where(eq(w.s.members.id, memberId));
    const inSummer = (missing: Gap["missing"], nobody: Who[] = []): Gap => ({
      id: summer.id,
      name: "Summer 2027",
      soon: true,
      nobody,
      missing,
    });

    return {
      ...w,
      eq,
      on,
      spring,
      summer,
      board,
      president,
      money,
      next,
      give,
      staff,
      boards,
      treasurers,
      finish,
      gaps,
      remove,
      inSummer,
    };
  }

  it("Confirm nothing is said before setup is finished, and afterwards only the Treasurer is named when only the board's permissions are given for next term", async () => {
    const w = await officers();
    await w.boards(w.summer.id);
    expect(await w.gaps()).toEqual([]);

    await w.finish();
    expect(await w.gaps()).toEqual([w.inSummer([lacksStarting("treasurer")])]);
  });

  for (const route of [
    "their position",
    "their group",
    "their name",
    "their account type",
    "overrides on their position",
  ]) {
    it(`Confirm the Treasurer's permissions given by ${route} leave nothing to say`, async () => {
      const w = await officers();
      await w.finish();
      await w.boards(w.summer.id);
      expect(await w.gaps()).toEqual([
        w.inSummer([lacksStarting("treasurer")]),
      ]);

      const holder = w.next.keeper.id;
      if (route === "their position") {
        await w.treasurers(w.summer.id);
      } else if (route === "their group") {
        await w.give(w.summer.id, TREASURER_PERMISSIONS, {
          groupId: w.board.id,
        });
      } else if (route === "their name") {
        await w.give(w.summer.id, TREASURER_PERMISSIONS, { memberId: holder });
      } else if (route === "their account type") {
        const type = await w.insert(w.s.accountTypes, {
          name: "Keeper",
          pluralName: "Keepers",
        });
        await w.insert(w.s.memberAccountTypes, {
          memberId: holder,
          termId: w.summer.id,
          accountTypeId: type.id,
        });
        await w.give(w.summer.id, TREASURER_PERMISSIONS, {
          accountTypeId: type.id,
        });
      } else {
        for (const permission of TREASURER_PERMISSIONS) {
          await w.insert(w.s.positionOverrides, {
            positionId: w.money.id,
            permission,
            effect: "add",
          });
        }
      }
      expect(await w.gaps()).toEqual([]);
    });
  }

  it("Confirm Manage chapter chats is named as missing only while the messages switch is on for someone", async () => {
    const w = await officers();
    await w.finish();
    await w.boards(
      w.summer.id,
      BOARD_PERMISSIONS.filter((p) => p !== "manage-chapter-chats"),
    );
    await w.treasurers(w.summer.id);
    const { termsToReady } = await load("@root/server/setup.ts");
    const onHome = async () =>
      (
        (await termsToReady(w.db)) as { gap: { missing: Gap["missing"] } }[]
      ).flatMap((t) => t.gap.missing.flatMap((m) => m.permissions));

    for (const [state, named] of [
      ["off", []],
      ["some", ["Manage chapter chats"]],
      ["everyone", ["Manage chapter chats"]],
    ] as const) {
      await w.messages(state);
      expect(
        (await w.gaps()).flatMap((g) =>
          g.missing.flatMap((m) => m.permissions),
        ),
        state,
      ).toEqual(named);
      expect(await onHome(), state).toEqual(named);
    }
  });

  it("Confirm a board with no roles is told what it lacks without Manage chapter chats while messages are off", async () => {
    const w = await officers();
    await w.finish();
    // Nothing given to either: the Treasurer's position is on the board, so
    // the Treasurer's role would count as something the board has.
    expect(await w.gaps()).toEqual([
      w.inSummer([lacksAll("board"), lacksAll("treasurer")]),
    ]);

    await w.messages("off");
    expect(await w.gaps()).toEqual([
      w.inSummer([
        {
          ...lacksAll("board"),
          permissions: labels("board").filter(
            (l) => l !== "Manage chapter chats",
          ),
        },
        lacksAll("treasurer"),
      ]),
    ]);
  });

  it("Confirm officers holding only Manage chapter chats count as having no permission while messages are off, whether or not anyone holds the positions", async () => {
    const w = await officers();
    await w.finish();
    // The Treasurer's position is on the board, so this reaches both.
    await w.boards(w.summer.id, ["manage-chapter-chats"]);
    const without = labels("board").filter((l) => l !== "Manage chapter chats");

    for (const nobody of [[], ["board", "treasurer"]] as Who[][]) {
      if (nobody.length) {
        await w.remove(w.next.chair.id);
        await w.remove(w.next.keeper.id);
      }
      await w.messages("everyone");
      expect(await w.gaps()).toEqual([
        w.inSummer(
          [
            { ...lacksStarting("board"), permissions: without },
            lacksStarting("treasurer"),
          ],
          nobody,
        ),
      ]);

      await w.messages("off");
      expect(await w.gaps()).toEqual([
        w.inSummer(
          [
            { ...lacksAll("board"), permissions: without },
            lacksAll("treasurer"),
          ],
          nobody,
        ),
      ]);
    }
  });

  it("Confirm one permission the board lacks is named for next term, and not for the term running now", async () => {
    const w = await officers();
    await w.finish();
    const without = BOARD_PERMISSIONS.filter((p) => p !== "set-requirements");
    await w.boards(w.summer.id, without);
    await w.treasurers(w.summer.id);
    // The same permission gone from the running term too.
    await w.db.delete(w.s.grants).where(w.eq(w.s.grants.termId, w.spring.id));
    await w.boards(w.spring.id, without);
    await w.treasurers(w.spring.id, ["manage-the-ledger"]);

    expect(await w.gaps()).toEqual([
      w.inSummer([
        {
          who: "board",
          all: false,
          admins: false,
          permissions: ["Set requirements"],
        },
      ]),
    ]);
  });

  it("Confirm the term running now is named when the board or the Treasurer has none of their starting permissions, saying whether they have any other", async () => {
    const w = await officers();
    await w.finish();
    await w.boards(w.summer.id);
    await w.treasurers(w.summer.id);
    await w.db.delete(w.s.grants).where(w.eq(w.s.grants.termId, w.spring.id));
    const inSpring = (missing: Gap["missing"]) => ({
      id: w.spring.id,
      name: "Spring 2027",
      soon: true,
      nobody: [],
      missing,
    });

    expect(await w.gaps()).toEqual([
      inSpring([lacksAll("board"), lacksAll("treasurer")]),
    ]);

    // A permission that isn't one of the starting ones, for the whole board.
    await w.give(w.spring.id, ["change-the-menu"], { groupId: w.board.id });
    expect(await w.gaps()).toEqual([
      inSpring([lacksStarting("board"), lacksStarting("treasurer")]),
    ]);

    await w.boards(w.spring.id);
    expect(await w.gaps()).toEqual([inSpring([lacksStarting("treasurer")])]);
  });

  it("Confirm next term is named from 30 days before it starts, or earlier once it's marked current", async () => {
    const w = await officers();
    await w.finish();
    const lacking = w.inSummer([lacksAll("board"), lacksAll("treasurer")]);
    w.on("2027-05-01");
    expect(await w.gaps()).toEqual([]);
    w.on("2027-05-02");
    expect(await w.gaps()).toEqual([lacking]);

    w.on("2027-02-10");
    expect(await w.gaps()).toEqual([]);
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(w.eq(w.s.terms.id, w.spring.id));
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: true })
      .where(w.eq(w.s.terms.id, w.summer.id));
    expect(await w.gaps()).toEqual([lacking]);
  });

  it("Confirm a later term marked current is named after the next to start, soonest first", async () => {
    const w = await officers();
    await w.finish();
    await w.db.update(w.s.terms).set({ isCurrent: false });
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      requirementsStartOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: true,
    });
    expect((await w.gaps()).map((g) => g.id)).toEqual([w.summer.id, fall.id]);
  });

  it("Confirm in a break the next term to start is named however far off it is", async () => {
    const w = await officers();
    await w.finish();
    await w.db
      .update(w.s.terms)
      .set({ startsOn: "2027-08-23", endsOn: "2027-12-17" })
      .where(w.eq(w.s.terms.id, w.summer.id));
    const named = async () => (await w.gaps()).map((g) => [g.id, g.soon]);
    w.on("2027-05-20");
    expect(await named()).toEqual([[w.summer.id, false]]);

    // Within 30 days of its start, or once marked current, it's soon.
    w.on("2027-07-24");
    expect(await named()).toEqual([[w.summer.id, true]]);
    w.on("2027-05-20");
    await w.db.update(w.s.terms).set({ isCurrent: false });
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: true })
      .where(w.eq(w.s.terms.id, w.summer.id));
    expect(await named()).toEqual([[w.summer.id, true]]);
  });

  it("Confirm a term where nobody holds Treasurer says so, and judges the Treasurer by what the position would give", async () => {
    const w = await officers();
    await w.finish();
    await w.boards(w.summer.id);
    // A removed member holds nothing.
    await w.remove(w.next.keeper.id);
    // The position is on the board, so it would give the board's permissions.
    expect(await w.gaps()).toEqual([
      w.inSummer([lacksStarting("treasurer")], ["treasurer"]),
    ]);

    await w.treasurers(w.summer.id);
    expect(await w.gaps()).toEqual([w.inSummer([], ["treasurer"])]);
  });

  it("Confirm what an admin has only as an admin doesn't count, and is left out of what's said, unless everyone holding those positions is an admin", async () => {
    const w = await officers();
    await w.finish();
    await w.insert(w.s.admins, { memberId: w.next.chair.id });
    // One board holder isn't an admin, so the admin's reach counts for nothing.
    expect(await w.gaps()).toEqual([
      w.inSummer([lacksAll("board", true), lacksAll("treasurer")]),
    ]);

    await w.insert(w.s.admins, { memberId: w.next.keeper.id });
    expect(await w.gaps()).toEqual([]);
  });

  it("Confirm the Treasurer is marked as having an admin among them when only some of those holding it are admins", async () => {
    const w = await officers();
    await w.finish();
    const second = await w.hold(w.money.id, w.summer.id);
    await w.insert(w.s.admins, { memberId: second.id });
    expect(await w.gaps()).toEqual([
      w.inSummer([lacksAll("board", true), lacksAll("treasurer", true)]),
    ]);
  });
});

describe("the steps", () => {
  it("Confirm a new chapter's checklist lists the seven steps in order, none done, with Roles and Invite members optional and the leaders step waiting for a position", async () => {
    const w = await world();
    const p = await w.progress();
    expect(p.finished).toBeNull();
    expect(p.steps.map((x) => x.key)).toEqual(KEYS);
    expect(p.steps.filter((x) => x.done)).toEqual([]);
    expect(p.steps.filter((x) => x.optional).map((x) => x.key)).toEqual([
      "roles",
      "invitations",
    ]);
    expect(p.steps.filter((x) => x.locked).map((x) => x.key)).toEqual([
      "leaders",
    ]);

    const g = await w.group("Board");
    expect((await w.step("leaders")).locked).toBe(true);
    await w.position(g.id, "President");
    expect((await w.step("leaders")).locked).toBe(false);
  });

  it("Confirm each step is ticked off once it's done, with what was set up", async () => {
    const w = await world();
    const settings = await load("@root/server/actions/chapter-settings.ts");
    const terms = await load("@root/server/actions/terms.ts");
    const types = await load("@root/server/actions/account-types.ts");
    const groups = await load("@root/server/actions/groups.ts");

    await w.ok(
      settings.changeChapterSettings(w.db, w.actor, {
        name: "Alpha Phi Omega",
      }),
    );
    expect(await w.done()).toEqual(["chapter"]);
    const chapter = (await w.step("chapter")).summary;
    expect(chapter).toContain("Alpha Phi Omega");
    expect(chapter).toMatch(/Pacific time/i);

    await w.ok(
      terms.createTerm(w.db, w.actor, {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        requirementsStartOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      }),
    );
    expect(await w.done()).toEqual(["chapter", "terms"]);
    expect((await w.step("terms")).summary).toMatch(/Spring 2027.*current/);

    for (const [name, pluralName] of [
      ["Potential New Member", "PNMs"],
      ["Active", "Actives"],
      ["Alumni", "Alumni"],
    ]) {
      await w.ok(types.createAccountType(w.db, w.actor, { name, pluralName }));
    }
    expect(await w.done()).toEqual(["chapter", "terms", "account-types"]);
    expect((await w.step("account-types")).summary).toBe(
      "Potential New Member, Active, Alumni",
    );

    const board = await w.ok(
      groups.createGroup(w.db, w.actor, { name: "Board" }),
    );
    // A group with no position isn't enough.
    expect((await w.step("groups")).done).toBe(false);
    await w.ok(
      groups.createPosition(w.db, w.actor, {
        groupId: board.id,
        name: "President",
      }),
    );
    const money = await w.ok(
      groups.createPosition(w.db, w.actor, {
        groupId: board.id,
        name: "Money person",
      }),
    );
    expect(await w.done()).toEqual([
      "chapter",
      "terms",
      "account-types",
      "groups",
    ]);
    expect((await w.step("groups")).summary).toMatch(
      /\d+ groups? · 2 positions/,
    );

    await w.ok(
      w.actions.chooseLeaders(w.db, w.actor, {
        groupId: board.id,
        positionId: money.id,
      }),
    );
    expect(await w.done()).toEqual(KEYS.slice(0, 5));
    expect((await w.step("leaders")).summary).toBe("Board · Money person");

    // The starter roles alone don't tick Roles off; an admin's change does.
    await w.ok(
      w.roleActions.createRole(w.db, w.actor, {
        name: "Helpers",
        permissions: ["edit-all-calendars"],
      }),
    );
    expect(await w.done()).toEqual(KEYS.slice(0, 6));
    expect((await w.step("roles")).summary).toMatch(/\d+ roles/);

    const invited = await w.member();
    await w.insert(w.s.invitations, {
      memberId: invited.id,
      tokenHash: "made-up-hash",
      sentAt: NOW,
      expiresAt: new Date("2027-02-17T20:00:00Z"),
    });
    expect(await w.done()).toEqual(KEYS);
    expect((await w.step("invitations")).summary).toBe("1 invited");
    // Nothing is finished until the admin says so.
    expect((await w.progress()).finished).toBeNull();
  });

  it("Confirm the Terms step waits for a term to be marked current, even one that includes today, and says which term to mark", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const add = (name: string, startsOn: string, endsOn: string) =>
      w.insert(w.s.terms, {
        name,
        startsOn,
        requirementsStartOn: startsOn,
        endsOn,
        isCurrent: false,
      });
    const offered = async (term: { id: string }, name: string) => {
      expect(await w.step("terms")).toMatchObject({
        done: false,
        summary: null,
        unmarked: { id: term.id, name },
      });
    };

    // With nothing running or coming, the last one.
    await add("Spring 2026", "2026-01-19", "2026-05-14");
    const fall = await add("Fall 2026", "2026-08-24", "2026-12-18");
    await offered(fall, "Fall 2026");
    // Then the next to start, ahead of a later one.
    await add("Spring 2028", "2028-01-18", "2028-05-12");
    const summer = await add("Summer 2027", "2027-06-01", "2027-08-14");
    await offered(summer, "Summer 2027");
    // Then the one today is in.
    const spring = await add("Spring 2027", "2027-01-19", "2027-05-14");
    await offered(spring, "Spring 2027");

    await w.db
      .update(w.s.terms)
      .set({ isCurrent: true })
      .where(eq(w.s.terms.id, spring.id));
    const marked = await w.step("terms");
    expect(marked.done).toBe(true);
    expect(marked.summary).toMatch(/Spring 2027.*current/);
    expect(marked.unmarked).toBeUndefined();
  });

  it("Confirm a current term still ahead, with no term including today, ticks Terms off but says when officers can use their permissions", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const clock = await load("@root/server/clock.ts");
    await w.insert(w.s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      requirementsStartOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    const started = async () => {
      expect((await w.step("terms")).done).toBe(true);
      expect((await w.step("terms")).note).toBeUndefined();
      expect((await w.progress()).startsLater).toBeNull();
    };

    clock.pinClock(new Date("2027-01-05T20:00:00Z"));
    expect(await w.step("terms")).toMatchObject({
      done: true,
      note: "Only admins have their permissions until Jan 19, when this term starts. If it has already started, change its first day.",
    });
    expect((await w.progress()).startsLater).toEqual({
      name: "Spring 2027",
      startsOn: "2027-01-19",
    });

    // Another term includes today, so officers have their permissions.
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      requirementsStartOn: "2026-08-24",
      endsOn: "2027-01-10",
      isCurrent: false,
    });
    await started();
    await w.db.delete(w.s.terms).where(eq(w.s.terms.id, fall.id));

    // The current term's own first day.
    clock.pinClock(new Date("2027-01-19T20:00:00Z"));
    await started();
  });

  it("Confirm a step is no longer done when what it rested on is gone", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { money, board } = await w.ready();
    expect(await w.done()).toEqual(KEYS.slice(0, 5));

    await w.db
      .update(w.s.positions)
      .set({ deletedAt: NOW })
      .where(eq(w.s.positions.id, money.id));
    expect((await w.step("leaders")).done).toBe(false);

    await w.db
      .update(w.s.positions)
      .set({ deletedAt: null })
      .where(eq(w.s.positions.id, money.id));
    await w.db
      .update(w.s.groups)
      .set({ isExecutiveBoard: false })
      .where(eq(w.s.groups.id, board.id));
    expect((await w.step("leaders")).done).toBe(false);

    await w.db.update(w.s.positions).set({ deletedAt: NOW });
    expect((await w.step("groups")).done).toBe(false);
    await w.db.update(w.s.accountTypes).set({ deletedAt: NOW });
    expect((await w.step("account-types")).done).toBe(false);
    // A term that isn't marked current doesn't tick the step off, though
    // today is in it.
    await w.db.update(w.s.terms).set({ isCurrent: false });
    expect((await w.step("terms")).done).toBe(false);
  });
});

describe("naming the executive board and the Treasurer", () => {
  it("Confirm choosing the executive board and Treasurer marks that group as the board instead of the old one, and a new choice replaces the last", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const old = await w.group("Old board", true);
    const next = await w.group("New board");
    const first = await w.position(old.id, "Treasurer");
    const second = await w.position(next.id, "Money person");
    const marked = async () =>
      (
        (await w.db
          .select()
          .from(w.s.groups)
          .where(eq(w.s.groups.isExecutiveBoard, true))) as { id: string }[]
      ).map((g) => g.id);
    const chosen = async () =>
      (
        (await w.db
          .select()
          .from(w.s.chapterSettings)
          .where(eq(w.s.chapterSettings.name, "treasurerPositionId"))) as {
          value: string;
        }[]
      ).map((r) => r.value);

    // A position titled "Treasurer" is not chosen for anyone.
    expect(await chosen()).toEqual([]);
    expect((await w.step("leaders")).done).toBe(false);

    const before = await w.auditCount();
    await w.ok(
      w.actions.chooseLeaders(w.db, w.actor, {
        groupId: next.id,
        positionId: second.id,
      }),
    );
    expect(await marked()).toEqual([next.id]);
    expect(await chosen()).toEqual([second.id]);
    expect(await w.auditCount()).toBe(before + 1);

    await w.ok(
      w.actions.chooseLeaders(w.db, w.actor, {
        groupId: old.id,
        positionId: first.id,
      }),
    );
    expect(await marked()).toEqual([old.id]);
    expect(await chosen()).toEqual([first.id]);
  });

  it("Confirm asking what new leaders would change refuses a deleted Treasurer or President position as not found", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { president, money } = await w.ready();
    const preview = () =>
      w.actions.previewPositions(w.db, w.actor, {
        positionId: money.id,
        presidentPositionId: president.id,
      });
    const remove = (id: string, deletedAt: Date | null) =>
      w.db
        .update(w.s.positions)
        .set({ deletedAt })
        .where(eq(w.s.positions.id, id));
    await w.ok(preview());

    for (const gone of [money, president]) {
      await remove(gone.id, NOW);
      expect(await preview()).toMatchObject({ ok: false, error: "not-found" });
      await remove(gone.id, null);
    }
  });

  it("Confirm only someone who can change permissions can choose the leaders or finish setup, and neither works while chapter setup is switched off", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { board, president } = await w.ready();
    const plain = await w.member();
    const before = await w.permissionsState();
    const input = { groupId: board.id, positionId: president.id };

    for (const [actor, error] of [
      [{ memberId: plain.id }, "forbidden"],
      [null, "not-signed-in"],
    ] as const) {
      expect(await w.actions.chooseLeaders(w.db, actor, input)).toMatchObject({
        ok: false,
        error,
      });
      expect(await w.actions.finishSetup(w.db, actor, {})).toMatchObject({
        ok: false,
        error,
      });
    }

    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "chapter-setup"));
    // The app keeps the switch list for a minute, so drop the cached list.
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await w.actions.chooseLeaders(w.db, w.actor, input)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.actions.finishSetup(w.db, w.actor, {})).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect((await w.step("leaders")).summary).toBe("Board · Money person");
    expect((await w.progress()).finished).toBeNull();
    expect(await w.permissionsState()).toEqual(before);
  });
});

describe("finishing", () => {
  it.each(["off", "some", "everyone"] as const)(
    "Confirm with the messages switch %s, finishing gives the Executive board role Manage chapter chats",
    async (state) => {
      const w = await world();
      const { term, president } = await w.ready();
      const boardMember = await w.hold(president.id, term.id);
      await w.messages(state);

      await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

      expect((await w.role("Executive board")).permissions).toContain(
        "manage-chapter-chats",
      );
      expect(await w.has(boardMember.id, "manage-chapter-chats")).toBe(true);
    },
  );

  it("Confirm what setup says it gives the executive board names manage chapter chats, except while that permission is hidden", async () => {
    const { startingGrants } = await load("@root/server/setup.ts");
    const words = (hidden: string[]) =>
      startingGrants({ board: null, treasurer: null }, new Set(hidden))[0]
        .what as string;

    expect(words([])).toMatch(
      /^Delete an account, set requirements, create tasks, edit all calendars, manage shared files, manage chapter chats, download CSVs/,
    );
    expect(words(["manage-chapter-chats"])).toBe(
      words([]).replace(", manage chapter chats", ""),
    );
  });

  const missing = [
    "chapter",
    "terms",
    "account-types",
    "groups",
    "leaders",
  ] as const;

  it.each(missing)(
    "Confirm setup can't be finished while the %s step isn't done, and nothing is given",
    async (key) => {
      const w = await world();
      const { eq } = await load("drizzle-orm");
      await w.ready();
      if (key === "chapter") {
        await w.db
          .delete(w.s.chapterSettings)
          .where(eq(w.s.chapterSettings.name, "name"));
      } else if (key === "terms") {
        await w.db.update(w.s.terms).set({ isCurrent: false });
      } else if (key === "account-types") {
        await w.db.update(w.s.accountTypes).set({ deletedAt: NOW });
      } else if (key === "groups") {
        await w.db.update(w.s.positions).set({ deletedAt: NOW });
      } else {
        await w.db
          .delete(w.s.chapterSettings)
          .where(eq(w.s.chapterSettings.name, "treasurerPositionId"));
      }
      expect((await w.step(key)).done).toBe(false);
      const before = await w.permissionsState();

      expect(await w.actions.finishSetup(w.db, w.actor, {})).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect((await w.progress()).finished).toBeNull();
      expect(await w.permissionsState()).toEqual(before);
    },
  );

  it("Confirm finishing gives the executive board, Announcements and Treasurer roles for this term, leaves the starter roles alone and records who finished and when", async () => {
    const w = await world();
    const { term, board, money } = await w.ready();
    const organiser = await w.role("Event organiser");
    const chair = await w.role("Chair");
    expect(chair.permissions).not.toContain("create-events");
    const before = await w.auditCount();

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    const exec = await w.role("Executive board");
    expect([...exec.permissions].sort()).toEqual(EXEC_PERMISSIONS);
    expect((await w.role("Announcements")).permissions).toEqual([
      "post-announcements",
    ]);
    expect((await w.role("Treasurer")).permissions).toEqual([
      "manage-dues-and-fees",
      "manage-the-ledger",
      "manage-the-store",
    ]);
    // These three and no others: no grant for admins, who have everything,
    // and none for any chair position.
    expect(await w.grantedTo(term.id)).toEqual([
      `Announcements: group ${board.id}`,
      `Executive board: group ${board.id}`,
      `Treasurer: position ${money.id}`,
    ]);
    expect((await w.permissionsState()).grants).toHaveLength(3);
    expect(await w.role("Event organiser")).toEqual(organiser);
    // Chair keeps what it had, and holds no calendar permission.
    expect((await w.role("Chair")).id).toBe(chair.id);
    expect((await w.role("Chair")).permissions.sort()).toEqual(
      [...chair.permissions].sort(),
    );
    expect(organiser.permissions).not.toContain("create-events");

    const finished = (await w.progress()).finished!;
    expect(finished.at).toEqual(NOW);
    expect(finished.by).toBe("Test Person1");
    expect(await w.auditCount()).toBe(before + 1);
    // Finishing's own roles aren't an admin looking over the roles, and
    // nobody needed to be invited.
    expect((await w.step("roles")).done).toBe(false);
    expect((await w.step("invitations")).done).toBe(false);
  });

  it("Confirm after finishing the board and Treasurer holders can do their jobs, only admins share calendars and change the menu, and no position gets anything for its name", async () => {
    const w = await world();
    const { term, president, money } = await w.ready();
    const committee = await w.group("Service Committee");
    const chair = await w.position(committee.id, "Service Chair");
    const namesake = await w.position(committee.id, "Treasurer");
    const boardMember = await w.hold(president.id, term.id);
    const treasurer = await w.hold(money.id, term.id);
    const serviceChair = await w.hold(chair.id, term.id);
    const notTreasurer = await w.hold(namesake.id, term.id);

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    for (const permission of [...EXEC_PERMISSIONS, "post-announcements"]) {
      expect(await w.has(boardMember.id, permission), permission).toBe(true);
    }
    for (const permission of [
      "manage-dues-and-fees",
      "manage-the-store",
      "share-calendars",
      "change-the-menu",
      "change-permissions",
    ]) {
      expect(await w.has(boardMember.id, permission), permission).toBe(false);
    }
    // The Treasurer sits on the board here, so they have the board's too.
    expect(await w.has(treasurer.id, "manage-dues-and-fees")).toBe(true);
    expect(await w.has(treasurer.id, "manage-the-ledger")).toBe(true);
    expect(await w.has(treasurer.id, "manage-the-store")).toBe(true);
    for (const holder of [serviceChair, notTreasurer]) {
      for (const permission of [
        "post-announcements",
        "create-tasks",
        "edit-all-calendars",
        "manage-dues-and-fees",
        "manage-the-ledger",
        "manage-the-store",
      ]) {
        expect(await w.has(holder.id, permission), permission).toBe(false);
      }
    }
    expect(await w.has(w.me.id, "share-calendars")).toBe(true);
    expect(await w.has(w.me.id, "change-the-menu")).toBe(true);
  });

  it("Confirm the starting permissions are given for the term today is in, even while another term is marked current", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { term, board } = await w.ready();
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(eq(w.s.terms.id, term.id));
    const next = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      requirementsStartOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: true,
    });

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    expect(await w.grantedTo(term.id)).toContain(
      `Executive board: group ${board.id}`,
    );
    expect(await w.grantedTo(next.id)).toEqual([]);
  });

  it("Confirm with the marked term over and the next still to start, finishing gives the starting roles for the next term and none for the marked one", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { term, board, money } = await w.ready();
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(eq(w.s.terms.id, term.id));
    const over = await w.insert(w.s.terms, {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      requirementsStartOn: "2026-08-24",
      endsOn: "2026-12-18",
      isCurrent: true,
    });
    // Between the two: Spring 2027 starts on Jan 19.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-01-05T20:00:00Z"),
    );
    expect((await w.progress()).startsLater).toEqual({
      name: "Spring 2027",
      startsOn: "2027-01-19",
    });
    expect(await w.step("terms")).toMatchObject({
      done: true,
      note: "Only admins have their permissions until Jan 19, when Spring 2027 starts. If it has already started, change its first day.",
    });

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    expect(await w.grantedTo(term.id)).toEqual(
      [
        `Announcements: group ${board.id}`,
        `Executive board: group ${board.id}`,
        `Treasurer: position ${money.id}`,
      ].sort(),
    );
    expect(await w.grantedTo(over.id)).toEqual([]);
  });

  it("Confirm a chapter that finished setup with roles only for a term now over is told what the next term lacks, until the board and the Treasurer are given it", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { term: spring, board, money } = await w.ready();
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(eq(w.s.terms.id, spring.id));
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      requirementsStartOn: "2026-08-24",
      endsOn: "2026-12-18",
      isCurrent: true,
    });
    const giving = async (name: string, permissions: string[]) => {
      const role = await w.insert(w.s.roles, { name });
      for (const permission of permissions) {
        await w.insert(w.s.rolePermissions, { roleId: role.id, permission });
      }
      return (
        termId: string,
        to: { groupId: string } | { positionId: string },
      ) => w.insert(w.s.grants, { roleId: role.id, termId, ...to });
    };
    const boards = await giving("Board duties", BOARD_PERMISSIONS);
    const treasurers = await giving("Money duties", TREASURER_PERMISSIONS);
    await boards(fall.id, { groupId: board.id });
    // Between the two terms.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-01-05T20:00:00Z"),
    );
    expect((await w.progress()).gaps).toEqual([]);

    await w.insert(w.s.chapterSettings, {
      name: "setupFinishedAt",
      value: "2026-09-01T20:00:00.000Z",
    });
    const next = {
      id: spring.id,
      name: "Spring 2027",
      soon: true,
      nobody: ["board", "treasurer"],
    };
    const nothing = [
      { ...next, missing: [lacksAll("board"), lacksAll("treasurer")] },
    ];
    expect((await w.progress()).startsLater).toBeNull();
    expect(settled((await w.progress()).gaps)).toEqual(nothing);

    // A role for another group is none of the board's or the Treasurer's.
    const others = await w.group("Service");
    await boards(spring.id, { groupId: others.id });
    expect(settled((await w.progress()).gaps)).toEqual(nothing);

    // Setup was finished during Fall 2026, so what it gave started at once:
    // a role given since for Spring 2027 isn't what's waiting. The Treasurer
    // is on the board here, so has the board's permissions but not their own.
    await boards(spring.id, { groupId: board.id });
    expect((await w.progress()).startsLater).toBeNull();
    expect(settled((await w.progress()).gaps)).toEqual([
      { ...next, missing: [lacksStarting("treasurer")] },
    ]);

    await treasurers(spring.id, { positionId: money.id });
    expect(settled((await w.progress()).gaps)).toEqual([
      { ...next, missing: [] },
    ]);
  });

  it("Confirm a term added after finishing in a break, starting before the one that got the roles, is told what it lacks while the permissions still start with that one", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const clock = await load("@root/server/clock.ts");
    const { term: spring } = await w.ready();
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(eq(w.s.terms.id, spring.id));
    await w.insert(w.s.terms, {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      requirementsStartOn: "2026-08-24",
      endsOn: "2026-12-18",
      isCurrent: true,
    });
    clock.pinClock(new Date("2027-01-05T20:00:00Z"));
    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));
    const starts = { name: "Spring 2027", startsOn: "2027-01-19" };
    const unheld = {
      soon: true,
      nobody: ["board", "treasurer"],
      missing: [],
    };
    const gaps = async () => settled((await w.progress()).gaps);
    expect((await w.progress()).startsLater).toEqual(starts);
    expect(await gaps()).toEqual([
      { id: spring.id, name: "Spring 2027", ...unheld },
    ]);

    const sooner = await w.insert(w.s.terms, {
      name: "Winter 2027",
      startsOn: "2027-01-10",
      requirementsStartOn: "2027-01-10",
      endsOn: "2027-01-17",
      isCurrent: false,
    });
    expect((await w.progress()).startsLater).toEqual(starts);
    expect(await gaps()).toEqual([
      {
        id: sooner.id,
        name: "Winter 2027",
        soon: true,
        nobody: ["board", "treasurer"],
        missing: [lacksAll("board"), lacksAll("treasurer")],
      },
    ]);

    // The term with the roles has started.
    clock.pinClock(new Date("2027-01-19T20:00:00Z"));
    expect((await w.progress()).startsLater).toBeNull();
    expect(await gaps()).toEqual([
      { id: spring.id, name: "Spring 2027", ...unheld },
    ]);
  });

  it("Confirm with every term over, finishing is refused, nothing is given and setup stays unfinished", async () => {
    const w = await world();
    await w.ready();
    // Spring 2027, still marked current, ended on May 14.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-06-01T20:00:00Z"),
    );
    const before = await w.permissionsState();

    const r = await w.actions.finishSetup(w.db, w.actor, {});

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(r.fieldErrors[""]?.length).toBeGreaterThan(0);
    expect((await w.progress()).finished).toBeNull();
    expect(await w.permissionsState()).toEqual(before);
  });

  it("Confirm a chapter that already has roles with those names keeps them as they are and gets its own numbered 2", async () => {
    const w = await world();
    const { term, board, money } = await w.ready();
    const taken = ["Executive board", "Announcements", "Treasurer"];
    for (const name of taken) {
      await w.ok(
        w.roleActions.createRole(w.db, w.actor, {
          name,
          permissions: ["see-the-audit-log"],
        }),
      );
    }

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    for (const name of taken) {
      expect(await w.role(name)).toMatchObject({
        permissions: ["see-the-audit-log"],
        grantCount: 0,
      });
    }
    expect(await w.grantedTo(term.id)).toEqual([
      `Announcements 2: group ${board.id}`,
      `Executive board 2: group ${board.id}`,
      `Treasurer 2: position ${money.id}`,
    ]);
    expect([...(await w.role("Executive board 2")).permissions].sort()).toEqual(
      EXEC_PERMISSIONS,
    );
  });

  it("Confirm finishing a second time, or twice at once, creates nothing twice and keeps when it was first finished", async () => {
    for (const atOnce of [false, true]) {
      const w = await world();
      await w.ready();
      const rolesBefore = (await w.permissionsState()).roles.length;
      const auditBefore = await w.auditCount();
      const finish = () => w.actions.finishSetup(w.db, w.actor, {});

      if (atOnce) await Promise.all([finish(), finish()]);
      else await w.ok(finish());
      const state = await w.permissionsState();
      expect(state.roles).toHaveLength(rolesBefore + 3);
      expect(state.grants).toHaveLength(3);
      expect(await w.auditCount()).toBe(auditBefore + 1);

      (await load("@root/server/clock.ts")).pinClock(
        new Date("2027-02-11T20:00:00Z"),
      );
      await finish();
      expect(await w.permissionsState()).toEqual(state);
      expect(await w.auditCount()).toBe(auditBefore + 1);
      expect((await w.progress()).finished!.at).toEqual(NOW);
    }
  });

  it("Confirm an admin's later changes to the starting roles and grants stand, however often the checklist is read or finished again", async () => {
    const w = await world();
    const { term } = await w.ready();
    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    const exec = await w.role("Executive board");
    await w.ok(
      w.roleActions.updateRole(w.db, w.actor, {
        roleId: exec.id,
        name: "Executive board",
        permissions: ["edit-all-calendars"],
      }),
    );
    const announcements = await w.role("Announcements");
    const read = await load("@root/server/roles.ts");
    const grant = (
      (await read.listGrants(w.db, term.id)) as {
        id: string;
        roleId: string;
      }[]
    ).find((g) => g.roleId === announcements.id)!;
    await w.ok(w.roleActions.removeGrant(w.db, w.actor, { grantId: grant.id }));
    await w.ok(
      w.roleActions.deleteRole(w.db, w.actor, {
        roleId: (await w.role("Treasurer")).id,
      }),
    );
    const changed = await w.permissionsState();

    await w.progress();
    await w.actions.finishSetup(w.db, w.actor, {});
    await w.progress();

    expect(await w.permissionsState()).toEqual(changed);
    expect((await w.progress()).finished).not.toBeNull();
  });

  it("Confirm a chapter marked finished with no record of who did it shows as finished, and finishing gives nothing", async () => {
    const w = await world();
    await w.ready();
    await w.insert(w.s.chapterSettings, {
      name: "setupFinishedAt",
      value: "2026-08-24T16:00:00.000Z",
    });
    const before = await w.permissionsState();

    expect((await w.progress()).finished).toEqual({
      at: new Date("2026-08-24T16:00:00.000Z"),
      by: null,
    });
    await w.actions.finishSetup(w.db, w.actor, {});
    expect(await w.permissionsState()).toEqual(before);
  });

  it("Confirm the made-up chapter counts as already set up, so its admin isn't asked to set it up", async () => {
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { seed, seedPositions } = await load("@root/server/db/seed.ts");
    const { setupProgress } = await load("@root/server/setup.ts");
    const t: Opened = await createTestDb();
    open.push(t);
    await seed(t.db);

    const p = await setupProgress(t.db);
    expect(p.finished).not.toBeNull();
    const { rows } = await (
      t.db as {
        $client: { query: (q: string) => Promise<{ rows: unknown[] }> };
      }
    ).$client.query(
      "select value from chapter_settings where name = 'treasurerPositionId'",
    );
    expect(rows).toEqual([{ value: seedPositions.treasurer.id }]);
  });
});

// ---------------------------------------------------------------------------

describe("the starter Chair role", () => {
  const TASKS_AND_ANNOUNCEMENTS = ["create-tasks", "post-announcements"];

  async function chairWorld() {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const setup = await load("@root/server/setup.ts");
    const list = await load("@root/server/permissions/list.ts");
    const chairId = () => setup.chairRoleId(w.db) as Promise<string | null>;
    const roles = async () =>
      (await w.db.select().from(w.s.roles)) as { id: string; name: string }[];
    const named = async (prefix: string) =>
      (await roles()).filter((r) => r.name.startsWith(prefix));
    const audits = async (action: string) =>
      (await w.db
        .select()
        .from(w.s.auditLog)
        .where(eq(w.s.auditLog.action, action))) as Record<string, unknown>[];
    const dropChair = async () =>
      w.db.delete(w.s.roles).where(eq(w.s.roles.name, "Chair"));
    /** A chapter that finished setup before the Chair role was recorded. */
    const finishedEarlier = async () => {
      await w.ready();
      await w.insert(w.s.chapterSettings, {
        name: "setupFinishedAt",
        value: NOW.toISOString(),
      });
      expect(await chairId()).toBeNull();
    };
    const addChair = () =>
      w.actions.addChairRoleAsSystemAdmin(w.db, {}) as Promise<{
        ok: boolean;
        data: { added: boolean };
      }>;
    return {
      ...w,
      list,
      chairId,
      roles,
      named,
      audits,
      dropChair,
      finishedEarlier,
      addChair,
    };
  }

  it("Confirm the starter Chair role is made of exactly Create tasks and Post announcements", async () => {
    const { defaultPermissions } = await load(
      "@root/server/permissions/list.ts",
    );
    expect([...defaultPermissions("chair")].sort()).toEqual(
      TASKS_AND_ANNOUNCEMENTS,
    );
  });

  it("Confirm finishing setup keeps the one Chair role, holding exactly Create tasks and Post announcements, granted to nobody, and remembers it", async () => {
    const w = await chairWorld();
    const { term } = await w.ready();
    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    const chair = await w.role("Chair");
    expect([...chair.permissions].sort()).toEqual(TASKS_AND_ANNOUNCEMENTS);
    expect(chair.grantCount).toBe(0);
    expect(await w.chairId()).toBe(chair.id);
    expect(await w.named("Chair")).toHaveLength(1);
    expect((await w.grantedTo(term.id)).join("\n")).not.toContain("Chair");
  });

  it("Confirm finishing setup in a database with no role named Chair makes one with exactly Create tasks and Post announcements", async () => {
    const w = await chairWorld();
    await w.ready();
    await w.dropChair();
    const before = await w.auditCount();

    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));

    const chair = await w.role("Chair");
    expect([...chair.permissions].sort()).toEqual(TASKS_AND_ANNOUNCEMENTS);
    expect(chair.grantCount).toBe(0);
    expect(await w.chairId()).toBe(chair.id);
    expect(await w.named("Chair")).toHaveLength(1);
    expect(await w.auditCount()).toBe(before + 1);
    expect(await w.audits("setup.finish")).toHaveLength(1);
  });

  it("Confirm the Chair role is still found after an admin renames it, and not found after it is deleted", async () => {
    const w = await chairWorld();
    await w.ready();
    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));
    const chair = await w.role("Chair");

    await w.ok(
      w.roleActions.updateRole(w.db, w.actor, {
        roleId: chair.id,
        name: "Committee chair",
        permissions: chair.permissions,
      }),
    );
    expect(await w.chairId()).toBe(chair.id);

    await w.ok(w.roleActions.deleteRole(w.db, w.actor, { roleId: chair.id }));
    expect(await w.chairId()).toBeNull();

    // The saved id is not cleared by the delete, so nothing makes a new one.
    expect((await w.addChair()).data.added).toBe(false);
    expect(await w.named("Chair")).toHaveLength(0);
  });

  it("Confirm a chapter set up earlier gets its Chair role saved, holds no calendar permission and gets one system-admin audit entry, once", async () => {
    const w = await chairWorld();
    await w.finishedEarlier();
    const chair = await w.role("Chair");
    expect(chair.permissions).not.toContain("create-events");
    const others = [...chair.permissions].sort();

    const r = await w.addChair();
    expect(r).toMatchObject({ ok: true, data: { added: true } });

    expect(await w.chairId()).toBe(chair.id);
    const after = await w.role("Chair");
    expect(after.id).toBe(chair.id);
    expect([...after.permissions].sort()).toEqual(others);
    expect(after.permissions).not.toContain("create-events");
    expect(await w.named("Chair")).toHaveLength(1);
    const entries = await w.audits("setup.add-chair-role");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "system-admin",
      summary: "Added the starter Chair role",
      recordType: "role",
      recordId: chair.id,
      recordName: "Chair",
    });

    // Running it again, or finishing again, adds nothing.
    const total = await w.auditCount();
    expect(await w.addChair()).toMatchObject({
      ok: true,
      data: { added: false },
    });
    await w.actions.finishSetup(w.db, w.actor, {});
    expect(await w.auditCount()).toBe(total);
    expect(await w.named("Chair")).toHaveLength(1);
    expect(await w.chairId()).toBe(chair.id);
  });

  it("Confirm a chapter set up earlier with no role named Chair gets one made, holding exactly Create tasks and Post announcements", async () => {
    const w = await chairWorld();
    await w.finishedEarlier();
    await w.dropChair();

    expect(await w.addChair()).toMatchObject({
      ok: true,
      data: { added: true },
    });

    const chair = await w.role("Chair");
    expect([...chair.permissions].sort()).toEqual(TASKS_AND_ANNOUNCEMENTS);
    expect(chair.grantCount).toBe(0);
    expect(await w.chairId()).toBe(chair.id);
    const entries = await w.audits("setup.add-chair-role");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      recordId: chair.id,
      recordName: "Chair",
    });
  });

  it("Confirm adding the Chair role does nothing before setup has finished", async () => {
    const w = await chairWorld();
    await w.ready();
    const chair = await w.role("Chair");
    const before = await w.auditCount();

    expect(await w.addChair()).toMatchObject({
      ok: true,
      data: { added: false },
    });

    expect(await w.chairId()).toBeNull();
    expect(await w.role("Chair")).toEqual(chair);
    expect(await w.auditCount()).toBe(before);
  });
});

describe("choosing the President", () => {
  async function chosen(w: Awaited<ReturnType<typeof world>>) {
    const rows = (await w.db.select().from(w.s.chapterSettings)) as {
      name: string;
      value: string;
    }[];
    const value = (name: string) =>
      rows.find((r) => r.name === name)?.value ?? null;
    return {
      treasurer: value("treasurerPositionId"),
      president: value("presidentPositionId"),
    };
  }

  it("Confirm the setup step saves an optional President beside the Treasurer, keeps it when left out and clears it when not chosen", async () => {
    const w = await world();
    const { board, president, money } = await w.ready();
    // Setup doesn't wait for a President.
    expect((await chosen(w)).president).toBeNull();
    expect((await w.step("leaders")).done).toBe(true);

    const base = { groupId: board.id, positionId: money.id };
    const save = (extra: object) =>
      w.ok(w.actions.chooseLeaders(w.db, w.actor, { ...base, ...extra }));
    await save({ presidentPositionId: president.id });
    expect(await chosen(w)).toEqual({
      treasurer: money.id,
      president: president.id,
    });
    await save({});
    expect((await chosen(w)).president).toBe(president.id);
    await save({ presidentPositionId: null });
    expect((await chosen(w)).president).toBeNull();
    expect((await w.step("leaders")).summary).toBe("Board · Money person");

    const missing = await w.actions.chooseLeaders(w.db, w.actor, {
      ...base,
      presidentPositionId: "00000000-0000-4000-8000-000000000000",
    });
    expect(missing).toMatchObject({ ok: false, error: "not-found" });
    expect((await chosen(w)).president).toBeNull();
  });

  it("Confirm Settings saves the Treasurer and President only for someone who can change permissions, and gives nobody a permission", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const { president, money } = await w.ready();
    await w.ok(w.actions.finishSetup(w.db, w.actor, {}));
    const before = await w.permissionsState();
    const audits = await w.auditCount();
    const save = (
      input: object,
      actor: { memberId: string } | null = w.actor,
    ) => w.actions.choosePositions(w.db, actor, input);

    await w.ok(
      save({ positionId: money.id, presidentPositionId: president.id }),
    );
    expect(await chosen(w)).toEqual({
      treasurer: money.id,
      president: president.id,
    });
    await w.ok(save({ positionId: president.id, presidentPositionId: null }));
    const after = { treasurer: president.id, president: null };
    expect(await chosen(w)).toEqual(after);
    expect(await w.auditCount()).toBe(audits + 2);
    expect(await w.permissionsState()).toEqual(before);
    // The executive board is left as it was.
    expect((await w.step("leaders")).summary).toBe("Board · President");

    const gone = "00000000-0000-4000-8000-000000000000";
    for (const input of [
      { positionId: gone, presidentPositionId: null },
      { positionId: money.id, presidentPositionId: gone },
    ]) {
      expect(await save(input)).toMatchObject({
        ok: false,
        error: "not-found",
      });
    }
    const input = { positionId: money.id, presidentPositionId: president.id };
    const plain = await w.member();
    expect(await save(input, { memberId: plain.id })).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    expect(await save(input, null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "chapter-setup"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await save(input)).toMatchObject({ ok: false, error: "not-found" });
    expect(await chosen(w)).toEqual(after);
  });
});
