// Member progress, server code: how a member's credits add up to progress on
// each requirement this term, this year and all time, who is behind, and who
// may read someone else's. The screens are in member-progress.spec.ts.
// Vitest + PGlite.
//
// The interface these tests build to (written before any code):
//   server/progress.ts
//     memberProgress(db, { memberId, termId }) -> ProgressRow[]
//         One row per requirement set for that term that the member owes, plus
//         any requirement with no target for them that they have credit on (a
//         counter). Worked out from the credits every call, with the cap on
//         outside credit applied per term (countCredits). Row:
//           { requirementId, name, kind,
//             target: number | null,   // effectiveTarget's amount, kind's unit
//             adjusted: boolean,       // effectiveTarget's source is "override"
//             term, year, allTime: number,  // counted credit, kind's unit
//             neededByNow: number | null,
//             status: "on-pace" | "behind" | "met" | "counter" }
//         "This year" is the calendar year the term starts in: the given term
//         and every other term starting that year, up to and including it.
//         "All time" is every term up to and including it. neededByNow is
//         target x (time since the term's first day began) / (the term's
//         length, last day included), on the pinned clock, in the chapter's
//         time zone. Behind means term < neededByNow; met means term >= target;
//         otherwise on pace. No target: "counter", neededByNow null.
//         A row never carries an override's reason.
//   server/actions/progress.ts   (feature switch "requirements")
//     viewMemberProgress(db, actor, { memberId, termId? }) -> the same rows in
//         data, for the current term when termId is left out. A member may
//         always read their own. Someone else's needs "set-requirements" or
//         "add-credit-by-hand" (the officers who already open a
//         requirement's pages); otherwise "forbidden". Switch off: "not-found".
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

// Halfway through a 20-day term (September 1 to 20), in the chapter's default
// time zone (UTC): 10 of 20 days have gone by.
const HALFWAY = new Date("2027-09-11T00:00:00Z");
const H = 60; // minutes in an hour

async function world(over: { switchState?: string } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(HALFWAY);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const lastYear = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    requirementsStartOn: "2026-08-24",
    endsOn: "2026-12-18",
  });
  const earlier = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
  });
  const term = await insert(s.terms, {
    name: "Fall 2027",
    startsOn: "2027-09-01",
    requirementsStartOn: "2027-09-01",
    endsOn: "2027-09-20",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
    sortOrder: 1,
  });
  let n = 0;
  const member = async (typeId: string | null = active.id) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    if (typeId) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    }
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member(null);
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
  if (over.switchState !== "missing") {
    await insert(s.featureSwitches, {
      name: "requirements",
      state: over.switchState ?? "everyone",
    });
  }

  const { memberProgress } = await load("@root/server/progress.ts");
  const progressActions = await load("@root/server/actions/progress.ts");
  const creditActions = await load("@root/server/actions/credit.ts");

  /** A requirement in the given terms (the current one by default). */
  const requirement = async (
    over: Record<string, unknown> = {},
    terms: { id: string }[] = [term],
    target?: number,
  ) => {
    const r = await insert(s.requirements, {
      name: "Service",
      color: "blue",
      kind: "hours",
      ...over,
    });
    for (const x of terms) {
      await db
        .insert(s.requirementTerms)
        .values({ requirementId: r.id, termId: x.id });
    }
    if (target !== undefined) {
      await insert(s.requirementTargets, {
        requirementId: r.id,
        termId: term.id,
        accountTypeId: active.id,
        amount: target,
      });
    }
    return r;
  };
  const credit = (
    requirementId: string,
    memberId: string,
    amount: number,
    termId = term.id,
    createdAt = new Date("2027-08-01T00:00:00Z"),
  ) =>
    insert(s.credits, { requirementId, termId, memberId, amount, createdAt });
  const progress = async (memberId: string, termId = term.id) =>
    (await memberProgress(db, { memberId, termId })) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const rowFor = async (memberId: string, requirementId: string) =>
    (await progress(memberId)).find((r) => r.requirementId === requirementId);

  return {
    ...t,
    s,
    insert,
    lastYear,
    earlier,
    term,
    active,
    member,
    grantedOnly,
    requirement,
    credit,
    progress,
    rowFor,
    progressActions,
    creditActions,
  };
}

