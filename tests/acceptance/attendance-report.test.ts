// Acceptance tests for the attendance across events report: which events and
// people it holds and what each cell says, checked through the CSV download
// (which holds exactly what the screen shows). Vitest + PGlite. The screen is in
// attendance-report.spec.ts.
//
// The interface these tests build to:
//   server/actions/reports.ts
//     downloadAttendance(db, actor, { from, to, requirementId? })
//       an action named "reports.download-attendance", behind the "reports"
//       switch. Needs "download-csvs" and "view-reports". `from` and `to` are
//       "YYYY-MM-DD" days in the chapter's time zone, both included. Answers
//       { ok: true, data: { fileName, csv } } or { ok: false, error }.
//   The CSV: a heading row "Member", "Attended", then one column per event,
//   newest first, headed "<title>, Mar 1, 2027"; one row per member who was
//   signed up for or attended an event shown, by name; then the "Total" row.
//
// "Now" is 2027-04-01. Events are closed through the real closing actions.
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Loaded when used, so a missing export fails only the tests that need it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opened = { db: any; close: () => Promise<void> };

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("server/clock.ts")).unpinClock();
  (await load("server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

const FROM = "2027-01-19";
const TO = "2027-05-14";

async function world({ reportsOn = true } = {}) {
  (await load("server/clock.ts")).pinClock(new Date("2027-04-01T20:00:00Z"));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: FROM,
    endsOn: TO,
    isCurrent: true,
  });
  for (const name of ["events", "requirements", "reports"]) {
    await insert(s.featureSwitches, {
      name,
      state: name === "reports" && !reportsOn ? "off" : "everyone",
    });
  }
  (await load("server/features/check.ts")).clearSwitchCache();
  // Without a saved time zone the chapter is on UTC, and days would be UTC days.
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  let n = 0;
  const member = (
    firstName: string,
    lastName: string,
    more: Record<string, unknown> = {},
  ) =>
    insert(s.members, {
      firstName,
      lastName,
      email: `member${++n}@example.test`,
      ...more,
    });
  const officer = async (...permissions: string[]) => {
    const m = await member("Zed", `Officer${n}`);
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
  const requirement = async (name: string) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind: "hours",
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    return r;
  };

  const reporter = await officer("view-reports", "download-csvs");
  const closer = await officer("close-events");
  const settingsOfficer = await officer("change-chapter-settings");
  const service = await requirement("Service");
  const fellowship = await requirement("Fellowship");

  const closing = await load("server/actions/closing.ts");
  const reports = await load("server/actions/reports.ts");
  const settings = await load("server/actions/chapter-settings.ts");
  const as = (m: { id: string }) => ({ memberId: m.id });
  const ok = (r: any) => expect(r.ok, JSON.stringify(r)).toBe(true);

  type People = {
    signedUp?: { id: string }[];
    cancelled?: { id: string }[];
    checkedIn?: { id: string }[];
    approved?: { id: string }[];
    rejected?: { id: string }[];
    excused?: { id: string }[];
  };
  /** An event starting at `startsAt`, with its people, not closed yet. */
  const event = async (
    title: string,
    startsAt: string,
    people: People = {},
    credits: { id: string }[] = [service],
  ) => {
    const starts = new Date(startsAt);
    const e = await insert(s.events, {
      title,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 60 * 60_000),
    });
    for (const [position, r] of credits.entries()) {
      await db.insert(s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position,
        requirementId: r.id,
        amount: 60,
      });
    }
    for (const m of people.signedUp ?? []) {
      await db.insert(s.eventSignUps).values({ eventId: e.id, memberId: m.id });
    }
    for (const m of people.cancelled ?? []) {
      await db
        .insert(s.eventSignUps)
        .values({ eventId: e.id, memberId: m.id, cancelledAt: new Date() });
    }
    for (const m of people.checkedIn ?? []) {
      await db
        .insert(s.eventCheckIns)
        .values({ eventId: e.id, memberId: m.id, method: "hand" });
    }
    const decisions = (["approved", "rejected", "excused"] as const).flatMap(
      (decision) =>
        (people[decision] ?? []).map((m) => ({
          memberId: m.id,
          decision,
          drove: false,
        })),
    );
    if (decisions.length) {
      ok(
        await closing.saveDecisions(db, as(closer), {
          eventId: e.id,
          decisions,
        }),
      );
    }
    return e;
  };
  const close = async (e: { id: string }) =>
    ok(await closing.closeEvent(db, as(closer), { eventId: e.id }));
  const closed = async (...args: Parameters<typeof event>) => {
    const e = await event(...args);
    await close(e);
    return e;
  };

  const download = (
    who: { id: string },
    filters: { from?: string; to?: string; requirementId?: string } = {},
  ) =>
    reports.downloadAttendance(db, as(who), {
      from: FROM,
      to: TO,
      ...filters,
    });
  /** The file the officer gets, as its name, heading row and rows by name. */
  const report = async (filters: Parameters<typeof download>[1] = {}) => {
    const r = await download(reporter, filters);
    ok(r);
    const rows = Papa.parse<string[]>(r.data.csv.replace(/^\uFEFF/, ""), {
      skipEmptyLines: true,
    }).data;
    const [heading, ...body] = rows;
    return {
      fileName: r.data.fileName as string,
      heading: heading!,
      body,
      names: body.map((row) => row[0]),
    };
  };

  return {
    db,
    member,
    officer,
    service,
    fellowship,
    reporter,
    closer,
    settingsOfficer,
    closing,
    settings,
    as,
    ok,
    event,
    close,
    closed,
    download,
    report,
  };
}

