/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for a new term starting by itself: what it carries over from
// the term before, when, exactly once, and what it records. Vitest + PGlite.
// Saving a review of it is here too; its screens are in
// start-a-term.alone.spec.ts, and the notices about it are tested apart.
//
// The interface these tests build to:
//   server/features/list.ts  a switch named "start-a-term". HQ acts only while
//                            it's on for everyone.
//   server/db/schema.ts
//     termStarts        { termId (key), fromTermId, reviewedAt,
//                       reviewedByMemberId, requirementsCarriedAt,
//                       requirementsCarriedByMemberId, carriedAt,
//                       carriedByMemberId (null when HQ did it),
//                       settledAt (when it was decided, carried or not),
//                       leftAloneBecause: null for one HQ carries, or
//                       "under-way" | "chosen" | "began-while-off" | "first" |
//                       "source-deleted",
//                       carriedBecause: "night-before" | "made-current" |
//                       "created" | "dates-changed" }
//     termStartChoices  { termId, positionId with memberId | grantId (last
//                       term's grant) | requirementId, carry }
//   When the switch goes on for everyone, a term that has begun or is marked
//   current ("under-way") is left alone. A term with nothing to carry over yet
//   (no term before it has anything set up, or the one before it was deleted)
//   isn't left alone for that until its night, then as "first" or
//   "source-deleted".
//   The first time, every other term has a tick box: ticked to start, unless it
//   begins within 7 days and nobody has reviewed it. What's confirmed is settled
//   for good ("chosen" for an unticked one). Once anything is settled there are
//   no more boxes: a term added while the switch was off is carried. One to be
//   carried that began while it was off is left alone ("began-while-off"). A
//   term added while the switch is on is carried if it starts after another
//   term and isn't over. In a carried term, everyone already named stays and HQ
//   fills only what's empty. A row may exist unsettled (reviewed before the
//   switch was on); HQ never starts a term that isn't settled as carried.
//   server/actions/feature-switches.ts  saveSwitch and saveSwitchAsSystemAdmin
//                            turn it on, with terms { carry, leave }: the ids
//                            of the ticked and unticked terms, in any order.
//                            Not needed when no term has a tick box.
//   server/features/command.ts  changeSwitch refuses to turn it on for
//                            everyone.
//   server/term-start.ts     termsAtSwitchOn(db): the terms that aren't over
//                            and haven't started through HQ, soonest first:
//                            { id, name, startsOn, from, what: "choose" |
//                            "carry" | "leave", because, settledOn, ticked,
//                            daysAway, people, statuses, nothingYet: "first" |
//                            "source-deleted" | null }.
//   server/actions/term-start.ts  reviewStart, "terms.review-start", behind
//                            start-a-term and change-chapter-settings. Input
//                            { termId, seenReviewedAt: ISO string | null,
//                            choices: [{ positionId, memberId, carry } |
//                            { grantId, carry } | { requirementId, carry }] },
//                            where choices are the ticks the officer may
//                            change. Changing a tick also needs the permission
//                            for its kind. Every tick sent is stored, so what
//                            the officer saw is what happens, whatever changes
//                            afterwards. Only someone since removed, deleted
//                            or moved to the last graduation status is left
//                            out, ticked or not.
// "Last term" is the one just before it by date. Entries HQ writes about a
// start have the actor kind "hq", whoever set it off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeQstash } from "./fake-qstash";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const CLEARED = ["APP_SWITCHES", "QSTASH_URL", "QSTASH_TOKEN"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(CLEARED.map((name) => [name, process.env[name]]));
  for (const name of CLEARED) delete process.env[name];
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

// Chapter time is America/Los_Angeles: UTC-7 in August, UTC-8 in January.
const APRIL = "2027-04-01T12:00:00-07:00";
const BREAK = "2027-06-15T12:00:00-07:00";
const NIGHT_BEFORE = "2027-08-22T23:45:00-07:00";
const FIRST_DAY = "2027-08-23T09:00:00-07:00";
const MID_TERM = "2027-09-15T12:00:00-07:00";
const STARTS = "2027-08-23";
const ENDS = "2027-12-17";

type State = "off" | "some" | "everyone";

/**
 * A chapter in April 2027, its Spring term running with officers, statuses,
 * roles and a requirement. Fall 2027 isn't added yet.
 */
async function world({ state = "everyone" as State } = {}) {
  const clock = await load("@root/server/clock.ts");
  const at = (instant: string) => clock.pinClock(new Date(instant));
  at(APRIL);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq, and } = await load("drizzle-orm");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0];
  const sql = async (text: string, values: unknown[] = []) =>
    (await t.client.query(text, values)).rows as any[];

  for (const name of [
    "chapter-setup",
    "roster",
    "remove-members",
    "groups-and-positions",
    "roles-and-grants",
    "graduation-order",
  ]) {
    await insert(s.featureSwitches, {
      name,
      state: "everyone",
      changedAt: clock.now(),
    });
  }
  await insert(s.featureSwitches, {
    name: "start-a-term",
    state: "off",
    changedAt: clock.now(),
  });
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  const person = (name: string, extra: object = {}) => {
    const [firstName, lastName] = name.split(" ");
    return insert(s.members, {
      firstName,
      lastName,
      email: `${firstName!.toLowerCase()}@example.test`,
      ...extra,
    });
  };
  const admin = await person("Ada Admin");
  await insert(s.admins, { memberId: admin.id });
  const actor = { memberId: admin.id };
  const term = (
    name: string,
    startsOn: string,
    endsOn: string,
    isCurrent = false,
  ) =>
    insert(s.terms, {
      name,
      startsOn,
      requirementsStartOn: startsOn,
      endsOn,
      isCurrent,
    });
  const older = await term("Fall 2026", "2026-08-24", "2026-12-18");
  const spring = await term("Spring 2027", "2027-01-19", "2027-05-14", true);

  const type = (name: string, graduationPlace: number) =>
    insert(s.accountTypes, { name, graduationPlace });
  const pledge = await type("Pledge", 1);
  const active = await type("Active", 2);
  const alumni = await type("Alumni", 3);
  const status = (memberId: string, termId: string, accountTypeId: string) =>
    insert(s.memberAccountTypes, { memberId, termId, accountTypeId });

  const board = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const service = await insert(s.groups, { name: "Service" });
  const position = (groupId: string, name: string) =>
    insert(s.positions, { groupId, name });
  const president = await position(board.id, "President");
  const treasurer = await position(board.id, "Treasurer");
  const chair = await position(service.id, "Service Chair");
  const historian = await position(service.id, "Historian");
  const webmaster = await position(service.id, "Webmaster");
  const hold = (positionId: string, memberId: string, termId = spring.id) =>
    insert(s.positionHolders, { positionId, memberId, termId });

  const ana = await person("Ana Alvarez");
  const ben = await person("Ben Baker");
  const cal = await person("Cal Chen");
  const diego = await person("Diego Flores");
  const gone = await person("Gone Gray", {
    removedAt: new Date("2027-03-01T20:00:00Z"),
  });
  const deleted = await person("Dee Deleted", {
    removedAt: new Date("2027-03-01T20:00:00Z"),
    deletedAt: new Date("2027-03-01T20:00:00Z"),
    email: null,
  });
  for (const [m, t2] of [
    [ana, active],
    [ben, active],
    [cal, alumni],
    [diego, active],
    [gone, active],
    [deleted, active],
  ]) {
    await status(m.id, spring.id, t2.id);
  }
  await hold(president.id, ana.id);
  await hold(treasurer.id, ben.id);
  await hold(chair.id, cal.id);
  await hold(historian.id, diego.id);
  await hold(webmaster.id, gone.id);
  await hold(webmaster.id, deleted.id);

  // Every database already has some starter roles, "Event organiser" among
  // them, so that one is used as it is.
  const role = async (name: string) => {
    const [made] = await sql("select id from roles where name = $1", [name]);
    if (made) return made as { id: string };
    const r = await insert(s.roles, { name });
    await insert(s.rolePermissions, {
      roleId: r.id,
      permission: "view-reports",
    });
    return r;
  };
  const grant = async (name: string, to: object) =>
    insert(s.grants, {
      roleId: (await role(name)).id,
      termId: spring.id,
      ...to,
    });
  const boardGrant = await grant("Event organiser", { groupId: board.id });
  const positionGrant = await grant("Leads", { positionId: president.id });
  const typeGrant = await grant("Member things", { accountTypeId: active.id });
  const personGrant = await grant("Helper", { memberId: ana.id });
  const goneGrant = await grant("Past helper", { memberId: gone.id });

  const requirement = async (name: string, termId: string, amount: number) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind: "hours",
    });
    await insert(s.requirementTerms, { requirementId: r.id, termId });
    await insert(s.requirementTargets, {
      requirementId: r.id,
      termId,
      accountTypeId: active.id,
      amount,
    });
    return r;
  };
  const serviceHours = await requirement("Service hours", spring.id, 1200);
  await requirement("Old hours", older.id, 60);

  const terms = await load("@root/server/actions/terms.ts");
  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };
  const switches = await load("@root/server/actions/feature-switches.ts");
  /** What the question asked before turning the switch on would name. */
  const shown = async () => {
    const { termsAtSwitchOn } = await load("@root/server/term-start.ts");
    return termsAtSwitchOn(db);
  };
  /** The answer that leaves every tick box as it starts. */
  const agreed = (
    list: { id: string; what: string; ticked: boolean }[],
  ): { carry: string[]; leave: string[] } => {
    const boxes = list.filter((x) => x.what === "choose");
    return {
      carry: boxes.filter((x) => x.ticked).map((x) => x.id),
      leave: boxes.filter((x) => !x.ticked).map((x) => x.id),
    };
  };
  /** What the question says of one term. */
  const shownFor = async (termId: string) =>
    (await shown()).find((x: any) => x.id === termId);
  const saveSwitch = (input: object) =>
    switches.saveSwitchAsSystemAdmin(db, { name: "start-a-term", ...input });
  /** Changes the switch as its page does, saying yes to the terms it names. */
  const switchTo = async (next: State) => {
    await ok(
      saveSwitch({
        state: next,
        ...(next === "some" && { memberIds: [admin.id] }),
        ...(next === "everyone" && { terms: agreed(await shown()) }),
      }),
    );
  };
  const switchState = async () =>
    (
      await sql("select state from feature_switch where name = 'start-a-term'")
    )[0]?.state as State;
  /** The entries for changes to switches, oldest first. */
  const switchAudit = async (): Promise<string[]> =>
    (
      await sql(
        "select summary from audit_log where action = 'feature-switches.change' order by at",
      )
    ).map((r) => r.summary as string);
  if (state === "everyone") await switchTo("everyone");
  const currentId = async (): Promise<string | undefined> =>
    (await sql("select id from terms where is_current"))[0]?.id;

  /** Adds a term through the action, as the Terms screen does. */
  const create = async (
    name = "Fall 2027",
    startsOn = STARTS,
    endsOn = ENDS,
    starts?: boolean,
  ) =>
    (
      await ok(
        terms.createTerm(db, actor, {
          name,
          startsOn,
          requirementsStartOn: startsOn,
          endsOn,
          starts,
        }),
      )
    ).id as string;
  const markCurrent = async (termId: string, starts?: boolean) =>
    ok(
      terms.updateTerm(db, actor, {
        termId,
        isCurrent: true,
        replaces: await currentId(),
        starts,
      }),
    );
  const dates = (
    termId: string,
    startsOn: string,
    endsOn: string,
    starts?: boolean,
  ) =>
    ok(
      terms.changeTermDates(db, actor, {
        termId,
        startsOn,
        requirementsStartOn: startsOn,
        endsOn,
        confirmed: true,
        starts,
      }),
    );

  const job = async (termId: string) => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(handlers["term-start"], 'handlers["term-start"]').toBeDefined();
    await handlers["term-start"]({
      payload: { termId },
      step: async (_name: string, fn: () => Promise<void>) => fn(),
      db,
    });
  };
  const daily = async () => {
    const { startDueTerms } = await load("@root/server/term-start.ts");
    await startDueTerms({ db, qstash: createFakeQstash() });
  };
  /** When each job to start this term is due. */
  const jobsFor = async (termId: string) =>
    (
      await sql(
        "select run_at from scheduled_job where kind = 'term-start' and payload->>'termId' = $1",
        [termId],
      )
    ).map((r) => new Date(r.run_at).toISOString());

  const named = "m.first_name || ' ' || m.last_name";
  const list = async (text: string, termId: string) =>
    (await sql(text, [termId])).map((r) => r.line as string).sort();
  /** Everything a term holds that starting one can copy. */
  const records = async (termId: string) => ({
    statuses: await list(
      `select ${named} || ': ' || a.name as line from member_account_types x
         join members m on m.id = x.member_id
         join account_types a on a.id = x.account_type_id where x.term_id = $1`,
      termId,
    ),
    holders: await list(
      `select p.name || ': ' || ${named} as line from position_holders x
         join members m on m.id = x.member_id
         join positions p on p.id = x.position_id where x.term_id = $1`,
      termId,
    ),
    grants: await list(
      `select r.name || ': ' || coalesce(g.name, p.name, a.name, ${named}) as line
         from grants x join roles r on r.id = x.role_id
         left join groups g on g.id = x.group_id
         left join positions p on p.id = x.position_id
         left join account_types a on a.id = x.account_type_id
         left join members m on m.id = x.member_id where x.term_id = $1`,
      termId,
    ),
    requirements: await list(
      `select r.name || coalesce(' / ' || a.name || ' ' || t.amount, '') as line
         from requirement_terms x
         join requirements r on r.id = x.requirement_id
         left join requirement_targets t
           on t.requirement_id = x.requirement_id and t.term_id = x.term_id
         left join account_types a on a.id = t.account_type_id
        where x.term_id = $1`,
      termId,
    ),
  });
  const startRow = async (termId: string) =>
    (await db.select().from(s.termStarts)).find(
      (r: any) => r.termId === termId,
    ) as any;
  /** Settled as left alone, for this reason. */
  const expectLeft = async (termId: string, because: string) => {
    const row = await startRow(termId);
    expect(row.leftAloneBecause).toBe(because);
    expect(row.settledAt).not.toBeNull();
  };
  /** Settled as one HQ carries. */
  const expectToCarry = async (termId: string) => {
    const row = await startRow(termId);
    expect(row.leftAloneBecause).toBeNull();
    expect(row.settledAt).not.toBeNull();
  };
  const hqAudit = async (): Promise<string[]> =>
    (await sql("select summary from audit_log where actor_kind = 'hq'")).map(
      (r) => r.summary as string,
    );
  const isCurrent = async (termId: string) => (await currentId()) === termId;

  /** Nothing of last term's has reached this one, and HQ says nothing. */
  const expectNothingCopied = async (termId: string) => {
    expect(await records(termId)).toEqual({
      statuses: [],
      holders: [],
      grants: [],
      requirements: [],
    });
    const row = await startRow(termId);
    expect(row?.carriedAt ?? null).toBeNull();
    expect(row?.requirementsCarriedAt ?? null).toBeNull();
    expect(await hqAudit()).toEqual([]);
  };
  const choose = (termId: string, target: object, carry: boolean) =>
    insert(s.termStartChoices, { termId, ...target, carry });

  return {
    ...t,
    s,
    eq,
    and,
    at,
    sql,
    insert,
    person,
    admin,
    actor,
    switchTo,
    switchState,
    switchAudit,
    shown,
    shownFor,
    agreed,
    saveSwitch,
    older,
    spring,
    pledge,
    active,
    alumni,
    status,
    president,
    treasurer,
    chair,
    historian,
    webmaster,
    hold,
    ana,
    ben,
    cal,
    diego,
    gone,
    boardGrant,
    positionGrant,
    typeGrant,
    personGrant,
    goneGrant,
    requirement,
    serviceHours,
    terms,
    ok,
    create,
    markCurrent,
    dates,
    job,
    daily,
    jobsFor,
    records,
    startRow,
    expectLeft,
    expectToCarry,
    hqAudit,
    isCurrent,
    expectNothingCopied,
    choose,
  };
}