describe("Progress from credits", () => {
  it("Confirm each requirement shows progress this term, this year and all time, added up from the member's credits", async () => {
    const w = await world();
    const service = await w.requirement(
      {},
      [w.lastYear, w.earlier, w.term],
      20 * H,
    );
    const m = await w.member();
    await w.credit(service.id, m.id, 3 * H, w.lastYear.id);
    await w.credit(service.id, m.id, 2 * H, w.earlier.id);
    await w.credit(service.id, m.id, 1 * H, w.term.id);
    // Someone else's credit never lands in this member's figures.
    const other = await w.member();
    await w.credit(service.id, other.id, 9 * H, w.term.id);

    const row = await w.rowFor(m.id, service.id);
    expect(row).toEqual(
      expect.objectContaining({
        requirementId: service.id,
        name: "Service",
        kind: "hours",
        target: 20 * H,
        term: 1 * H,
        year: 3 * H,
        allTime: 6 * H,
      }),
    );
    expect(await w.progress(m.id)).toHaveLength(1);
  });

  it("Confirm credit over the cap on outside credit doesn't count, each term on its own", async () => {
    const w = await world();
    const service = await w.requirement(
      { outsideCap: 5 * H },
      [w.earlier, w.term],
      20 * H,
    );
    const m = await w.member();
    await w.credit(service.id, m.id, 8 * H, w.earlier.id);
    await w.credit(service.id, m.id, 8 * H, w.term.id);
    const row = await w.rowFor(m.id, service.id);
    expect(row.term).toBe(5 * H);
    expect(row.year).toBe(10 * H);
    expect(row.allTime).toBe(10 * H);
  });

  it("Confirm the total reflects a credit added or deleted the next time progress is read, with no stored total", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const m = await w.member();
    const officer = await w.grantedOnly("add-credit-by-hand");
    const actor = { memberId: officer.id };
    expect((await w.rowFor(m.id, service.id))?.term ?? 0).toBe(0);

    const added = await w.creditActions.addCredit(w.db, actor, {
      requirementId: service.id,
      memberId: m.id,
      amount: "3",
      note: "Food drive",
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect((await w.rowFor(m.id, service.id)).term).toBe(3 * H);

    const second = await w.creditActions.addCredit(w.db, actor, {
      requirementId: service.id,
      memberId: m.id,
      amount: "1:30",
      note: "Tutoring",
    });
    expect((await w.rowFor(m.id, service.id)).term).toBe(4.5 * H);

    const gone = await w.creditActions.deleteCredit(w.db, actor, {
      id: added.data.id,
    });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    expect((await w.rowFor(m.id, service.id)).term).toBe(1.5 * H);
    expect(second.ok).toBe(true);

    // Nothing was stored as a running total: every table holding a number of
    // minutes for this member is the credits table.
    const totals = await w.db.$client.query(
      `select table_name from information_schema.columns
       where table_schema = 'public'
         and column_name in ('total', 'progress', 'term_total', 'year_total', 'all_time')`,
    );
    expect(totals.rows).toEqual([]);
  });
});

describe("Behind", () => {
  it("Confirm a member owing 20 hours halfway through the term is behind with 9 hours and not with 10", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const nine = await w.member();
    const ten = await w.member();
    await w.credit(service.id, nine.id, 9 * H);
    await w.credit(service.id, ten.id, 10 * H);

    const behind = await w.rowFor(nine.id, service.id);
    expect(behind.neededByNow).toBe(10 * H);
    expect(behind.status).toBe("behind");
    const fine = await w.rowFor(ten.id, service.id);
    expect(fine.neededByNow).toBe(10 * H);
    expect(fine.status).toBe("on-pace");
  });

  it("Confirm a member who has done all of it is met, not behind or on pace", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const m = await w.member();
    await w.credit(service.id, m.id, 20 * H);
    expect((await w.rowFor(m.id, service.id)).status).toBe("met");
  });

  it("Confirm count requirements are judged the same way: owing 6 meetings halfway, 2 is behind and 3 isn't", async () => {
    const w = await world();
    const meetings = await w.requirement(
      { name: "Meetings", kind: "count" },
      [w.term],
      6,
    );
    const two = await w.member();
    const three = await w.member();
    await w.credit(meetings.id, two.id, 2);
    await w.credit(meetings.id, three.id, 3);
    expect((await w.rowFor(two.id, meetings.id)).status).toBe("behind");
    expect((await w.rowFor(three.id, meetings.id)).status).toBe("on-pace");
  });
});

