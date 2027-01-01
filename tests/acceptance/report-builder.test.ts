// Acceptance tests for the report builder's server side: what each kind of
// report holds, who may see, change and download one, and which columns are
// refused. Vitest + PGlite. The screens are in report-builder.spec.ts.
//
// The interface these tests build to:
//   A definition is { subject, term, columns, filters, view }:
//     subject  "members" | "credit" | "events" | "attendance" | "money"
//     term     "current" | "all" | a term's id
//     columns  column keys, in the order shown:
//                members     "name", "email", "phone", and a chapter profile
//                            field's id (as on the officer table)
//                credit      "member", "requirement", "hours", "count"
//                events      "event"
//                attendance  "member", "event", "mark"
//                money       "member", "owes", "dues-change-note"
//     filters  { rows: [{ column, condition, value }] }, as the officer
//              table's filter rows ("contains", "is", ...)
//     view     "table" | "bar" | "line"
//     chart    optional, what a chart plots: { shows: a number column's key,
//              forEach: a column key, by?: "week" | "month" (a line's dates) }
//   server/actions/reports.ts
//     saveReport(db, actor, { id?, name, ...definition, shared })
//       "reports.save", answers { ok: true, data: { id } }
//     renameReport(db, actor, { reportId, name })      "reports.rename"
//     deleteReport(db, actor, { reportId })            "reports.delete"
//     downloadCustomReport(db, actor, { reportId?, definition })
//       "reports.download-custom", answers { ok: true, data: { fileName, csv } }
//       with the column labels as the heading row and the file named
//       "<subject>-<today>.csv". The file never has the "Dues change note" column, even for a
//       money officer who sees it on screen, because a file can be forwarded to people who may
//       not see the note. When that is the only column chosen there is nothing to put in a file:
//       { ok: false, error: "invalid-input" } with, under fieldErrors.columns,
//       "Nothing in this report can go in a CSV. Add another column."
//   server/report-builder.ts
//     REPORT_COLUMNS, runReport(db, access, definition) (throws for a column
//     the viewer can't see), listSavedReports(db, access) (each with id, name,
//     view and chart)
//   All are behind the "report-builder" switch.
//
// "Now" is 2027-04-01.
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

type Definition = {
  subject: string;
  term: string;
  columns: string[];
  filters: { rows: { column: string; condition: string; value: string }[] };
  view: string;
};

const definition = (
  subject: string,
  columns: string[],
  more: Partial<Definition> = {},
): Definition => ({
  subject,
  term: "current",
  columns,
  filters: { rows: [] },
  view: "table",
  ...more,
});

const contains = (column: string, value: string) => ({
  rows: [{ column, condition: "contains", value }],
});