/** What Fall 2027 starts with when nobody has chosen anything. */
const STARTING = {
  statuses: [
    "Ana Alvarez: Active",
    "Ben Baker: Active",
    "Cal Chen: Alumni",
    "Diego Flores: Active",
  ],
  holders: [
    "Historian: Diego Flores",
    "President: Ana Alvarez",
    "Treasurer: Ben Baker",
  ],
  grants: [
    "Event organiser: Executive Board",
    "Leads: President",
    "Member things: Active",
  ],
  requirements: ["Service hours / Active 1200"],
};

/** A world with Fall 2027 added in April, and the clock at the night before. */
async function due() {
  const w = await world();
  const fall = await w.create();
  w.at(NIGHT_BEFORE);
  return { ...w, fall };
}

describe("The switch", () => {
  it("Confirm start-a-term is in the fixed list of feature switches", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: any) => f.name)).toContain("start-a-term");
  });

  for (const state of ["off", "some"] as const) {
    it(`Confirm with the switch ${state === "off" ? "off" : "on for some people only"}, adding a term, changing its dates, the job and the daily check start nothing`, async () => {
      const w = await world();
      const added = await w.create();
      expect(await w.startRow(added)).toBeDefined();
      await w.switchTo(state);
      w.at(NIGHT_BEFORE);
      await w.job(added);
      w.at(MID_TERM);
      await w.daily();
      await w.dates(added, STARTS, "2027-12-18");
      await w.expectNothingCopied(added);

      const second = await w.create("Spring 2028", "2028-01-18", "2028-05-12");
      expect(await w.startRow(second)).toBeUndefined();
      expect(await w.jobsFor(second)).toEqual([]);
      await w.expectNothingCopied(second);
    });
  }

  it("Confirm a term that began while the switch was off doesn't start when it's turned on again mid-term", async () => {
    const w = await world();
    const fall = await w.create();
    await w.switchTo("off");
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    w.at(FIRST_DAY);
    await w.daily();
    w.at(MID_TERM);
    await w.switchTo("everyone");
    await w.job(fall);
    await w.daily();
    await w.dates(fall, STARTS, "2027-12-18");
    await w.markCurrent(fall);
    await w.expectNothingCopied(fall);
    await w.expectLeft(fall, "began-while-off");

    // Nor once its dates are moved ahead again.
    await w.dates(fall, "2027-10-01", ENDS);
    w.at("2027-09-30T23:45:00-07:00");
    await w.job(fall);
    w.at("2027-10-15T12:00:00-07:00");
    await w.daily();
    await w.expectLeft(fall, "began-while-off");
    await w.expectNothingCopied(fall);
  });
});

describe("Which terms HQ starts", () => {
  const made = {
    added: async (w: any) => (await w.create()) as string,
    "given new dates": async (w: any) => {
      const t = await w.insert(w.s.terms, {
        name: "Fall 2027",
        startsOn: "2027-09-01",
        requirementsStartOn: "2027-09-01",
        endsOn: ENDS,
      });
      await w.dates(t.id, STARTS, ENDS);
      return t.id as string;
    },
    "made current": async (w: any) => {
      const t = await w.insert(w.s.terms, {
        name: "Fall 2027",
        startsOn: STARTS,
        requirementsStartOn: STARTS,
        endsOn: ENDS,
      });
      w.at(BREAK);
      await w.markCurrent(t.id);
      return t.id as string;
    },
  };
  const AUGUST = "2027-08-01T12:00:00-07:00";

  /** It stays left alone, whatever is done to it and the switch afterwards. */
  const staysAlone = async (w: any, fall: string) => {
    await w.expectLeft(fall, "under-way");
    const left = (await w.startRow(fall)).settledAt;
    await w.dates(fall, STARTS, "2027-12-18");
    await w.markCurrent(w.spring.id);
    await w.markCurrent(fall);
    await w.switchTo("off");
    await w.switchTo("everyone");
    await w.job(fall);
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    w.at(MID_TERM);
    await w.daily();
    await w.expectLeft(fall, "under-way");
    expect((await w.startRow(fall)).settledAt).toEqual(left);
    await w.expectNothingCopied(fall);
  };

  for (const how of ["added", "given new dates"] as const) {
    it(`Confirm a term ${how} while the switch was off, still ahead and empty, is carried once it's turned on`, async () => {
      const w = await world({ state: "off" });
      const fall = await made[how](w);
      w.at(AUGUST);
      await w.switchTo("everyone");
      await w.expectToCarry(fall);
      expect(await w.jobsFor(fall)).toEqual(["2027-08-23T06:45:00.000Z"]);
      w.at(NIGHT_BEFORE);
      await w.job(fall);
      expect(await w.records(fall)).toEqual(STARTING);
    });
  }

  it("Confirm a term marked current while the switch was off is left alone for good", async () => {
    const w = await world({ state: "off" });
    const fall = await made["made current"](w);
    w.at(AUGUST);
    await w.switchTo("everyone");
    await staysAlone(w, fall);
  });

  for (const [how, make] of Object.entries(made)) {
    it(`Confirm a term ${how} while the switch was off is left alone for good once it has begun before the switch is turned on`, async () => {
      const w = await world({ state: "off" });
      const fall = await make(w);
      w.at(MID_TERM);
      await w.switchTo("everyone");
      await staysAlone(w, fall);
    });
  }

  it("Confirm a term with no record is never touched, even with the switch on", async () => {
    const w = await world({ state: "off" });
    const fall = await w.create();
    await w.sql(
      "update feature_switch set state = 'everyone' where name = 'start-a-term'",
    );
    await w.dates(fall, STARTS, "2027-12-18");
    await w.markCurrent(fall);
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    w.at(MID_TERM);
    await w.daily();
    expect(await w.startRow(fall)).toBeUndefined();
    await w.expectNothingCopied(fall);
  });

  it("Confirm a term set up by hand, with a term before it, is never carried over", async () => {
    const w = await world();
    await w.db.delete(w.s.memberAccountTypes);
    await w.status(w.ana.id, w.older.id, w.active.id);
    await w.hold(w.president.id, w.ben.id, w.older.id);
    const before = await w.records(w.spring.id);

    await w.daily();
    await w.job(w.spring.id);
    await w.dates(w.spring.id, "2027-01-19", "2027-05-15");
    await w.markCurrent(w.older.id);
    await w.markCurrent(w.spring.id);
    await w.daily();

    expect(await w.records(w.spring.id)).toEqual(before);
    await w.expectLeft(w.spring.id, "under-way");
    expect(await w.hqAudit()).toEqual([]);
  });

  it("Confirm a term already over and a term before every other one are never started", async () => {
    const w = await world();
    const over = await w.create("Winter 2026", "2026-12-21", "2027-01-15");
    const first = await w.create("Fall 2028", "2028-08-28", "2028-12-15");
    const earliest = await w.create("Spring 2020", "2020-01-10", "2020-05-10");
    // One that does qualify, to show the rows are being made.
    expect(await w.startRow(first)).toBeDefined();
    for (const id of [over, earliest]) {
      expect(await w.startRow(id)).toBeUndefined();
      expect(await w.jobsFor(id)).toEqual([]);
      await w.expectNothingCopied(id);
    }
  });

  it("Confirm the first term a chapter adds is never started", async () => {
    const w = await world();
    for (const table of [
      "grants",
      "position_holders",
      "requirement_targets",
      "requirement_terms",
      "member_account_types",
      "terms",
    ]) {
      await w.sql(`delete from ${table}`);
    }
    const only = await w.create();
    expect(await w.startRow(only)).toBeUndefined();
    expect(await w.jobsFor(only)).toEqual([]);

    // Not even once it has a term before it.
    const before = await w.create("Spring 2027", "2027-01-19", "2027-05-14");
    await w.dates(only, "2027-08-30", ENDS);
    await w.markCurrent(before);
    await w.markCurrent(only);
    w.at(MID_TERM);
    await w.job(only);
    await w.daily();
    expect(await w.startRow(only)).toBeUndefined();
  });
});