describe("Overrides and counters", () => {
  it("Confirm an override's target is the one progress uses, marked adjusted, and its reason is never in what's read", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const m = await w.member();
    await w.insert(w.s.requirementOverrides, {
      requirementId: service.id,
      termId: w.term.id,
      memberId: m.id,
      amount: 10 * H,
      reason: "Hardship: family emergency",
    });
    await w.credit(service.id, m.id, 5 * H);
    const row = await w.rowFor(m.id, service.id);
    // 5 hours is behind on 20 but on pace on the 10 hours the override sets.
    expect(row).toEqual(
      expect.objectContaining({
        target: 10 * H,
        adjusted: true,
        neededByNow: 5 * H,
        status: "on-pace",
      }),
    );
    expect(JSON.stringify(await w.progress(m.id))).not.toMatch(/Hardship/);

    const plain = await w.member();
    await w.credit(service.id, plain.id, 5 * H);
    const normal = await w.rowFor(plain.id, service.id);
    expect(normal).toEqual(
      expect.objectContaining({
        target: 20 * H,
        adjusted: false,
        status: "behind",
      }),
    );
  });

  it("Confirm a requirement with no target is a counter with no behind mark, however little is done", async () => {
    const w = await world();
    const visits = await w.requirement({ name: "Visits", kind: "counter" });
    const hoursNoTarget = await w.requirement({ name: "Extra hours" });
    const m = await w.member();
    await w.credit(visits.id, m.id, 4);
    await w.credit(hoursNoTarget.id, m.id, 1 * H);
    const a = await w.rowFor(m.id, visits.id);
    expect(a).toEqual(
      expect.objectContaining({
        target: null,
        neededByNow: null,
        term: 4,
        status: "counter",
      }),
    );
    const b = await w.rowFor(m.id, hoursNoTarget.id);
    expect(b).toEqual(
      expect.objectContaining({ target: null, status: "counter" }),
    );
  });

  it("Confirm a member who owes nothing and has no credit gets no rows", async () => {
    const w = await world();
    await w.requirement({}, [w.term], 20 * H);
    const alumnus = await w.member(null);
    expect(await w.progress(alumnus.id)).toEqual([]);
  });
});

describe("Who may read someone's progress", () => {
  it("Confirm a member reads their own, and someone else's only with permission for requirements", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const target = await w.member();
    await w.credit(service.id, target.id, 4 * H);
    const view = (memberId: string, actorId: string) =>
      w.progressActions.viewMemberProgress(
        w.db,
        { memberId: actorId },
        { memberId },
      );

    const own = await view(target.id, target.id);
    expect(own.ok, JSON.stringify(own)).toBe(true);
    expect(own.data[0].term).toBe(4 * H);

    const peer = await w.member();
    const refused = await view(target.id, peer.id);
    expect(refused.ok).toBeFalsy();
    expect(refused.error).toBe("forbidden");
    expect(JSON.stringify(refused)).not.toContain("Service");

    const unrelated = await w.grantedOnly("create-tasks");
    expect((await view(target.id, unrelated.id)).error).toBe("forbidden");

    for (const permission of ["set-requirements", "add-credit-by-hand"]) {
      const officer = await w.grantedOnly(permission);
      const ok = await view(target.id, officer.id);
      expect(ok.ok, permission).toBe(true);
      expect(ok.data[0].term).toBe(4 * H);
    }
  });

  it("Confirm progress is not found while the requirements feature is off", async () => {
    const w = await world({ switchState: "off" });
    await w.requirement({}, [w.term], 20 * H);
    const m = await w.member();
    const r = await w.progressActions.viewMemberProgress(
      w.db,
      { memberId: m.id },
      { memberId: m.id },
    );
    expect(r.ok).toBeFalsy();
    expect(r.error).toBe("not-found");
  });
});