/** Noon in the chapter's time zone, standard time. */
const noon = (day: string) => `${day}T20:00:00Z`;

describe("Attendance across events: what each cell says", () => {
  it("Confirm the report marks each member against each event as Attended, Didn't attend or Excused, and leaves it blank where they never signed up or cancelled", async () => {
    const w = await world();
    const avery = await w.member("Avery", "Abbott");
    const blake = await w.member("Blake", "Brown");
    const casey = await w.member("Casey", "Cole");
    const devon = await w.member("Devon", "Diaz");
    await w.closed("Cleanup", noon("2027-02-01"), {
      signedUp: [avery, blake, casey, devon],
      approved: [avery],
      rejected: [blake],
      excused: [casey],
      // Devon gets no decision at all.
    });
    await w.closed("Mixer", noon("2027-03-01"), {
      signedUp: [avery],
      cancelled: [blake],
      approved: [avery],
    });

    const r = await w.report();
    expect(r.heading).toEqual([
      "Member",
      "Attended",
      "Mixer, Mar 1, 2027",
      "Cleanup, Feb 1, 2027",
    ]);
    expect(r.body).toEqual([
      ["Avery Abbott", "2 of 2", "Attended", "Attended"],
      ["Blake Brown", "0 of 1", "", "Didn't attend"],
      ["Casey Cole", "0 of 0", "", "Excused"],
      ["Devon Diaz", "0 of 1", "", "Didn't attend"],
      ["Total", "2 of 4", "1 of 1", "1 of 3"],
    ]);
  });

  it("Confirm a walk-in who checked in and was approved shows as Attended, and members with no sign-up or attendance in the range are not listed", async () => {
    const w = await world();
    const walkIn = await w.member("Avery", "Abbott");
    const turnedAway = await w.member("Blake", "Brown");
    const cancelled = await w.member("Casey", "Cole");
    await w.member("Devon", "Diaz"); // never signed up for anything
    await w.closed("Cleanup", noon("2027-02-01"), {
      cancelled: [cancelled],
      checkedIn: [walkIn, turnedAway],
      approved: [walkIn],
      rejected: [turnedAway],
    });

    const r = await w.report();
    expect(r.body).toEqual([
      ["Avery Abbott", "1 of 1", "Attended"],
      ["Total", "1 of 1", "1 of 1"],
    ]);
  });

  it("Confirm members are listed by name, using the preferred name in place of the first name", async () => {
    const w = await world();
    const zoe = await w.member("Zoe", "Young");
    const bob = await w.member("Robert", "Brown", {
      preferredFirstName: "Bobby",
    });
    const ann = await w.member("Ann", "Abbott");
    await w.closed("Cleanup", noon("2027-02-01"), {
      signedUp: [zoe, bob, ann],
    });

    expect((await w.report()).names).toEqual([
      "Ann Abbott",
      "Bobby Brown",
      "Zoe Young",
      "Total",
    ]);
  });
});