const JANUARY = "2027-01-10T12:00:00-08:00";
const SPRING_EVE = "2027-01-18T23:45:00-08:00";

/**
 * Before Spring 2027 begins, with the switch still off: Spring has nobody in it
 * and isn't current, and Fall 2026, which is over, has one status.
 */
async function beforeSpring(at = JANUARY) {
  const w = await world({ state: "off" });
  w.at(at);
  for (const table of ["grants", "position_holders", "member_account_types"]) {
    await w.sql(`delete from ${table} where term_id = $1`, [w.spring.id]);
  }
  await w.sql("update terms set is_current = false where id = $1", [
    w.spring.id,
  ]);
  await w.sql("update terms set is_current = true where id = $1", [w.older.id]);
  await w.status(w.ana.id, w.older.id, w.active.id);
  return w;
}

/** An empty Fall 2027 added by hand, with the switch still off. */
async function emptyFall() {
  const w = await world({ state: "off" });
  const fall = (
    await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: STARTS,
      requirementsStartOn: STARTS,
      endsOn: ENDS,
    })
  ).id as string;
  return { ...w, fall };
}

/** The same, with an empty Spring 2028 after it. */
async function twoAhead() {
  const w = await emptyFall();
  const later = (
    await w.insert(w.s.terms, {
      name: "Spring 2028",
      startsOn: "2028-01-18",
      requirementsStartOn: "2028-01-18",
      endsOn: "2028-05-12",
    })
  ).id as string;
  return { ...w, later };
}