describe("Events a member is signed up for", () => {
  it("Confirm what upcoming events the member is signed up for would give shows as signed up, and an event that is cancelled no longer adds to it", async () => {
    const w = await world();
    const service = await w.requirement({}, [w.term], 20 * H);
    const m = await w.member();
    const organiser = await w.grantedOnly("edit-all-calendars");
    const events = await load("@root/server/actions/events.ts");
    const made = async (title: string, day: string, credit: string) => {
      const r = await events.createEvent(
        w.db,
        { memberId: organiser.id },
        {
          title,
          starts: `2027-09-${day}T14:00`,
          ends: `2027-09-${day}T16:00`,
          attendCredit: [{ requirementId: service.id, credit }],
        },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      await w.insert(w.s.eventSignUps, { eventId: r.data.id, memberId: m.id });
      return r.data.id as string;
    };
    const kept = await made("Chapter meeting", "14", "1h");
    const called = await made("Beach cleanup", "15", "2h");
    expect(kept).not.toBe(called);

    const signedUp = async () => (await w.rowFor(m.id, service.id)).signedUp;
    expect(await signedUp()).toBe(3 * H);

    const cancelled = await events.cancelEvent(
      w.db,
      { memberId: organiser.id },
      { id: called, message: "Rain." },
    );
    expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);
    // Only the event still on counts, and nothing was counted as credit.
    expect(await signedUp()).toBe(1 * H);
    expect((await w.rowFor(m.id, service.id)).term).toBe(0);
  });
});

/**
 * A member who owes 15h, with 8h counted halfway through the term (so on
 * pace), and a way to sign them up for events. An event dated before
 * September 11 has ended and isn't closed.
 */
async function eightOfFifteen(counted = 8 * H) {
  const w = await world();
  await w.insert(w.s.featureSwitches, { name: "events", state: "everyone" });
  const service = await w.requirement({}, [w.term], 15 * H);
  const m = await w.member();
  await w.credit(service.id, m.id, counted);
  const organiser = await w.grantedOnly("edit-all-calendars");
  const actor = { memberId: organiser.id };
  const events = await load("@root/server/actions/events.ts");
  const signedUpFor = async (day: string, credit: string) => {
    const r = await events.createEvent(w.db, actor, {
      title: `Cleanup on September ${day}`,
      starts: `2027-09-${day}T14:00`,
      ends: `2027-09-${day}T18:00`,
      organiserId: organiser.id,
      attendCredit: [{ requirementId: service.id, credit }],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await w.insert(w.s.eventSignUps, { eventId: r.data.id, memberId: m.id });
    return r.data.id as string;
  };

  /** The member's own row as their screens show it. */
  const ownRow = async () => {
    const { ProgressRows } = await load(
      "@root/app/(app)/(shell)/requirements/progress-rows.tsx",
    );
    const html = renderToStaticMarkup(
      createElement(
        "ul",
        null,
        createElement(ProgressRows, {
          rows: await w.progress(m.id),
          own: true,
        }),
      ),
    );
    return {
      // The text between the tags.
      text: html
        .split(/<[^>]*>/)
        .join("")
        .replace(/\s+/g, " "),
      bar: /role="img" aria-label="([^"]*)"/.exec(html)?.[1],
      // Each link's address and accessible name.
      links: [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((a) => ({
        href: /href="([^"]*)"/.exec(a[1]!)?.[1],
        name:
          /aria-label="([^"]*)"/.exec(a[1]!)?.[1] ??
          a[2]!.split(/<[^>]*>/).join(""),
      })),
    };
  };

  return { ...w, service, m, actor, signedUpFor, ownRow };
}

describe("Events that have ended and aren't closed", () => {
  it("Confirm an ended event's hours wait to be counted, apart from those signed up for, until closing it makes them done", async () => {
    const w = await eightOfFifteen();
    const ended = await w.signedUpFor("09", "3h");
    await w.signedUpFor("14", "2h");
    const figures = async () => {
      const row = await w.rowFor(w.m.id, w.service.id);
      return {
        term: row.term,
        waiting: row.waiting,
        signedUp: row.signedUp,
        status: row.status,
      };
    };
    expect(await figures()).toEqual({
      term: 8 * H,
      waiting: 3 * H,
      signedUp: 2 * H,
      status: "on-pace",
    });

    const closing = await load("@root/server/actions/closing.ts");
    for (const r of [
      await closing.saveDecisions(w.db, w.actor, {
        eventId: ended,
        decisions: [{ memberId: w.m.id, decision: "approved", drove: false }],
      }),
      await closing.closeEvent(w.db, w.actor, { eventId: ended }),
    ]) {
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await figures()).toEqual({
      term: 11 * H,
      waiting: 0,
      signedUp: 2 * H,
      status: "on-pace",
    });
  });

  it("Confirm the member's own row and its bar say what's waiting to be counted, before what's signed up", async () => {
    const w = await eightOfFifteen();
    await w.signedUpFor("09", "3h");
    await w.signedUpFor("14", "2h");
    const row = await w.ownRow();
    expect(row.text).toContain(
      "8h of 15h done · 3h waiting to be counted · 2h signed up",
    );
    expect(row.bar).toBe(
      "53%, on pace, 3h waiting to be counted, 2h signed up",
    );
  });
});