describe("Attendance across events: which events show", () => {
  it("Confirm only closed events show, and a reopened event leaves the report until it is closed again", async () => {
    const w = await world();
    const avery = await w.member("Avery", "Abbott");
    const people = { signedUp: [avery], approved: [avery] };
    await w.closed("Closed one", noon("2027-02-01"), people);
    const reopened = await w.closed("Reopened one", noon("2027-02-02"), people);
    await w.event("Open one", noon("2027-02-03"), people);
    w.ok(
      await w.closing.reopenEvent(w.db, w.as(w.closer), {
        eventId: reopened.id,
      }),
    );

    const r = await w.report();
    expect(r.heading).toEqual([
      "Member",
      "Attended",
      "Closed one, Feb 1, 2027",
    ]);
    expect(r.body[0]).toEqual(["Avery Abbott", "1 of 1", "Attended"]);

    await w.close(reopened);
    expect((await w.report()).heading).toEqual([
      "Member",
      "Attended",
      "Reopened one, Feb 2, 2027",
      "Closed one, Feb 1, 2027",
    ]);
  });

  it("Confirm an event whose close is waiting for approval does not show until the close is approved", async () => {
    const w = await world();
    const avery = await w.member("Avery", "Abbott");
    w.ok(
      await w.settings.changeChapterSettings(w.db, w.as(w.settingsOfficer), {
        closeNeedsApproval: true,
      }),
    );
    const e = await w.closed("Cleanup", noon("2027-02-01"), {
      signedUp: [avery],
      approved: [avery],
    });

    const waiting = await w.report();
    expect(waiting.heading).toEqual(["Member", "Attended"]);
    expect(waiting.names).not.toContain("Avery Abbott");

    const approver = await w.officer("close-events");
    w.ok(await w.closing.approveClose(w.db, w.as(approver), { eventId: e.id }));
    expect((await w.report()).body[0]).toEqual([
      "Avery Abbott",
      "1 of 1",
      "Attended",
    ]);
  });

  it("Confirm the date range includes both its first and last day in the chapter's time zone and nothing outside it", async () => {
    const w = await world();
    const avery = await w.member("Avery", "Abbott");
    const people = { signedUp: [avery] };
    // Times are UTC; the chapter is in America/Los_Angeles (UTC-8 here).
    await w.closed("Too early", "2027-02-01T07:00:00Z", people); // Jan 31, 11 PM
    await w.closed("First day", "2027-02-01T08:30:00Z", people); // Feb 1, 12:30 AM
    await w.closed("Last day", "2027-03-01T06:00:00Z", people); // Feb 28, 10 PM
    await w.closed("Too late", "2027-03-01T09:00:00Z", people); // Mar 1, 1 AM

    const r = await w.report({ from: "2027-02-01", to: "2027-02-28" });
    expect(r.heading).toEqual([
      "Member",
      "Attended",
      "Last day, Feb 28, 2027",
      "First day, Feb 1, 2027",
    ]);
    expect(r.fileName).toBe("attendance-2027-02-01-to-2027-02-28.csv");
  });

  it("Confirm filtering by requirement shows only the events with that main requirement, and only the members on them", async () => {
    const w = await world();
    const avery = await w.member("Avery", "Abbott");
    const blake = await w.member("Blake", "Brown");
    await w.closed("Cleanup", noon("2027-02-01"), {
      signedUp: [avery],
      approved: [avery],
    });
    // Service is only an extra requirement here, so it isn't the main one.
    await w.closed(
      "Mixer",
      noon("2027-02-02"),
      { signedUp: [avery, blake], approved: [blake] },
      [w.fellowship, w.service],
    );
    await w.closed("Meeting", noon("2027-02-03"), { signedUp: [blake] }, []);

    const service = await w.report({ requirementId: w.service.id });
    expect(service.heading).toEqual([
      "Member",
      "Attended",
      "Cleanup, Feb 1, 2027",
    ]);
    expect(service.body).toEqual([
      ["Avery Abbott", "1 of 1", "Attended"],
      ["Total", "1 of 1", "1 of 1"],
    ]);
    expect(service.fileName).toBe(
      "attendance-service-2027-01-19-to-2027-05-14.csv",
    );

    const all = await w.report();
    expect(all.heading).toEqual([
      "Member",
      "Attended",
      "Meeting, Feb 3, 2027",
      "Mixer, Feb 2, 2027",
      "Cleanup, Feb 1, 2027",
    ]);
    expect(all.fileName).toBe("attendance-2027-01-19-to-2027-05-14.csv");
  });
});

describe("Attendance across events: who may download it", () => {
  it("Confirm downloading attendance is refused without View reports or without Download CSVs", async () => {
    const w = await world();
    const viewOnly = await w.officer("view-reports");
    const downloadOnly = await w.officer("download-csvs");
    const nobody = await w.member("Avery", "Abbott");
    for (const who of [viewOnly, downloadOnly, nobody]) {
      expect(await w.download(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect((await w.download(w.reporter)).ok).toBe(true);
  });

  it("Confirm downloading attendance is refused while the reports switch is off", async () => {
    const w = await world({ reportsOn: false });
    const r = await w.download(w.reporter);
    expect(r.ok).toBe(false);
    expect(r.data).toBeUndefined();
  });
});