describe("Turning the switch on", () => {
  it("Confirm each term that isn't over is listed, soonest first, with a tick box only where there's something to choose", async () => {
    const w = await twoAhead();
    const list = await w.shown();
    expect(list).toHaveLength(3);
    expect(list).toMatchObject([
      {
        id: w.spring.id,
        name: "Spring 2027",
        what: "leave",
        because: "under-way",
      },
      {
        id: w.fall,
        name: "Fall 2027",
        startsOn: STARTS,
        from: "Spring 2027",
        what: "choose",
        because: null,
        settledOn: null,
        ticked: true,
        daysAway: 144,
        people: 0,
        statuses: 0,
      },
      {
        id: w.later,
        name: "Spring 2028",
        from: "Fall 2027",
        what: "choose",
        ticked: true,
      },
    ]);
  });

  it("Confirm a term's row counts who is already named in it and the statuses already set", async () => {
    const w = await emptyFall();
    await w.hold(w.president.id, w.diego.id, w.fall);
    await w.hold(w.treasurer.id, w.cal.id, w.fall);
    await w.status(w.ben.id, w.fall, w.pledge.id);
    expect(await w.shownFor(w.fall)).toMatchObject({
      people: 2,
      statuses: 1,
      what: "choose",
      ticked: true,
    });
  });

  it("Confirm a ticked term is carried, an unticked one is left alone, and the ticks can be given in any order", async () => {
    const w = await twoAhead();
    await w.ok(
      w.saveSwitch({
        state: "everyone",
        terms: { carry: [w.later, w.fall], leave: [] },
      }),
    );
    await w.expectToCarry(w.fall);
    await w.expectToCarry(w.later);
    await w.expectLeft(w.spring.id, "under-way");
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);
    expect(await w.records(w.fall)).toEqual(STARTING);

    const u = await twoAhead();
    await u.ok(
      u.saveSwitch({
        state: "everyone",
        terms: { carry: [], leave: [u.later, u.fall] },
      }),
    );
    await u.expectLeft(u.fall, "chosen");
    await u.expectLeft(u.later, "chosen");
    u.at(NIGHT_BEFORE);
    await u.job(u.fall);
    await u.expectNothingCopied(u.fall);
  });

  const named = {
    "an officer": (w: any) => w.hold(w.president.id, w.ana.id),
    "a status": (w: any) => w.status(w.ana.id, w.spring.id, w.active.id),
    "a given role": (w: any) =>
      w.insert(w.s.grants, {
        roleId: w.boardGrant.roleId,
        termId: w.spring.id,
        positionId: w.president.id,
      }),
  };

  for (const [what, add] of Object.entries(named)) {
    it(`Confirm a term not begun with ${what} already in it still has a ticked box`, async () => {
      const w = await beforeSpring();
      await add(w);
      expect(await w.shownFor(w.spring.id)).toMatchObject({
        what: "choose",
        ticked: true,
      });
    });
  }

  it("Confirm a term starting in 3 days is unticked to start, and untouched unless it's ticked", async () => {
    const w = await beforeSpring("2027-01-16T12:00:00-08:00");
    expect(await w.shownFor(w.spring.id)).toMatchObject({
      what: "choose",
      ticked: false,
      daysAway: 3,
    });
    await w.switchTo("everyone");
    await w.expectLeft(w.spring.id, "chosen");
    w.at(SPRING_EVE);
    await w.job(w.spring.id);
    w.at("2027-02-01T12:00:00-08:00");
    await w.daily();
    expect((await w.records(w.spring.id)).statuses).toEqual([]);
    expect(await w.hqAudit()).toEqual([]);

    const ticked = await beforeSpring("2027-01-16T12:00:00-08:00");
    await ticked.ok(
      ticked.saveSwitch({
        state: "everyone",
        terms: { carry: [ticked.spring.id], leave: [] },
      }),
    );
    ticked.at(SPRING_EVE);
    await ticked.job(ticked.spring.id);
    expect((await ticked.records(ticked.spring.id)).statuses).toEqual([
      "Ana Alvarez: Active",
    ]);
  });

  it("Confirm a term starting in 7 days is unticked to start, and one starting in 8 is ticked", async () => {
    const w = await beforeSpring("2027-01-11T12:00:00-08:00");
    expect(await w.shownFor(w.spring.id)).toMatchObject({
      ticked: true,
      daysAway: 8,
    });
    w.at("2027-01-12T12:00:00-08:00");
    expect(await w.shownFor(w.spring.id)).toMatchObject({
      ticked: false,
      daysAway: 7,
    });
  });

  /** Someone testing the feature looked the term over before it was on. */
  const review = (w: any, termId: string, fromId: string) =>
    w.insert(w.s.termStarts, {
      termId,
      reviewedFromTermId: fromId,
      reviewedAt: new Date("2027-01-15T20:00:00Z"),
      reviewedByMemberId: w.admin.id,
    });

  it("Confirm a term starting within 7 days that has been reviewed is ticked to start", async () => {
    const w = await beforeSpring("2027-01-16T12:00:00-08:00");
    await review(w, w.spring.id, w.older.id);
    expect(await w.shownFor(w.spring.id)).toMatchObject({
      what: "choose",
      ticked: true,
      daysAway: 3,
    });
    await w.switchTo("everyone");
    await w.expectToCarry(w.spring.id);
  });

  it("Confirm a term that was reviewed but never settled isn't started", async () => {
    const w = await emptyFall();
    await review(w, w.fall, w.spring.id);
    await w.sql(
      "update feature_switch set state = 'everyone' where name = 'start-a-term'",
    );
    await w.dates(w.fall, STARTS, "2027-12-18");
    await w.markCurrent(w.fall);
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);
    w.at(MID_TERM);
    await w.daily();
    expect((await w.startRow(w.fall)).settledAt).toBeNull();
    await w.expectNothingCopied(w.fall);
  });

  const cannot = {
    "has begun": async (w: any) => {
      w.at(APRIL);
    },
    "is marked current": async (w: any) => {
      await w.sql("update terms set is_current = false where id = $1", [
        w.older.id,
      ]);
      await w.sql("update terms set is_current = true where id = $1", [
        w.spring.id,
      ]);
    },
  };

  for (const [why, arrange] of Object.entries(cannot)) {
    it(`Confirm a term that ${why} can't be ticked, and is left alone`, async () => {
      const w = await beforeSpring();
      await arrange(w);
      expect(await w.shownFor(w.spring.id)).toMatchObject({
        what: "leave",
        because: "under-way",
      });
      const result = await w.saveSwitch({
        state: "everyone",
        terms: { carry: [w.spring.id], leave: [] },
      });
      expect(result.ok).toBe(false);
      expect(result.fieldErrors?.terms).toBeTruthy();
      expect(await w.switchState()).toBe("off");

      await w.switchTo("everyone");
      await w.expectLeft(w.spring.id, "under-way");
    });
  }

  it("Confirm a term left unticked stays left alone after it's moved, marked current, filled and emptied, and the switch turned off and on again", async () => {
    const w = await emptyFall();
    await w.ok(
      w.saveSwitch({
        state: "everyone",
        terms: { carry: [], leave: [w.fall] },
      }),
    );
    const left = (await w.startRow(w.fall)).settledAt;

    await w.dates(w.fall, "2027-08-30", ENDS);
    await w.markCurrent(w.fall);
    await w.markCurrent(w.spring.id);
    await w.hold(w.president.id, w.ana.id, w.fall);
    await w.sql("delete from position_holders where term_id = $1", [w.fall]);
    await w.switchTo("off");
    expect(await w.shownFor(w.fall)).toMatchObject({
      what: "leave",
      because: "chosen",
      settledOn: "2027-04-01",
    });
    const result = await w.saveSwitch({
      state: "everyone",
      terms: { carry: [w.fall], leave: [] },
    });
    expect(result.ok).toBe(false);
    await w.ok(w.saveSwitch({ state: "everyone" }));

    w.at("2027-08-29T23:45:00-07:00");
    await w.job(w.fall);
    w.at(MID_TERM);
    await w.daily();
    await w.expectLeft(w.fall, "chosen");
    expect((await w.startRow(w.fall)).settledAt).toEqual(left);
    await w.expectNothingCopied(w.fall);
  });

  it("Confirm a term that was to be carried is still to be carried after off and on again, with no question", async () => {
    const w = await emptyFall();
    await w.switchTo("everyone");
    await w.switchTo("off");
    expect(await w.shownFor(w.fall)).toMatchObject({
      what: "carry",
      because: null,
      settledOn: "2027-04-01",
    });
    await w.ok(w.saveSwitch({ state: "everyone" }));
    await w.expectToCarry(w.fall);
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);
    expect(await w.records(w.fall)).toEqual(STARTING);
  });

  it("Confirm once anything has been settled, a term added while the switch was off is carried with no question when it goes back on", async () => {
    const w = await world();
    await w.switchTo("off");
    const fall = await w.create();
    w.at("2027-08-20T12:00:00-07:00");
    expect(await w.shownFor(fall)).toMatchObject({ what: "carry" });
    await w.ok(w.saveSwitch({ state: "everyone" }));
    await w.expectToCarry(fall);
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    expect(await w.records(fall)).toEqual(STARTING);
  });

  it("Confirm a term added while the switch was off that is current or has begun by then is left alone", async () => {
    const current = await world();
    await current.switchTo("off");
    const marked = await current.create();
    await current.markCurrent(marked);
    await current.ok(current.saveSwitch({ state: "everyone" }));
    await current.expectLeft(marked, "under-way");

    const begun = await world();
    await begun.switchTo("off");
    const fall = await begun.create();
    begun.at(MID_TERM);
    await begun.ok(begun.saveSwitch({ state: "everyone" }));
    await begun.job(fall);
    await begun.daily();
    await begun.expectNothingCopied(fall);
  });

  it("Confirm a term added while the switch is on is carried, with no question", async () => {
    const w = await world();
    const fall = await w.create();
    await w.expectToCarry(fall);
    expect(await w.shownFor(fall)).toMatchObject({ what: "carry" });
  });

  /** The switch still off, and Fall 2027 the only term there is. */
  const onlyTerm = async () => {
    const w = await world({ state: "off" });
    for (const table of [
      "grants",
      "position_holders",
      "requirement_targets",
      "requirement_terms",
      "member_account_types",
      "terms",
    ]) {
      await w.sql(`delete from ${table}`);
    }
    const only = (
      await w.insert(w.s.terms, {
        name: "Fall 2027",
        startsOn: STARTS,
        requirementsStartOn: STARTS,
        endsOn: ENDS,
      })
    ).id as string;
    return { ...w, only };
  };

  it("Confirm the first term of all has a tick box saying there is nothing to carry over yet, and the switch waits for an answer to it", async () => {
    const w = await onlyTerm();
    expect(await w.shown()).toMatchObject([
      {
        id: w.only,
        from: null,
        what: "choose",
        because: null,
        nothingYet: "first",
        ticked: true,
      },
    ]);

    const result = await w.saveSwitch({ state: "everyone" });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(result.fieldErrors.terms).toBeTruthy();
    expect(await w.switchState()).toBe("off");
    expect(await w.startRow(w.only)).toBeUndefined();
  });

  it("Confirm a ticked term with still nothing to copy on its night is left alone then, and no sooner", async () => {
    const w = await onlyTerm();
    await w.switchTo("everyone");
    await w.expectToCarry(w.only);

    w.at(NIGHT_BEFORE);
    await w.job(w.only);
    await w.expectLeft(w.only, "first");
    await w.expectNothingCopied(w.only);
    await w.switchTo("off");
    expect(await w.shownFor(w.only)).toMatchObject({
      what: "leave",
      because: "first",
    });
  });

  it("Confirm a term with nothing to carry over yet that is unticked is left alone as chosen", async () => {
    const w = await onlyTerm();
    await w.ok(
      w.saveSwitch({
        state: "everyone",
        terms: { carry: [], leave: [w.only] },
      }),
    );
    await w.expectLeft(w.only, "chosen");
  });

  it("Confirm a term with nothing to carry over yet that starts within 7 days is unticked to start", async () => {
    const w = await onlyTerm();
    w.at("2027-08-16T12:00:00-07:00");
    expect(await w.shownFor(w.only)).toMatchObject({
      what: "choose",
      nothingYet: "first",
      daysAway: 7,
      ticked: false,
    });
  });

  it("Confirm a term with nothing to carry over yet has no tick box the next time, and still isn't left alone", async () => {
    const w = await onlyTerm();
    await w.switchTo("everyone");
    await w.switchTo("off");
    expect(await w.shownFor(w.only)).toMatchObject({
      what: "carry",
      because: null,
      nothingYet: "first",
    });
    await w.ok(w.saveSwitch({ state: "everyone" }));
    await w.expectToCarry(w.only);
  });

  it("Confirm a term before it that is set up by hand and begins is carried over after all", async () => {
    const w = await onlyTerm();
    await w.switchTo("everyone");
    const spring = (
      await w.insert(w.s.terms, {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        requirementsStartOn: "2027-01-19",
        endsOn: "2027-05-14",
      })
    ).id as string;
    await w.status(w.ana.id, spring, w.active.id);
    await w.hold(w.president.id, w.ana.id, spring);

    w.at(NIGHT_BEFORE);
    await w.job(w.only);

    expect(await w.records(w.only)).toEqual({
      statuses: ["Ana Alvarez: Active"],
      holders: ["President: Ana Alvarez"],
      grants: [],
      requirements: [],
    });
    expect((await w.startRow(w.only)).carriedAt).not.toBeNull();
  });

  it("Confirm two Treasurers already named are kept and no one is added beside them, while everything else is carried", async () => {
    const w = await emptyFall();
    await w.hold(w.treasurer.id, w.diego.id, w.fall);
    await w.hold(w.treasurer.id, w.cal.id, w.fall);
    await w.switchTo("everyone");
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);

    expect(await w.records(w.fall)).toEqual({
      ...STARTING,
      holders: [
        "Historian: Diego Flores",
        "President: Ana Alvarez",
        "Treasurer: Cal Chen",
        "Treasurer: Diego Flores",
      ],
    });
  });

  it("Confirm someone assigned in a term to be carried stays as named, and nothing they did is undone", async () => {
    const w = await emptyFall();
    await w.switchTo("everyone");
    await w.hold(w.president.id, w.diego.id, w.fall);
    await w.status(w.ben.id, w.fall, w.pledge.id);
    await w.insert(w.s.grants, {
      roleId: w.personGrant.roleId,
      termId: w.fall,
      positionId: w.historian.id,
    });
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);

    expect(await w.records(w.fall)).toEqual({
      statuses: [
        "Ana Alvarez: Active",
        "Ben Baker: Pledge",
        "Cal Chen: Alumni",
        "Diego Flores: Active",
      ],
      holders: [
        "Historian: Diego Flores",
        "President: Diego Flores",
        "Treasurer: Ben Baker",
      ],
      grants: [...STARTING.grants, "Helper: Historian"].sort(),
      requirements: STARTING.requirements,
    });
  });

  it("Confirm the switch isn't turned on unless the answer names exactly the terms with a tick box", async () => {
    const w = await emptyFall();
    const before = w.agreed(await w.shown());
    const refused = async (input: object) => {
      const result = await w.saveSwitch({ state: "everyone", ...input });
      expect(result.ok, JSON.stringify(result)).toBe(false);
      expect(result.fieldErrors?.terms).toBeTruthy();
      expect(await w.switchState()).toBe("off");
      expect(await w.startRow(w.fall)).toBeUndefined();
      expect(await w.startRow(w.spring.id)).toBeUndefined();
      expect(await w.switchAudit()).toEqual([]);
    };

    await refused({});
    await refused({ terms: { carry: [], leave: [] } });
    await refused({ terms: { carry: [w.fall], leave: [w.fall] } });
    await refused({ terms: { carry: [w.fall], leave: [w.spring.id] } });
    await w.insert(w.s.terms, {
      name: "Spring 2028",
      startsOn: "2028-01-18",
      requirementsStartOn: "2028-01-18",
      endsOn: "2028-05-12",
    });
    await refused({ terms: before });

    await w.switchTo("everyone");
    expect(await w.switchState()).toBe("everyone");
  });

  it("Confirm an admin who may change switches is asked the same", async () => {
    const w = await emptyFall();
    await w.insert(w.s.systemGrants, {
      memberId: w.admin.id,
      permission: "change-feature-switches",
    });
    const { saveSwitch } = await load(
      "@root/server/actions/feature-switches.ts",
    );
    const input = { name: "start-a-term", state: "everyone" };
    const without = await saveSwitch(w.db, w.actor, input);
    expect(without.ok).toBe(false);
    expect(without.fieldErrors?.terms).toBeTruthy();
    await w.ok(
      saveSwitch(w.db, w.actor, {
        ...input,
        terms: w.agreed(await w.shown()),
      }),
    );
    expect(await w.switchState()).toBe("everyone");
    await w.expectToCarry(w.fall);
  });

  it("Confirm with no term to tick, it's turned on without an answer", async () => {
    const underWay = await world({ state: "off" });
    await underWay.ok(underWay.saveSwitch({ state: "everyone" }));
    expect(await underWay.switchState()).toBe("everyone");

    const none = await world({ state: "off" });
    none.at(BREAK);
    expect(await none.shown()).toEqual([]);
    await none.ok(none.saveSwitch({ state: "everyone" }));
    expect(await none.switchState()).toBe("everyone");
  });

  it("Confirm turning it on writes one entry in the record of changes, naming the terms it carries over", async () => {
    const on = "Turned Start a new term on for everyone";

    const both = await twoAhead();
    await both.switchTo("everyone");
    expect(await both.switchAudit()).toEqual([
      `${on}, carrying over Fall 2027 and Spring 2028`,
    ]);

    const one = await twoAhead();
    await one.ok(
      one.saveSwitch({
        state: "everyone",
        terms: { carry: [one.fall], leave: [one.later] },
      }),
    );
    expect(await one.switchAudit()).toEqual([
      `${on}, carrying over Fall 2027 and leaving Spring 2028 as it is`,
    ]);

    const none = await emptyFall();
    await none.ok(
      none.saveSwitch({
        state: "everyone",
        terms: { carry: [], leave: [none.fall] },
      }),
    );
    expect(await none.switchAudit()).toEqual([`${on}, carrying over no terms`]);

    const settled = await world();
    expect(await settled.switchAudit()).toEqual([on]);
  });

  it("Confirm the developers' command won't turn it on for everyone, and still sets it off or for some", async () => {
    const w = await emptyFall();
    const { changeSwitch } = await load("@root/server/features/command.ts");
    await expect(
      changeSwitch(w.db, "start-a-term", "everyone", []),
    ).rejects.toThrow();
    expect(await w.switchState()).toBe("off");
    expect(await w.startRow(w.fall)).toBeUndefined();
    expect(await w.switchAudit()).toEqual([]);

    await changeSwitch(w.db, "start-a-term", "some", ["Ada Admin"]);
    expect(await w.switchState()).toBe("some");
    await changeSwitch(w.db, "start-a-term", "off", []);
    expect(await w.switchState()).toBe("off");
  });
});