async function world({ builderOn = true } = {}) {
  (await load("server/clock.ts")).pinClock(new Date("2027-04-01T20:00:00Z"));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const earlier = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    requirementsStartOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["events", "requirements", "reports", "dues"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  await insert(s.featureSwitches, {
    name: "report-builder",
    state: builderOn ? "everyone" : "off",
  });
  (await load("server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const member = (firstName: string, lastName: string) => {
    const i = ++n;
    return insert(s.members, {
      firstName,
      lastName,
      email: `member${i}@example.test`,
    });
  };
  const officer = async (lastName: string, ...permissions: string[]) => {
    const m = await member("Zed", lastName);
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
  const admin = async () => {
    const m = await member("Ada", "Admin");
    await db.insert(s.admins).values({ memberId: m.id });
    return m;
  };

  const actions = await load("server/actions/reports.ts");
  const { loadAccess } = await load("server/permissions/check.ts");
  const as = (m: { id: string }) => ({ memberId: m.id });

  const save = (
    who: { id: string },
    input: Partial<Definition> & {
      id?: string;
      name?: string;
      shared?: boolean;
    } = {},
  ) =>
    actions.saveReport(db, as(who), {
      ...definition("members", ["name", "email"]),
      name: "A report",
      shared: false,
      ...input,
    });
  const saved = async (...args: Parameters<typeof save>) => {
    const r = await save(...args);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const rename = (who: { id: string }, reportId: string, name: string) =>
    actions.renameReport(db, as(who), { reportId, name });
  const remove = (who: { id: string }, reportId: string) =>
    actions.deleteReport(db, as(who), { reportId });
  const download = (who: { id: string }, def: Definition) =>
    actions.downloadCustomReport(db, as(who), { definition: def });
  /** The downloaded file as its name, heading row and other rows as text. */
  const csv = async (who: { id: string }, def: Definition) => {
    const r = await download(who, def);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [heading, ...rows] = Papa.parse<string[]>(
      r.data.csv.replace(/^\uFEFF/, ""),
      { skipEmptyLines: true },
    ).data;
    return {
      fileName: r.data.fileName as string,
      heading: heading!,
      rows,
      text: rows.map((row) => row.join(" | ")),
    };
  };
  const list = async (who: { id: string }) => {
    const { listSavedReports } = await load("server/report-builder.ts");
    const rows = await listSavedReports(db, await loadAccess(db, who.id));
    return (rows as { name: string }[]).map((r) => r.name).sort();
  };
  const run = async (who: { id: string }, def: Definition) => {
    const { runReport } = await load("server/report-builder.ts");
    return runReport(db, await loadAccess(db, who.id), def);
  };
  /** Every saved report as stored. */
  const stored = async () =>
    (await db.select().from(s.savedReports)) as {
      id: string;
      name: string;
      shared: boolean;
      memberId: string;
    }[];

  return {
    db,
    s,
    insert,
    term,
    earlier,
    member,
    officer,
    admin,
    save,
    saved,
    rename,
    remove,
    download,
    csv,
    list,
    run,
    stored,
  };
}

/** A line of the file that holds every one of these. */
const line = (text: string[], ...parts: string[]) =>
  text.find((l) => parts.every((p) => l.includes(p)));

describe("Report builder: what a report holds", () => {
  it("Confirm a members report downloads as a CSV of the chosen columns, in order, with its filters applied", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    await w.member("Avery", "Abbott");
    await w.member("Blake", "Brown");

    const r = await w.csv(
      viewer,
      definition("members", ["name", "email"], {
        filters: contains("name", "Abbott"),
      }),
    );
    expect(r.fileName).toBe("members-2027-04-01.csv");
    expect(r.heading).toEqual(["Name", "Email"]);
    expect(r.rows).toEqual([["Avery Abbott", "member2@example.test"]]);
  });

  it("Confirm a report can be about credit, for this term, an earlier term or all terms", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const avery = await w.member("Avery", "Abbott");
    const requirement = async (name: string, termId: string) => {
      const r = await w.insert(w.s.requirements, {
        name,
        color: "blue",
        kind: "hours",
      });
      await w.db
        .insert(w.s.requirementTerms)
        .values({ requirementId: r.id, termId });
      await w.db.insert(w.s.credits).values({
        requirementId: r.id,
        termId,
        memberId: avery.id,
        amount: 120,
      });
    };
    await requirement("Service", w.term.id);
    await requirement("Fellowship", w.earlier.id);

    const report = (term: string) =>
      w.csv(
        viewer,
        definition("credit", ["member", "requirement", "hours"], { term }),
      );
    const current = await report("current");
    expect(current.heading).toEqual(["Member", "Requirement", "Hours"]);
    expect(line(current.text, "Avery Abbott", "Service")).toBeTruthy();
    expect(line(current.text, "Fellowship")).toBeUndefined();

    const earlier = await report(w.earlier.id);
    expect(line(earlier.text, "Avery Abbott", "Fellowship")).toBeTruthy();
    expect(line(earlier.text, "Service")).toBeUndefined();

    const all = await report("all");
    expect(line(all.text, "Avery Abbott", "Service")).toBeTruthy();
    expect(line(all.text, "Avery Abbott", "Fellowship")).toBeTruthy();
  });

  it("Confirm a credit report puts hours under Hours and counts, counters and meetings attended under Count", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const avery = await w.member("Avery", "Abbott");
    const active = await w.insert(w.s.accountTypes, {
      name: "Active",
      pluralName: "Actives",
      sortOrder: 1,
    });
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: avery.id,
      termId: w.term.id,
      accountTypeId: active.id,
    });
    const requirement = async (name: string, kind: string) => {
      const r = await w.insert(w.s.requirements, {
        name,
        color: "blue",
        kind,
      });
      await w.db
        .insert(w.s.requirementTerms)
        .values({ requirementId: r.id, termId: w.term.id });
      return r.id;
    };
    const credit = (requirementId: string, amount: number) =>
      w.db.insert(w.s.credits).values({
        requirementId,
        termId: w.term.id,
        memberId: avery.id,
        amount,
      });
    await credit(await requirement("Service", "hours"), 120);
    await credit(await requirement("Interviews", "count"), 7);
    await credit(await requirement("Visits", "counter"), 4);

    // Three done meetings, two of them attended.
    const meetings = await requirement("Meetings", "percentage");
    await w.db.insert(w.s.requirementTargets).values({
      requirementId: meetings,
      termId: w.term.id,
      accountTypeId: active.id,
      amount: 75,
    });
    for (const [i, attended] of [true, true, false].entries()) {
      const startsAt = new Date(`2027-02-0${i + 1}T19:00:00Z`);
      const event = await w.insert(w.s.events, {
        title: `Meeting ${i + 1}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: startsAt,
        closeApprovedAt: startsAt,
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: event.id,
        kind: "attending",
        position: 0,
        requirementId: meetings,
        amount: 1,
      });
      if (attended) {
        await w.db.insert(w.s.eventAttendanceDecisions).values({
          eventId: event.id,
          memberId: avery.id,
          decision: "approved",
        });
      }
    }

    const r = await w.csv(
      viewer,
      definition("credit", ["requirement", "hours", "count"], {
        filters: contains("member", "Abbott"),
      }),
    );
    expect(r.heading).toEqual(["Requirement", "Hours", "Count"]);
    const byName = Object.fromEntries(
      r.rows.map(([name, hours, count]) => [name, { hours, count }]),
    );
    expect(byName).toEqual({
      Service: { hours: expect.stringContaining("2"), count: "" },
      Interviews: { hours: "", count: "7" },
      Visits: { hours: "", count: "4" },
      Meetings: { hours: "", count: "2" },
    });
  });

  it("Confirm a report can be about events, or about attendance marked Attended or Didn't attend", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const avery = await w.member("Avery", "Abbott");
    const blake = await w.member("Blake", "Brown");
    const startsAt = new Date("2027-02-01T19:00:00Z");
    const event = await w.insert(w.s.events, {
      title: "Cleanup",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      closedAt: startsAt,
      closeApprovedAt: startsAt,
    });
    for (const [m, decision] of [
      [avery, "approved"],
      [blake, "rejected"],
    ] as const) {
      await w.db
        .insert(w.s.eventSignUps)
        .values({ eventId: event.id, memberId: m.id });
      await w.db
        .insert(w.s.eventAttendanceDecisions)
        .values({ eventId: event.id, memberId: m.id, decision });
    }

    const events = await w.csv(viewer, definition("events", ["event"]));
    expect(events.heading).toEqual(["Event"]);
    expect(events.rows).toEqual([["Cleanup"]]);

    const attendance = await w.csv(
      viewer,
      definition("attendance", ["member", "event", "mark"]),
    );
    expect(attendance.heading).toEqual(["Member", "Event", "Attendance"]);
    expect(
      line(attendance.text, "Avery Abbott", "Cleanup", "Attended"),
    ).toBeTruthy();
    expect(
      line(attendance.text, "Blake Brown", "Cleanup", "Didn't attend"),
    ).toBeTruthy();
  });

  it("Confirm a money officer can report on money, and someone who can't see money is refused what members owe", async () => {
    const w = await world();
    const treasurer = await w.officer(
      "Treasurer",
      "view-reports",
      "download-csvs",
      "manage-dues-and-fees",
    );
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    await w.member("Avery", "Abbott");
    const money = definition("money", ["member", "owes"], {
      filters: contains("member", "Abbott"),
    });

    const r = await w.csv(treasurer, money);
    expect(r.heading).toEqual(["Member", "Balance due"]);
    expect(r.rows).toEqual([["Avery Abbott", "$0.00"]]);
    expect(await w.download(viewer, money)).toEqual({
      ok: false,
      error: "forbidden",
    });
    await expect(w.run(viewer, money)).rejects.toThrow();
  });
});

describe("Report builder: saved reports", () => {
  it("Confirm a saved report is its saver's alone unless shared, and a shared one is listed for everyone with View reports", async () => {
    const w = await world();
    const saver = await w.officer("Saver", "view-reports");
    const other = await w.officer("Other", "view-reports");
    const admin = await w.admin();
    await w.saved(saver, { name: "Mine", shared: false });
    await w.saved(saver, { name: "Ours", shared: true });

    expect(await w.list(saver)).toEqual(["Mine", "Ours"]);
    expect(await w.list(other)).toEqual(["Ours"]);
    expect(await w.list(admin)).toEqual(["Ours"]);
  });

  it("Confirm a shared report about money is listed only for people who can see money", async () => {
    const w = await world();
    const treasurer = await w.officer(
      "Treasurer",
      "view-reports",
      "manage-dues-and-fees",
    );
    const other = await w.officer("Other", "view-reports");
    await w.saved(treasurer, {
      name: "Who is behind on dues",
      subject: "money",
      columns: ["member", "owes"],
      shared: true,
    });

    expect(await w.list(treasurer)).toEqual(["Who is behind on dues"]);
    expect(await w.list(other)).toEqual([]);
  });

  it("Confirm only a report's saver or an admin can change, rename or delete a shared report", async () => {
    const w = await world();
    const saver = await w.officer("Saver", "view-reports");
    const other = await w.officer("Other", "view-reports");
    const admin = await w.admin();
    const id = await w.saved(saver, { name: "Hours", shared: true });
    const refused = { ok: false, error: "forbidden" };

    expect(await w.rename(other, id, "Taken")).toEqual(refused);
    expect(await w.remove(other, id)).toEqual(refused);
    expect(await w.save(other, { id, name: "Taken", shared: false })).toEqual(
      refused,
    );
    expect(await w.stored()).toMatchObject([
      { id, name: "Hours", shared: true, memberId: saver.id },
    ]);

    expect((await w.rename(saver, id, "Hours by member")).ok).toBe(true);
    expect((await w.stored())[0]!.name).toBe("Hours by member");
    expect((await w.rename(admin, id, "Hours, all")).ok).toBe(true);
    // An admin's change leaves the report its saver's.
    expect(await w.stored()).toMatchObject([
      { name: "Hours, all", memberId: saver.id },
    ]);
    expect((await w.remove(admin, id)).ok).toBe(true);
    expect(await w.stored()).toEqual([]);

    const own = await w.saved(saver, { name: "Again" });
    expect((await w.remove(saver, own)).ok).toBe(true);
    expect(await w.stored()).toEqual([]);
  });

  it("Confirm nobody else can rename or delete a private report", async () => {
    const w = await world();
    const saver = await w.officer("Saver", "view-reports");
    const other = await w.officer("Other", "view-reports");
    const id = await w.saved(saver, { name: "Mine" });

    expect((await w.rename(other, id, "Taken")).ok).toBe(false);
    expect((await w.remove(other, id)).ok).toBe(false);
    expect(await w.stored()).toMatchObject([{ id, name: "Mine" }]);
  });

  it("Confirm saving needs View reports and downloading needs Download CSVs", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");
    const downloader = await w.officer("Downloader", "download-csvs");
    const refused = { ok: false, error: "forbidden" };
    const members = definition("members", ["name"]);

    expect(await w.save(downloader)).toEqual(refused);
    expect(await w.stored()).toEqual([]);
    expect(await w.download(viewer, members)).toEqual(refused);
    expect(await w.download(downloader, members)).toEqual(refused);
    expect((await w.save(viewer)).ok).toBe(true);
  });
});

describe("Report builder: what a refused report says", () => {
  /** Every message the refusal puts under a field, whichever field. */
  const said = (r: { ok: boolean; error?: string; fieldErrors?: object }) => {
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error).toBe("invalid-input");
    return JSON.stringify(r.fieldErrors ?? {});
  };

  it("Confirm saving a report with no column left says to add at least one column", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");

    const words = said(await w.save(viewer, { columns: [] }));

    expect(words).toContain("Add at least one column.");
    expect(words).not.toContain("Choose at least one column.");
    expect(await w.stored()).toEqual([]);
  });

  it("Confirm a filter over 200 characters says to keep the filter to 200 characters or fewer, and 200 is fine", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");
    const filtered = (value: string) => ({
      filters: contains("name", value),
    });

    const words = said(await w.save(viewer, filtered("x".repeat(201))));
    expect(words).toContain("Keep the filter to 200 characters or fewer.");
    expect(words).not.toContain("Use 200 characters or fewer");
    expect((await w.save(viewer, filtered("x".repeat(200)))).ok).toBe(true);
  });

  it("Confirm a name over 100 characters says to keep the name to 100 characters or fewer, and an empty one says to enter a name", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");

    const long = said(await w.save(viewer, { name: "n".repeat(101) }));
    expect(long).toContain("Keep the name to 100 characters or fewer.");
    expect(long).not.toContain("Use 100 characters or fewer.");
    expect(said(await w.save(viewer, { name: "  " }))).toContain(
      "Enter a name for the report.",
    );
    const id = await w.saved(viewer, { name: "Short" });
    expect(said(await w.rename(viewer, id, "n".repeat(101)))).toContain(
      "Keep the name to 100 characters or fewer.",
    );
  });
});

describe("Report builder: columns a viewer may not see", () => {
  it("Confirm a private profile field is refused to someone who can't see it, as a column or a filter", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const roster = await w.officer(
      "Roster",
      "view-reports",
      "download-csvs",
      "manage-the-roster",
    );
    const avery = await w.member("Avery", "Abbott");
    await w.member("Blake", "Abbott");
    const field = await w.insert(w.s.profileFields, {
      name: "Allergies",
      kind: "short-text",
      visibility: "private",
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      sortOrder: 99,
    });
    await w.db
      .insert(w.s.profileAnswers)
      .values({ memberId: avery.id, fieldId: field.id, value: "Peanuts" });
    const withField = definition("members", ["name", field.id], {
      filters: contains("name", "Abbott"),
    });

    const seen = await w.csv(roster, withField);
    expect(seen.heading).toEqual(["Name", "Allergies"]);
    expect(seen.rows).toContainEqual(["Avery Abbott", "Peanuts"]);

    const refused = { ok: false, error: "forbidden" };
    expect(await w.download(viewer, withField)).toEqual(refused);
    await expect(w.run(viewer, withField)).rejects.toThrow();
    expect(await w.save(viewer, withField)).toEqual(refused);
    expect(await w.stored()).toEqual([]);

    // Filtering on it would give the answer away: refused, or ignored.
    const filtered = await w.download(
      viewer,
      definition("members", ["name"], {
        filters: contains(field.id, "Peanuts"),
      }),
    );
    if (filtered.ok) expect(filtered.data.csv).toContain("Blake Abbott");
    else expect(filtered.error).toBe("forbidden");
  });

  it("Confirm the notes on changed dues are on screen for money officers only, and in no downloaded file", async () => {
    const w = await world();
    const treasurer = await w.officer(
      "Treasurer",
      "view-reports",
      "download-csvs",
      "manage-dues-and-fees",
    );
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const avery = await w.member("Avery", "Abbott");
    await w.db.insert(w.s.memberDues).values({
      memberId: avery.id,
      termId: w.term.id,
      cents: 0,
      note: "Hardship agreement",
    });
    const notes = definition("money", ["member", "dues-change-note", "owes"]);
    const onScreen = expect.objectContaining({
      cells: expect.objectContaining({
        "dues-change-note": expect.objectContaining({
          text: "Hardship agreement",
        }),
      }),
    });

    const shown = await w.run(treasurer, notes);
    expect(shown.columns.map((c: { label: string }) => c.label)).toEqual([
      "Member",
      "Dues change note",
      "Balance due",
    ]);
    expect(shown.rows).toContainEqual(onScreen);
    const { viewReportData } = await load("server/actions/reports.ts");
    const data = await viewReportData(
      w.db,
      { memberId: treasurer.id },
      { subject: "money", term: "current" },
    );
    expect(data.ok, JSON.stringify(data)).toBe(true);
    expect(data.data.rows).toContainEqual(onScreen);

    // The file has the other chosen columns, in order.
    const file = await w.csv(treasurer, notes);
    expect(file.heading).toEqual(["Member", "Balance due"]);
    expect(line(file.text, "Avery Abbott")).toBeTruthy();
    for (const row of file.rows) expect(row).toHaveLength(2);
    expect(file.text.join("\n")).not.toContain("Hardship agreement");

    expect(await w.download(viewer, notes)).toEqual({
      ok: false,
      error: "forbidden",
    });
    await expect(w.run(viewer, notes)).rejects.toThrow();
  });

  it("Confirm a report with only the note on changed dues chosen has nothing to download", async () => {
    const w = await world();
    const treasurer = await w.officer(
      "Treasurer",
      "view-reports",
      "download-csvs",
      "manage-dues-and-fees",
    );
    const avery = await w.member("Avery", "Abbott");
    await w.db.insert(w.s.memberDues).values({
      memberId: avery.id,
      termId: w.term.id,
      cents: 0,
      note: "Hardship agreement",
    });

    expect(
      await w.download(treasurer, definition("money", ["dues-change-note"])),
    ).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        columns: [
          "Nothing in this report can go in a CSV. Add another column.",
        ],
      },
    });
  });
});

describe("Report builder: while its switch is off", () => {
  it("Confirm saving, renaming, deleting and downloading are refused while the report-builder switch is off", async () => {
    const w = await world({ builderOn: false });
    const viewer = await w.officer("Viewer", "view-reports", "download-csvs");
    const row = await w.insert(w.s.savedReports, {
      memberId: viewer.id,
      name: "Kept",
      subject: "members",
      columns: ["name"],
      filters: { rows: [] },
    });
    const refused = { ok: false, error: "not-found" };

    expect(await w.save(viewer)).toEqual(refused);
    expect(await w.rename(viewer, row.id, "Changed")).toEqual(refused);
    expect(await w.remove(viewer, row.id)).toEqual(refused);
    expect(await w.download(viewer, definition("members", ["name"]))).toEqual(
      refused,
    );
    expect(await w.stored()).toMatchObject([{ name: "Kept" }]);
  });

  it("Confirm the builder's addresses are behind the report-builder switch and the other reports are not", async () => {
    const { featureForPath } = await load("server/features/list.ts");
    expect(featureForPath("/reports/new")).toBe("report-builder");
    expect(featureForPath("/reports/custom")).toBe("report-builder");
    for (const path of [
      "/reports",
      "/reports/progress",
      "/reports/attendance",
      "/reports/member-details",
    ]) {
      expect(featureForPath(path), path).toBe("reports");
    }
  });
});

describe("Report builder: charts", () => {
  it("Confirm a saved report keeps its view and what its chart plots, and a change replaces them", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");
    const { listSavedReports } = await load("server/report-builder.ts");
    const { loadAccess } = await load("server/permissions/check.ts");
    const kept = async () => {
      const [report] = await listSavedReports(
        w.db,
        await loadAccess(w.db, viewer.id),
      );
      return { view: report.view, chart: report.chart };
    };
    const events = {
      ...definition("events", ["event", "date", "attended"]),
      name: "Turnout",
      shared: false,
    };
    const byWeek = { shows: "attended", forEach: "date", by: "week" };

    const r = await w.save(viewer, {
      ...events,
      view: "line",
      chart: byWeek,
    } as Parameters<typeof w.save>[1]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await kept()).toEqual({ view: "line", chart: byWeek });

    const byEvent = { shows: "attended", forEach: "event" };
    const changed = await w.save(viewer, {
      ...events,
      id: r.data.id,
      view: "bar",
      chart: byEvent,
    } as Parameters<typeof w.save>[1]);
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    expect(await kept()).toEqual({ view: "bar", chart: byEvent });

    const refused = await w.save(viewer, {
      ...events,
      id: r.data.id,
      view: "line",
      chart: { ...byWeek, by: "day" },
    } as Parameters<typeof w.save>[1]);
    expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await kept()).toEqual({ view: "bar", chart: byEvent });
  });

  it("Confirm saving a report again with no chart clears the one it had", async () => {
    const w = await world();
    const viewer = await w.officer("Viewer", "view-reports");
    const { listSavedReports } = await load("server/report-builder.ts");
    const { loadAccess } = await load("server/permissions/check.ts");
    const events = {
      ...definition("events", ["event", "date", "attended"]),
      name: "Turnout",
      shared: false,
    };
    const made = await w.save(viewer, {
      ...events,
      view: "bar",
      chart: { shows: "attended", forEach: "event" },
    } as Parameters<typeof w.save>[1]);
    expect(made.ok, JSON.stringify(made)).toBe(true);

    const again = await w.save(viewer, { ...events, id: made.data.id });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    const [report] = await listSavedReports(
      w.db,
      await loadAccess(w.db, viewer.id),
    );
    expect(report.view).toBe("table");
    expect(report.chart).toBeUndefined();
  });
});

describe("Report builder: a line chart's labels", () => {
  /** The labels and the name of a line over these dates and figures. */
  async function lineOf(by: "week" | "month", dated: [string, number][]) {
    const { chartChoice, points, chartName } = await load(
      "lib/report-chart.ts",
    );
    const choice = chartChoice(
      "line",
      { shows: "attended", forEach: "date", by },
      [
        { key: "date", label: "Date", type: "date" },
        { key: "attended", label: "Attended", type: "number" },
      ],
    );
    const list = points(
      dated.map(([date, n]) => ({
        id: date,
        cells: {
          date: { text: date, sort: date },
          attended: { text: String(n), sort: n },
        },
      })),
      choice,
    );
    return {
      labels: list.map((p: { label: string }) => p.label),
      name: chartName(list, choice),
    };
  }

  it("Confirm a week is labelled from its Sunday to its Saturday, naming both months when it crosses one", async () => {
    const line = await lineOf("week", [
      ["2027-03-02", 47],
      ["2027-04-01", 3],
    ]);
    expect(line.labels).toEqual([
      "Feb 28 – Mar 6",
      "Mar 7 – 13",
      "Mar 14 – 20",
      "Mar 21 – 27",
      "Mar 28 – Apr 3",
    ]);
    expect(line.name).toBe(
      "Attended by week, 5 weeks, highest Feb 28 – Mar 6, 47",
    );
  });

  it("Confirm every week and month has its year when the points start in two different years", async () => {
    const dated: [string, number][] = [
      ["2026-12-29", 2],
      ["2027-01-05", 3],
    ];
    const weeks = await lineOf("week", dated);
    expect(weeks.labels).toEqual([
      "Dec 27, 2026 – Jan 2, 2027",
      "Jan 3 – 9, 2027",
    ]);
    expect(weeks.name).toBe(
      "Attended by week, 2 weeks, highest Jan 3 – 9, 2027, 3",
    );
    const months = await lineOf("month", dated);
    expect(months.labels).toEqual(["Dec 2026", "Jan 2027"]);
  });
});