describe("What's left to sign up for", () => {
  it("Confirm it is measured against the whole term's amount, less what's done, waiting and signed up", async () => {
    const w = await eightOfFifteen();
    // On pace with 8h, and still 7h short of the term's 15h.
    const before = await w.ownRow();
    expect(before.text).toContain("7h more to sign up for");
    expect(before.text).not.toContain("Signed up for enough");

    await w.signedUpFor("09", "3h");
    await w.signedUpFor("14", "2h");
    const partly = await w.ownRow();
    expect(partly.text).toContain("2h more to sign up for");
    expect(partly.text).not.toContain("Signed up for enough");

    await w.signedUpFor("15", "2h");
    const enough = await w.ownRow();
    expect(enough.text).toContain("Signed up for enough");
    expect(enough.text).not.toContain("more to sign up for");
  });
});

describe("The way from a progress row to more events", () => {
  it("Confirm what's left to sign up for is a link to the events that give that requirement's credit, named with the requirement", async () => {
    const w = await eightOfFifteen();
    expect((await w.ownRow()).links).toEqual([
      {
        href: `/events?credit=${w.service.id}`,
        name: "7h more to sign up for, Service",
      },
    ]);
  });

  it("Confirm Signed up for enough is a link to the member's sign-ups while behind, plain text on pace, and Done for this term is never a link", async () => {
    const behind = await eightOfFifteen(1 * H);
    for (const day of ["14", "15", "16"]) await behind.signedUpFor(day, "5h");
    const row = await behind.ownRow();
    expect(row.text).toContain("Signed up for enough");
    expect(row.links).toEqual([
      {
        href: "/events?show=signed-up",
        name: "Signed up for enough, Service",
      },
    ]);

    const onPace = await eightOfFifteen();
    await onPace.signedUpFor("14", "4h");
    await onPace.signedUpFor("15", "4h");
    const fine = await onPace.ownRow();
    expect(fine.text).toContain("Signed up for enough");
    expect(fine.links).toEqual([]);

    const met = await (await eightOfFifteen(15 * H)).ownRow();
    expect(met.text).toContain("Done for this term");
    expect(met.links).toEqual([]);
  });
});

describe("The line saying what counts", () => {
  it("Confirm it says whether credit an officer adds by hand counts, up to how much, and what added before it was blocked still does", async () => {
    const w = await world();
    const m = await w.member();
    const made = (name: string, over: Record<string, unknown>) =>
      w.requirement({ name, ...over }, [w.term], 20 * H);
    await made("Service", {});
    await made("Fellowship", { outsideCap: 5 * H });
    await made("Leadership", { handCreditBlocked: true, outsideCap: 5 * H });
    const before = await made("Fundraising", {
      handCreditBlocked: true,
      outsideCap: 5 * H,
    });
    const uncapped = await made("Outreach", { handCreditBlocked: true });
    for (const r of [before, uncapped]) await w.credit(r.id, m.id, H);

    const { ProgressRows } = await load(
      "@root/app/(app)/(shell)/requirements/progress-rows.tsx",
    );
    const text = renderToStaticMarkup(
      createElement(
        "ul",
        null,
        createElement(ProgressRows, {
          rows: await w.progress(m.id),
          own: true,
          counts: true,
        }),
      ),
    )
      .split(/<[^>]*>/)
      .join("\n");
    const lines = text.split("\n").filter((l) => l.startsWith("Counts:"));

    expect(lines.sort()).toEqual(
      [
        "Counts: events that give Service credit, and anything an officer adds for service outside the chapter.",
        "Counts: events that give Fellowship credit, and up to 5h an officer adds for fellowship outside the chapter.",
        "Counts: events that give Leadership credit.",
        "Counts: events that give Fundraising credit. What officers added by hand before still counts, up to 5h.",
        "Counts: events that give Outreach credit. What officers added by hand before still counts.",
      ].sort(),
    );
  });
});