describe("The night before", () => {
  it("Confirm a new term has one job for 11:45 pm the day before, moved when its dates change", async () => {
    const w = await world();
    const fall = await w.create();
    expect(await w.jobsFor(fall)).toEqual(["2027-08-23T06:45:00.000Z"]);
    const winter = await w.create("Spring 2028", "2028-01-18", "2028-05-12");
    expect(await w.jobsFor(winter)).toEqual(["2028-01-18T07:45:00.000Z"]);

    await w.dates(fall, "2027-08-30", ENDS);
    expect(await w.jobsFor(fall)).toEqual(["2027-08-30T06:45:00.000Z"]);
  });

  it("Confirm the job starts the term with the starting ticks: statuses, officers, their roles and the requirements, and makes it current", async () => {
    const w = await due();
    await w.job(w.fall);

    expect(await w.records(w.fall)).toEqual(STARTING);
    expect(await w.isCurrent(w.fall)).toBe(true);
    const row = await w.startRow(w.fall);
    expect(row).toMatchObject({
      fromTermId: w.spring.id,
      carriedByMemberId: null,
      carriedBecause: "night-before",
    });
    expect(row.carriedAt).not.toBeNull();
  });

  it("Confirm last term's records don't change", async () => {
    const w = await due();
    const spring = await w.records(w.spring.id);
    const older = await w.records(w.older.id);
    await w.job(w.fall);
    expect(await w.records(w.spring.id)).toEqual(spring);
    expect(await w.records(w.older.id)).toEqual(older);
  });

  it("Confirm what was unticked isn't carried, and what was ticked against the starting tick is", async () => {
    const w = await due();
    await w.choose(
      w.fall,
      { positionId: w.treasurer.id, memberId: w.ben.id },
      false,
    );
    await w.choose(w.fall, { grantId: w.boardGrant.id }, false);
    await w.choose(w.fall, { requirementId: w.serviceHours.id }, false);
    await w.choose(
      w.fall,
      { positionId: w.chair.id, memberId: w.cal.id },
      true,
    );
    await w.choose(w.fall, { grantId: w.personGrant.id }, true);
    // Nothing is carried for someone removed, whatever was ticked.
    await w.choose(w.fall, { grantId: w.goneGrant.id }, true);
    await w.choose(
      w.fall,
      { positionId: w.webmaster.id, memberId: w.gone.id },
      true,
    );
    await w.job(w.fall);

    expect(await w.records(w.fall)).toEqual({
      statuses: STARTING.statuses,
      holders: [
        "Historian: Diego Flores",
        "President: Ana Alvarez",
        "Service Chair: Cal Chen",
      ],
      grants: [
        "Helper: Ana Alvarez",
        "Leads: President",
        "Member things: Active",
      ],
      requirements: [],
    });
  });

  it("Confirm the starting tick for a holder goes by the status going into the new term", async () => {
    const w = await due();
    // Diego is set to the last status for Fall, Cal back to Active.
    await w.status(w.diego.id, w.fall, w.alumni.id);
    await w.status(w.cal.id, w.fall, w.active.id);
    await w.job(w.fall);

    expect((await w.records(w.fall)).holders).toEqual([
      "President: Ana Alvarez",
      "Service Chair: Cal Chen",
      "Treasurer: Ben Baker",
    ]);
  });

  it("Confirm a status already set for the new term is kept and not counted, and the rest are last term's as they ended", async () => {
    const w = await due();
    await w.status(w.ben.id, w.fall, w.alumni.id);
    // Changed after the term was added.
    await w.db
      .update(w.s.memberAccountTypes)
      .set({ accountTypeId: w.pledge.id })
      .where(
        w.and(
          w.eq(w.s.memberAccountTypes.memberId, w.ana.id),
          w.eq(w.s.memberAccountTypes.termId, w.spring.id),
        ),
      );
    await w.job(w.fall);

    expect((await w.records(w.fall)).statuses).toEqual([
      "Ana Alvarez: Pledge",
      "Ben Baker: Alumni",
      "Cal Chen: Alumni",
      "Diego Flores: Active",
    ]);
    expect(await w.hqAudit()).toContain(
      "Started Fall 2027 with 3 members' statuses from Spring 2027",
    );
  });

  it("Confirm a position someone is already named for keeps exactly those holders", async () => {
    const w = await due();
    await w.hold(w.president.id, w.diego.id, w.fall);
    await w.job(w.fall);

    expect((await w.records(w.fall)).holders).toEqual([
      "Historian: Diego Flores",
      "President: Diego Flores",
      "Treasurer: Ben Baker",
    ]);
  });

  it("Confirm a finished hand-over with nobody left doesn't put last term's holder back, and an unfinished one keeps the incoming holder and makes no new hand-over", async () => {
    const w = await due();
    const handOver = async (positionId: string, completedAt: Date | null) => {
      const task = await w.insert(w.s.tasks, {
        title: "Hand-over",
        termId: w.fall,
        dueOn: STARTS,
        how: "transition",
      });
      await w.insert(w.s.positionTransitions, {
        positionId,
        fromTermId: w.spring.id,
        toTermId: w.fall,
        taskId: task.id,
        completedAt,
      });
    };
    await handOver(w.historian.id, new Date("2027-05-01T20:00:00Z"));
    await handOver(w.treasurer.id, null);
    await w.hold(w.treasurer.id, w.diego.id, w.fall);
    await w.job(w.fall);

    expect((await w.records(w.fall)).holders).toEqual([
      "President: Ana Alvarez",
      "Treasurer: Diego Flores",
    ]);
    expect(await w.sql("select 1 from position_transitions")).toHaveLength(2);
    expect(await w.sql("select 1 from tasks")).toHaveLength(2);
  });

  it("Confirm a requirement comes with its amounts but no member's adjustment, and no credit, dues, tasks or hand-overs are made", async () => {
    const w = await due();
    await w.insert(w.s.requirementOverrides, {
      requirementId: w.serviceHours.id,
      termId: w.spring.id,
      memberId: w.ana.id,
      amount: 60,
      reason: "Away",
    });
    await w.insert(w.s.credits, {
      requirementId: w.serviceHours.id,
      termId: w.spring.id,
      memberId: w.ana.id,
      amount: 60,
    });
    await w.insert(w.s.duesTerms, {
      termId: w.spring.id,
      dueOn: "2027-03-01",
    });
    await w.insert(w.s.tasks, {
      title: "Sign up",
      termId: w.spring.id,
      dueOn: "2027-03-01",
    });
    await w.job(w.fall);

    expect((await w.records(w.fall)).requirements).toEqual(
      STARTING.requirements,
    );
    for (const table of [
      "requirement_overrides",
      "credits",
      "dues_terms",
      "tasks",
    ]) {
      expect(
        await w.sql(`select 1 from ${table} where term_id = $1`, [w.fall]),
        table,
      ).toEqual([]);
    }
    expect(await w.sql("select 1 from position_transitions")).toEqual([]);
  });
});

describe("Exactly once", () => {
  it("Confirm running the job again, the daily check and making it current start it once, and nothing an officer removed comes back", async () => {
    const w = await due();
    await w.job(w.fall);
    const audit = (await w.hqAudit()).sort();
    await w.sql(
      "delete from position_holders where term_id = $1 and position_id = $2",
      [w.fall, w.president.id],
    );
    await w.sql(
      "delete from member_account_types where term_id = $1 and member_id = $2",
      [w.fall, w.ben.id],
    );
    const left = await w.records(w.fall);

    await w.job(w.fall);
    w.at(FIRST_DAY);
    await w.daily();
    await w.markCurrent(w.spring.id);
    await w.markCurrent(w.fall);
    await w.dates(w.fall, STARTS, "2027-12-18");

    expect(await w.records(w.fall)).toEqual(left);
    expect((await w.hqAudit()).sort()).toEqual(audit);
  });

  for (const [table, when] of [
    ["requirement_targets", ""],
    ["audit_log", "when (new.actor_kind = 'hq')"],
  ]) {
    it(`Confirm a failure while writing ${table} leaves nothing copied, not carried and not current, and the next run succeeds`, async () => {
      const w = await due();
      await w.client.exec(
        `create function boom() returns trigger language plpgsql
           as $$ begin raise exception 'boom'; end $$;
         create trigger boom before insert on ${table}
           for each row ${when} execute function boom();`,
      );
      await expect(w.job(w.fall)).rejects.toThrow();
      await w.expectNothingCopied(w.fall);
      expect(await w.isCurrent(w.spring.id)).toBe(true);

      await w.client.exec(`drop trigger boom on ${table}`);
      await w.job(w.fall);
      expect(await w.records(w.fall)).toEqual(STARTING);
      expect(await w.isCurrent(w.fall)).toBe(true);
    });
  }

  it("Confirm the job does nothing when run early, or for a term moved later or deleted", async () => {
    const w = await world();
    const fall = await w.create();
    w.at("2027-08-15T12:00:00-07:00");
    await w.job(fall);
    await w.expectNothingCopied(fall);

    await w.dates(fall, "2027-08-30", ENDS);
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    await w.expectNothingCopied(fall);

    await w.ok(w.terms.deleteTerm(w.db, w.actor, { termId: fall }));
    await w.job(fall);
    await w.expectNothingCopied(fall);
  });

  const toCarry = {
    "ticked when the switch was turned on": async () => {
      const w = await world({ state: "off" });
      const fall = (
        await w.insert(w.s.terms, {
          name: "Fall 2027",
          startsOn: STARTS,
          requirementsStartOn: STARTS,
          endsOn: ENDS,
        })
      ).id as string;
      await w.switchTo("everyone");
      await w.switchTo("off");
      return { w, fall };
    },
    "added while the switch was on": async () => {
      const w = await world();
      const fall = await w.create();
      await w.switchTo("off");
      return { w, fall };
    },
    "added while the switch was off": async () => {
      const w = await world();
      await w.switchTo("off");
      const fall = await w.create();
      return { w, fall };
    },
  };

  for (const [how, arrange] of Object.entries(toCarry)) {
    it(`Confirm the daily check skips a term ${how} that began while it was off, when it comes back on the same day`, async () => {
      const { w, fall } = await arrange();
      w.at(FIRST_DAY);
      await w.switchTo("everyone");
      await w.daily();
      await w.job(fall);
      w.at(MID_TERM);
      await w.daily();
      await w.expectNothingCopied(fall);
    });
  }

  it("Confirm the daily check starts a term that has begun and was missed", async () => {
    const w = await world();
    const fall = await w.create();
    w.at(NIGHT_BEFORE);
    await w.daily();
    await w.expectNothingCopied(fall);

    w.at(MID_TERM);
    await w.daily();
    expect(await w.records(fall)).toEqual(STARTING);
    expect(await w.isCurrent(fall)).toBe(true);
    expect((await w.startRow(fall)).carriedByMemberId).toBeNull();
  });
});

describe("Added late, or moved to include today", () => {
  it("Confirm a term added when its dates already include today starts at once", async () => {
    const w = await world();
    w.at(MID_TERM);
    const fall = await w.create("Fall 2027", STARTS, ENDS, true);

    expect(await w.records(fall)).toEqual(STARTING);
    expect(await w.isCurrent(fall)).toBe(true);
    expect(await w.startRow(fall)).toMatchObject({
      carriedBecause: "created",
      carriedByMemberId: w.admin.id,
    });
    expect(await w.hqAudit()).toContain(
      "Started Fall 2027 with 4 members' statuses from Spring 2027",
    );
  });

  it("Confirm saving a term's dates so it includes today starts it", async () => {
    const w = await world();
    const fall = await w.create();
    w.at("2027-08-10T12:00:00-07:00");
    await w.dates(fall, "2027-08-09", ENDS, true);

    expect(await w.records(fall)).toEqual(STARTING);
    expect(await w.startRow(fall)).toMatchObject({
      carriedBecause: "dates-changed",
      carriedByMemberId: w.admin.id,
    });
  });
});

describe("Made current", () => {
  it("Confirm while another term includes today only the requirements go, and the rest goes the night before without copying them again", async () => {
    const w = await world();
    const fall = await w.create();
    await w.markCurrent(fall);

    expect(await w.records(fall)).toEqual({
      statuses: [],
      holders: [],
      grants: [],
      requirements: STARTING.requirements,
    });
    let row = await w.startRow(fall);
    expect(row.requirementsCarriedAt).not.toBeNull();
    expect(row.requirementsCarriedByMemberId).toBe(w.admin.id);
    expect(row.carriedAt).toBeNull();
    expect(await w.hqAudit()).toEqual([
      "Carried 1 requirement over to Fall 2027",
    ]);

    // Removed by an officer before the term starts: it stays removed.
    await w.sql("delete from requirement_targets where term_id = $1", [fall]);
    await w.sql("delete from requirement_terms where term_id = $1", [fall]);
    w.at(NIGHT_BEFORE);
    await w.job(fall);

    expect(await w.records(fall)).toEqual({ ...STARTING, requirements: [] });
    row = await w.startRow(fall);
    expect(row.carriedAt).not.toBeNull();
    expect(row.carriedBecause).toBe("night-before");
  });

  it("Confirm in a break everything goes at once, and until the first day the old term's changes and new members reach it too", async () => {
    const w = await world();
    const fall = await w.create();
    w.at(BREAK);
    await w.markCurrent(fall, true);

    expect(await w.records(fall)).toEqual(STARTING);
    expect(await w.startRow(fall)).toMatchObject({
      carriedBecause: "made-current",
      carriedByMemberId: w.admin.id,
    });

    const { recordStatuses } = await load(
      "@root/server/actions/officer-table.ts",
    );
    const record = (memberId: string, termId: string, accountTypeId: string) =>
      w.db.transaction((tx: any) =>
        recordStatuses(tx, termId, [{ memberId, accountTypeId }]),
      );
    const statusIn = async (memberId: string) =>
      (
        await w.sql(
          "select account_type_id from member_account_types where term_id = $1 and member_id = $2",
          [fall, memberId],
        )
      )[0]?.account_type_id;

    // Unchanged since it was carried: it follows the old term.
    await record(w.ana.id, w.spring.id, w.pledge.id);
    expect(await statusIn(w.ana.id)).toBe(w.pledge.id);
    // Set to something different in the new term: it stays.
    await record(w.ben.id, fall, w.alumni.id);
    await record(w.ben.id, w.spring.id, w.pledge.id);
    expect(await statusIn(w.ben.id)).toBe(w.alumni.id);
    // Someone given a status in the old term for the first time.
    const late = await w.person("Lee Late");
    await record(late.id, w.spring.id, w.active.id);
    expect(await statusIn(late.id)).toBe(w.active.id);
    // Someone added now.
    const members = await load("@root/server/actions/members.ts");
    const added = await w.ok(
      members.addMember(w.db, w.actor, {
        firstName: "New",
        lastName: "Member",
        accountTypeId: w.pledge.id,
      }),
    );
    expect(await statusIn(added.id)).toBe(w.pledge.id);

    // From its first day the new term is on its own.
    w.at(FIRST_DAY);
    await record(w.diego.id, w.spring.id, w.pledge.id);
    expect(await statusIn(w.diego.id)).toBe(w.active.id);
  });
});

describe("Restored later", () => {
  it("Confirm a member restored after the term started gets their latest status if they have none, and keeps one they have", async () => {
    const w = await due();
    await w.db
      .update(w.s.memberAccountTypes)
      .set({ accountTypeId: w.pledge.id })
      .where(w.eq(w.s.memberAccountTypes.memberId, w.gone.id));
    await w.status(w.gone.id, w.older.id, w.active.id);
    const has = await w.person("Hal Hasone", {
      removedAt: new Date("2027-03-01T20:00:00Z"),
    });
    await w.status(has.id, w.spring.id, w.active.id);
    await w.job(w.fall);
    await w.status(has.id, w.fall, w.alumni.id);

    const members = await load("@root/server/actions/members.ts");
    for (const id of [w.gone.id, has.id]) {
      await w.ok(members.restoreMember(w.db, w.actor, { memberId: id }));
    }

    const after = await w.records(w.fall);
    expect(after.statuses).toContain("Gone Gray: Pledge");
    expect(after.statuses).toContain("Hal Hasone: Alumni");
    // Their old position stays ended.
    expect(after.holders).toEqual(STARTING.holders);
  });
});

describe("The audit log", () => {
  it("Confirm HQ writes one entry for statuses, one for requirements, and one for each position and given role carried", async () => {
    const w = await due();
    await w.choose(w.fall, { grantId: w.positionGrant.id }, false);
    await w.choose(w.fall, { grantId: w.typeGrant.id }, false);
    await w.job(w.fall);

    expect((await w.hqAudit()).sort()).toEqual(
      [
        "Started Fall 2027 with 4 members' statuses from Spring 2027",
        "Carried 1 requirement over to Fall 2027",
        "Carried Ana Alvarez over as President for Fall 2027",
        "Carried Ben Baker over as Treasurer for Fall 2027",
        "Carried Diego Flores over as Historian for Fall 2027",
        "Carried Event organiser for Executive Board over to Fall 2027",
      ].sort(),
    );
    expect(
      await w.sql(
        "select 1 from audit_log where actor_kind = 'hq' and actor_member_id is not null",
      ),
    ).toEqual([]);
  });

  it("Confirm the counts read right for one status and for several requirements", async () => {
    const w = await due();
    await w.sql(
      "delete from member_account_types where term_id = $1 and member_id <> $2",
      [w.spring.id, w.ana.id],
    );
    await w.requirement("Meetings", w.spring.id, 4);
    await w.job(w.fall);

    expect(await w.hqAudit()).toEqual(
      expect.arrayContaining([
        "Started Fall 2027 with 1 member's status from Spring 2027",
        "Carried 2 requirements over to Fall 2027",
      ]),
    );
  });

  it("Confirm with nothing to carry HQ still says the term started, and nothing else", async () => {
    const w = await due();
    for (const table of [
      "grants",
      "position_holders",
      "requirement_targets",
      "requirement_terms",
      "member_account_types",
    ]) {
      await w.sql(`delete from ${table}`);
    }
    await w.job(w.fall);

    const entries = await w.hqAudit();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatch(/^Started Fall 2027 with /);
  });
});

type Who = { memberId: string };

/** April, with Fall 2027 added, and what an officer's review of it needs. */
async function reviewing(options: { state?: State } = {}) {
  const w = await world(options);
  const fall = await w.create();

  /** A member whose one role on the current term has exactly these. */
  let officers = 0;
  const officer = async (...permissions: string[]): Promise<Who> => {
    const n = ++officers;
    const member = await w.person(`Officer${n} Person`);
    const role = await w.insert(w.s.roles, { name: `Reviewing ${n}` });
    for (const permission of permissions) {
      await w.insert(w.s.rolePermissions, { roleId: role.id, permission });
    }
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      memberId: member.id,
    });
    return { memberId: member.id };
  };

  const position = (positionId: string, memberId: string, carry: boolean) => ({
    positionId,
    memberId,
    carry,
  });
  /** Every tick as the page starts it. */
  const starting = {
    president: position(w.president.id, w.ana.id, true),
    treasurer: position(w.treasurer.id, w.ben.id, true),
    chair: position(w.chair.id, w.cal.id, false),
    historian: position(w.historian.id, w.diego.id, true),
    board: { grantId: w.boardGrant.id as string, carry: true },
    leads: { grantId: w.positionGrant.id as string, carry: true },
    typeGrant: { grantId: w.typeGrant.id as string, carry: true },
    person: { grantId: w.personGrant.id as string, carry: false },
    hours: { requirementId: w.serviceHours.id as string, carry: true },
  };
  type Tick = keyof typeof starting;
  const POSITIONS: Tick[] = ["president", "treasurer", "chair", "historian"];
  const GRANTS: Tick[] = ["board", "leads", "typeGrant", "person"];
  const REQUIREMENTS: Tick[] = ["hours"];
  /** These ticks, as they start unless said otherwise. */
  const ticks = (
    changed: Partial<Record<Tick, boolean>> = {},
    which: Tick[] = [...POSITIONS, ...GRANTS, ...REQUIREMENTS],
  ) =>
    which.map((name) => ({
      ...starting[name],
      carry: changed[name] ?? starting[name].carry,
    }));

  const row = () => w.startRow(fall);
  const seen = async (): Promise<string | null> =>
    (await row())?.reviewedAt?.toISOString() ?? null;
  const review = async (
    choices: object[],
    {
      by = w.actor as Who,
      seenReviewedAt,
      termId = fall,
    }: { by?: Who; seenReviewedAt?: string | null; termId?: string } = {},
  ): Promise<any> => {
    const { reviewStart } = await load("@root/server/actions/term-start.ts");
    return reviewStart(w.db, by, {
      termId,
      seenReviewedAt:
        seenReviewedAt === undefined ? await seen() : seenReviewedAt,
      choices,
    });
  };

  /** What's stored as chosen, as "President: Ana Alvarez: no". */
  const stored = async (): Promise<string[]> =>
    (
      await w.sql(
        `select coalesce(
             p.name || ': ' || m.first_name || ' ' || m.last_name,
             r.name, q.name) || ': ' ||
             case when c.carry then 'yes' else 'no' end as line
           from term_start_choices c
           left join positions p on p.id = c.position_id
           left join members m on m.id = c.member_id
           left join grants g on g.id = c.grant_id
           left join roles r on r.id = g.role_id
           left join requirements q on q.id = c.requirement_id
          where c.term_id = $1`,
        [fall],
      )
    )
      .map((x: any) => x.line as string)
      .sort();
  const reviews = async () =>
    w.sql(
      `select summary, actor_member_id as by from audit_log
        where action = 'terms.review-start' order by at`,
    );
  /** Everything a refused save must leave as it was. */
  const saved = async () => ({
    choices: await stored(),
    reviewedAt: await seen(),
    reviewedBy: (await row())?.reviewedByMemberId ?? null,
    entries: (await reviews()).length,
  });
  const start = async () => {
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    return w.records(fall);
  };

  return {
    ...w,
    fall,
    officer,
    ticks,
    POSITIONS,
    GRANTS,
    REQUIREMENTS,
    row,
    seen,
    review,
    stored,
    reviews,
    saved,
    start,
  };
}

const without = (list: string[], line: string) => {
  expect(list).toContain(line);
  return list.filter((x) => x !== line);
};
const LATER = "2027-04-02T16:12:00-07:00";

/** Every tick as stored, the ones named here turned from how they start. */
const allStored = (...turned: string[]) =>
  [
    "President: Ana Alvarez: yes",
    "Treasurer: Ben Baker: yes",
    "Service Chair: Cal Chen: no",
    "Historian: Diego Flores: yes",
    "Event organiser: yes",
    "Leads: yes",
    "Member things: yes",
    "Helper: no",
    "Service hours: yes",
  ]
    .map((line) => {
      const name = line.slice(0, line.lastIndexOf(":"));
      if (!turned.includes(name)) return line;
      return `${name}: ${line.endsWith("yes") ? "no" : "yes"}`;
    })
    .sort();

describe("Saving a review", () => {
  it("Confirm saving with nothing changed stores every tick as it was seen, records who reviewed it and when, and writes one entry by them", async () => {
    const w = await reviewing();
    expect((await w.review(w.ticks())).ok).toBe(true);

    expect(await w.stored()).toEqual(allStored());
    const row = await w.row();
    expect(row.reviewedAt).toEqual(new Date(APRIL));
    expect(row.reviewedByMemberId).toBe(w.admin.id);
    expect(row.carriedAt).toBeNull();
    expect(await w.reviews()).toEqual([
      { summary: "Reviewed what carries over to Fall 2027", by: w.admin.id },
    ]);
    expect(await w.start()).toEqual(STARTING);
  });

  it("Confirm every tick sent is stored, ticked or not, and saving again replaces them", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ treasurer: false, chair: true }));
    expect(await w.stored()).toEqual(
      allStored("Service Chair: Cal Chen", "Treasurer: Ben Baker"),
    );

    w.at(LATER);
    await w.review(w.ticks({ person: true, hours: false }));
    expect(await w.stored()).toEqual(allStored("Helper", "Service hours"));
    expect((await w.row()).reviewedAt).toEqual(new Date(LATER));

    expect((await w.review(w.ticks())).ok).toBe(true);
    expect(await w.stored()).toEqual(allStored());
  });

  it("Confirm the start carries what was ticked and leaves out what was unticked, whatever the starting tick", async () => {
    const w = await reviewing();
    const result = await w.review(
      w.ticks({
        treasurer: false,
        chair: true,
        leads: false,
        person: true,
        hours: false,
      }),
    );
    expect(result.ok).toBe(true);

    const got = await w.start();
    expect(got.holders).toEqual(
      [
        ...without(STARTING.holders, "Treasurer: Ben Baker"),
        "Service Chair: Cal Chen",
      ].sort(),
    );
    expect(got.grants).toEqual(
      [
        ...without(STARTING.grants, "Leads: President"),
        "Helper: Ana Alvarez",
      ].sort(),
    );
    expect(got.requirements).toEqual([]);
    expect(got.statuses).toEqual(STARTING.statuses);
  });

  it("Confirm the holder whose status going into the new term is last in the graduation order starts unticked", async () => {
    const w = await reviewing();
    await w.status(w.ana.id, w.fall, w.alumni.id);
    await w.review(w.ticks({ president: false }));
    expect(await w.stored()).toContain("President: Ana Alvarez: no");

    await w.review(w.ticks());
    expect(await w.stored()).toContain("President: Ana Alvarez: yes");
    expect((await w.start()).holders).toContain("President: Ana Alvarez");
  });

  it("Confirm what's added after the review starts as the page would have ticked it", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ treasurer: false }));

    w.at(LATER);
    const secretary = await w.insert(w.s.positions, {
      groupId: (await w.sql("select id from groups where name = 'Service'"))[0]
        .id,
      name: "Secretary",
    });
    await w.hold(secretary.id, w.diego.id);
    await w.hold(secretary.id, w.cal.id);
    const role = await w.insert(w.s.roles, { name: "Late role" });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      accountTypeId: w.alumni.id,
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      memberId: w.ben.id,
    });
    await w.requirement("Late hours", w.spring.id, 90);

    const got = await w.start();
    expect(got.holders).toEqual(
      [
        ...without(STARTING.holders, "Treasurer: Ben Baker"),
        "Secretary: Diego Flores",
      ].sort(),
    );
    expect(got.grants).toEqual(
      [...STARTING.grants, "Late role: Alumni"].sort(),
    );
    expect(got.requirements).toEqual(
      [...STARTING.requirements, "Late hours / Active 90"].sort(),
    );
  });

  it("Confirm someone unticked stays out, whatever their status becomes before the start", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ treasurer: false }));
    // Cal, unticked as an alumnus, is made active again.
    await w.sql(
      "update member_account_types set account_type_id = $2 where member_id = $1",
      [w.cal.id, w.active.id],
    );
    await w.status(w.ben.id, w.fall, w.pledge.id);

    expect((await w.start()).holders).toEqual(
      without(STARTING.holders, "Treasurer: Ben Baker"),
    );
  });

  it("Confirm someone ticked who is removed, deleted or graduated before the start is still left out", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ person: true }));
    await w.status(w.ana.id, w.fall, w.alumni.id);
    await w.sql("update members set removed_at = now() where id = $1", [
      w.ben.id,
    ]);
    await w.sql(
      "update members set removed_at = now(), deleted_at = now(), email = null where id = $1",
      [w.diego.id],
    );

    const got = await w.start();
    expect(got.holders).toEqual([]);
    expect(got.grants).toContain("Leads: President");
  });

  it("Confirm a role ticked for one person isn't carried once they're removed", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ person: true }));
    await w.sql("update members set removed_at = now() where id = $1", [
      w.ana.id,
    ]);
    expect((await w.start()).grants).toEqual(STARTING.grants);
  });

  it("Confirm someone already in the last graduation status who is ticked on purpose does carry on", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ chair: true }));
    expect((await w.start()).holders).toContain("Service Chair: Cal Chen");
  });

  it("Confirm a role already given to the same holder for the new term is left as it is", async () => {
    const w = await reviewing();
    const [{ roleId }] = await w.sql(
      `select role_id as "roleId" from grants where id = $1`,
      [w.positionGrant.id],
    );
    await w.insert(w.s.grants, {
      roleId,
      termId: w.fall,
      positionId: w.president.id,
    });
    const result = await w.review(
      w.ticks({}, [
        ...w.POSITIONS,
        ...w.GRANTS.filter((g: string) => g !== "leads"),
        ...w.REQUIREMENTS,
      ]),
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect((await w.start()).grants).toEqual(STARTING.grants);
  });

  it("Confirm once requirements have moved early, the rest can still be reviewed and nothing moves them back", async () => {
    const w = await reviewing();
    await w.markCurrent(w.fall);
    expect((await w.row()).requirementsCarriedAt).not.toBeNull();

    const result = await w.review(
      w.ticks({ treasurer: false }, [...w.POSITIONS, ...w.GRANTS]),
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    await w.requirement("Late hours", w.spring.id, 90);
    const got = await w.start();
    expect(got.holders).toEqual(
      without(STARTING.holders, "Treasurer: Ben Baker"),
    );
    expect(got.requirements).toEqual(STARTING.requirements);
  });
});

describe("Who can change which ticks", () => {
  const kinds = [
    {
      permission: "manage-groups-and-positions",
      change: { treasurer: false },
      line: "Treasurer: Ben Baker: no",
    },
    {
      permission: "change-permissions",
      change: { leads: false },
      line: "Leads: no",
    },
    {
      permission: "set-requirements",
      change: { hours: false },
      line: "Service hours: no",
    },
  ] as const;

  for (const { permission, change, line } of kinds) {
    it(`Confirm with "${permission}" and Change chapter settings, only that kind of tick can be changed, and a refused save saves nothing`, async () => {
      const w = await reviewing();
      const by = await w.officer("change-chapter-settings", permission);

      for (const other of kinds.filter((k) => k.permission !== permission)) {
        const result = await w.review(w.ticks({ ...change, ...other.change }), {
          by,
        });
        expect(result, other.permission).toEqual({
          ok: false,
          error: "forbidden",
        });
      }
      expect(await w.saved()).toEqual({
        choices: [],
        reviewedAt: null,
        reviewedBy: null,
        entries: 0,
      });

      // The other kinds, sent as they stand, need no permission.
      const result = await w.review(w.ticks(change), { by });
      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(await w.stored()).toContain(line);
      expect((await w.row()).reviewedByMemberId).toBe(by.memberId);
    });
  }

  it("Confirm without Change chapter settings nothing can be saved, whatever else they can do", async () => {
    const w = await reviewing();
    const by = await w.officer(...kinds.map((k) => k.permission));
    expect(await w.review(w.ticks(), { by })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.saved()).reviewedAt).toBeNull();
  });

  it("Confirm two officers each save their own part, and neither undoes the other's", async () => {
    const w = await reviewing();
    const positions = await w.officer(
      "change-chapter-settings",
      "manage-groups-and-positions",
    );
    const requirements = await w.officer(
      "change-chapter-settings",
      "set-requirements",
    );
    await w.review(w.ticks({ treasurer: false }, w.POSITIONS), {
      by: positions,
    });

    w.at(LATER);
    const second = await w.review(w.ticks({ hours: false }, w.REQUIREMENTS), {
      by: requirements,
    });
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect(await w.stored()).toEqual(
      allStored("Service hours", "Treasurer: Ben Baker").filter(
        // The second officer sent only requirements, and nobody sent a role.
        (line) => !/^(Event organiser|Leads|Member things|Helper):/.test(line),
      ),
    );
    expect((await w.row()).reviewedByMemberId).toBe(requirements.memberId);
    expect((await w.reviews()).map((r: any) => r.by)).toEqual([
      positions.memberId,
      requirements.memberId,
    ]);

    // The first officer's choice, sent back as it now stands, is no change.
    const third = await w.review(w.ticks({ treasurer: false, hours: false }), {
      by: requirements,
    });
    expect(third.ok, JSON.stringify(third)).toBe(true);
    // Putting it back to how it started is a change.
    expect(
      await w.review(w.ticks({ hours: false }), { by: requirements }),
    ).toEqual({ ok: false, error: "forbidden" });

    const got = await w.start();
    expect(got.holders).toEqual(
      without(STARTING.holders, "Treasurer: Ben Baker"),
    );
    expect(got.requirements).toEqual([]);
  });
});

describe("When a review can't be saved", () => {
  it("Confirm someone who saved since the page was opened is never overwritten", async () => {
    const w = await reviewing();
    await w.review(w.ticks({ treasurer: false }));
    const first = await w.seen();
    w.at(LATER);
    await w.review(w.ticks({ historian: false }));
    const before = await w.saved();

    for (const seenReviewedAt of [null, first]) {
      const result = await w.review(w.ticks({ hours: false }), {
        seenReviewedAt,
      });
      expect(result.error).toBe("invalid-input");
      expect(result.fieldErrors.seenReviewedAt).toBeDefined();
    }
    expect(await w.saved()).toEqual(before);
  });

  it("Confirm a term that has started can't be reviewed anymore", async () => {
    const w = await reviewing();
    await w.start();
    expect(await w.review(w.ticks({ treasurer: false }))).toEqual({
      ok: false,
      error: "closed",
    });
    expect(await w.reviews()).toEqual([]);
  });

  it("Confirm a term HQ leaves alone can't be reviewed, whatever the reason", async () => {
    const closed = { ok: false, error: "closed" };
    const w = await reviewing();
    await w.expectLeft(w.spring.id, "under-way");
    expect(await w.review([], { termId: w.spring.id })).toEqual(closed);
    // Fall 2026 is the first term of all, and has begun too.
    expect((await w.row()).leftAloneBecause).toBeNull();
    expect((await w.startRow(w.older.id)).leftAloneBecause).not.toBeNull();
    expect(await w.review([], { termId: w.older.id })).toEqual(closed);

    await w.switchTo("off");
    w.at(FIRST_DAY);
    await w.switchTo("everyone");
    await w.expectLeft(w.fall, "began-while-off");
    expect(await w.review(w.ticks())).toEqual(closed);

    const unticked = await world({ state: "off" });
    const fall = await unticked.insert(unticked.s.terms, {
      name: "Fall 2027",
      startsOn: STARTS,
      requirementsStartOn: STARTS,
      endsOn: ENDS,
    });
    await unticked.ok(
      unticked.saveSwitch({
        state: "everyone",
        terms: { carry: [], leave: [fall.id] },
      }),
    );
    await unticked.expectLeft(fall.id, "chosen");
    const { reviewStart } = await load("@root/server/actions/term-start.ts");
    expect(
      await reviewStart(unticked.db, unticked.actor, {
        termId: fall.id,
        seenReviewedAt: null,
        choices: [],
      }),
    ).toEqual(closed);
  });

  it("Confirm with the switch off there's nothing to review", async () => {
    const w = await reviewing();
    await w.switchTo("off");
    expect(await w.review(w.ticks())).toEqual({
      ok: false,
      error: "not-found",
    });
    expect((await w.saved()).reviewedAt).toBeNull();
  });

  it("Confirm a review made while the switch is on for some people starts nothing, and counts once it's on for everyone", async () => {
    const w = await reviewing({ state: "some" });
    await w.switchTo("some");
    const outside = await w.officer(
      "change-chapter-settings",
      "manage-groups-and-positions",
    );
    expect(await w.review(w.ticks(), { by: outside })).toEqual({
      ok: false,
      error: "not-found",
    });

    const result = await w.review(w.ticks({ treasurer: false }));
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const row = await w.row();
    expect(row.reviewedByMemberId).toBe(w.admin.id);
    expect(row.settledAt).toBeNull();
    w.at(NIGHT_BEFORE);
    await w.job(w.fall);
    await w.daily();
    await w.expectNothingCopied(w.fall);

    await w.switchTo("everyone");
    expect((await w.start()).holders).toEqual(
      without(STARTING.holders, "Treasurer: Ben Baker"),
    );
  });
});

describe("A save that would start a term asks first", () => {
  const terms = async (w: any) =>
    (await w.sql("select name from terms order by name")).map(
      (r: any) => r.name,
    );
  const refused = (result: any) => {
    expect(result.error).toBe("invalid-input");
    expect(result.fieldErrors.starts).toBeDefined();
  };
  const fallInput = { name: "Fall 2027", startsOn: STARTS, endsOn: ENDS };

  for (const [when, instant] of [
    ["already include today", MID_TERM],
    ["begin tomorrow, after 11:45 pm", NIGHT_BEFORE],
  ]) {
    it(`Confirm adding a term whose dates ${when} is refused until it's agreed, and nothing is saved`, async () => {
      const w = await world();
      w.at(instant!);
      const before = await terms(w);
      refused(await w.terms.createTerm(w.db, w.actor, fallInput));
      expect(await terms(w)).toEqual(before);
      expect(await w.isCurrent(w.spring.id)).toBe(true);
      expect(await w.hqAudit()).toEqual([]);

      const id = await w.create("Fall 2027", STARTS, ENDS, true);
      expect(await w.records(id)).toEqual(STARTING);
    });
  }

  it("Confirm moving a term's dates to include today is refused until it's agreed, and the dates stay", async () => {
    const w = await world();
    const fall = await w.create();
    w.at("2027-08-10T12:00:00-07:00");
    refused(
      await w.terms.changeTermDates(w.db, w.actor, {
        termId: fall,
        startsOn: "2027-08-09",
        requirementsStartOn: "2027-08-09",
        endsOn: ENDS,
        confirmed: true,
      }),
    );
    expect(
      await w.sql("select starts_on::text as day from terms where id = $1", [
        fall,
      ]),
    ).toEqual([{ day: STARTS }]);
    await w.expectNothingCopied(fall);
  });

  it("Confirm someone with only Change term dates can agree to it", async () => {
    const w = await world();
    const fall = await w.create();
    const role = await w.insert(w.s.roles, { name: "Dates only" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "change-term-dates",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      memberId: w.ben.id,
    });
    // Spring's last evening, moving Fall up to tomorrow.
    w.at("2027-05-14T23:50:00-07:00");
    const input = {
      termId: fall,
      startsOn: "2027-05-15",
      requirementsStartOn: "2027-05-15",
      endsOn: ENDS,
      confirmed: true,
    };
    refused(await w.terms.changeTermDates(w.db, { memberId: w.ben.id }, input));
    await w.ok(
      w.terms.changeTermDates(
        w.db,
        { memberId: w.ben.id },
        { ...input, starts: true },
      ),
    );
    expect((await w.startRow(fall)).carriedByMemberId).toBe(w.ben.id);
  });

  for (const state of ["off", "some"] as const) {
    it(`Confirm with the switch ${state === "off" ? "off" : "on for some people only"}, adding a term that includes today asks nothing`, async () => {
      const w = await world();
      await w.switchTo(state);
      w.at(MID_TERM);
      const id = await w.create();
      await w.expectNothingCopied(id);
    });
  }

  for (const none of [false, true]) {
    const where = none
      ? "with no term current"
      : "in a break, while last term is still current";

    /** June, with no term including today. */
    const inTheBreak = async () => {
      const w = await world();
      w.at(BREAK);
      if (none) await w.sql("update terms set is_current = false");
      const current = async () =>
        (await w.sql("select name from terms where is_current")).map(
          (r: any) => r.name,
        );
      return {
        w,
        current,
        before: await current(),
        replaces: none ? undefined : (w.spring.id as string),
      };
    };

    it(`Confirm making a term current ${where} is refused until starting it is agreed, and nothing changes`, async () => {
      const { w, current, before, replaces } = await inTheBreak();
      const fall = await w.create();
      const input = { termId: fall, isCurrent: true, replaces };

      refused(await w.terms.updateTerm(w.db, w.actor, input));
      expect(await current()).toEqual(before);
      await w.expectNothingCopied(fall);

      await w.ok(w.terms.updateTerm(w.db, w.actor, { ...input, starts: true }));
      expect(await current()).toEqual(["Fall 2027"]);
      expect(await w.records(fall)).toEqual(STARTING);
    });

    it(`Confirm adding a term as the current one ${where} is refused until starting it is agreed, and nothing is saved`, async () => {
      const { w, current, before, replaces } = await inTheBreak();
      const named = await terms(w);
      const input = { ...fallInput, isCurrent: true, replaces };

      refused(await w.terms.createTerm(w.db, w.actor, input));
      expect(await terms(w)).toEqual(named);
      expect(await current()).toEqual(before);
      expect(await w.hqAudit()).toEqual([]);

      // Agreeing to the start doesn't stand in for naming the term it ends.
      if (!none) {
        const unnamed = await w.terms.createTerm(w.db, w.actor, {
          ...input,
          replaces: undefined,
          starts: true,
        });
        expect(unnamed.ok, JSON.stringify(unnamed)).toBe(false);
        expect(await terms(w)).toEqual(named);
      }

      const made = await w.ok(
        w.terms.createTerm(w.db, w.actor, { ...input, starts: true }),
      );
      expect(await current()).toEqual(["Fall 2027"]);
      expect(await w.records(made.id)).toEqual(STARTING);
    });
  }

  it("Confirm a term that's over, or one with no term before it, asks nothing", async () => {
    const w = await world();
    w.at(MID_TERM);
    await w.create("Summer 2027", "2027-06-01", "2027-07-30");
    await w.create("Spring 2020", "2020-01-10", "2020-05-10");
    expect(await w.hqAudit()).toEqual([]);

    const empty = await world();
    await empty.sql("delete from member_account_types");
    await empty.sql("delete from position_holders");
    await empty.sql("delete from grants");
    await empty.sql("delete from requirement_targets");
    await empty.sql("delete from requirement_terms");
    await empty.sql("delete from term_starts");
    await empty.sql("delete from terms");
    await empty.create("Spring 2027", "2027-01-19", "2027-05-14");
    expect(await empty.hqAudit()).toEqual([]);
  });

  it("Confirm a next term deleted and added again is asked about and carried like any other", async () => {
    const w = await world();
    const first = await w.create();
    await w.ok(w.terms.deleteTerm(w.db, w.actor, { termId: first }));
    const again = await w.create();
    await w.expectToCarry(again);
    await w.ok(w.terms.deleteTerm(w.db, w.actor, { termId: again }));

    w.at(MID_TERM);
    refused(await w.terms.createTerm(w.db, w.actor, fallInput));
    expect(await terms(w)).not.toContain("Fall 2027");
  });
});
