// Acceptance tests for the member details report and its CSV, server side.
// Vitest + PGlite. The screens are in reports.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/reports.ts, both behind the "reports" switch, both (db,
//   actor, {}) returning refusals:
//     viewMemberDetails   a read, needs "view-reports". Data:
//                         { columns: string[],
//                           rows: { memberId: string, cells: string[] }[] }
//     downloadMemberDetails  an action, needs "view-reports" and
//                         "download-csvs". Data: { fileName, csv }. Audit action
//                         "reports.download-member-details".
//   Columns: "Name", "Account type", "Positions", then every profile field but
//   the built-in Name, in profile order, headed by the field's name. A column
//   the viewer can see for no member but themself is left out.
//
// "Now" is 2027-02-11 05:00 UTC, which is still February 10 in the chapter's
// time zone (America/Los_Angeles).
//
// Member progress, Who's behind and copying contacts (the second half of this
// file) build to this interface, written before any code:
//   server/progress.ts
//     progressReport(db, access, termId) -> { requirements, members }
//         requirements: [{ requirementId, name, kind }], one for each requirement set
//           for the term, percentage ones included (kind "percentage"), in the chapter's
//           requirement order (oldest first).
//         members: one for each member not removed who owes a requirement that term
//           (an account type's amount or an adjustment), or who has credit on a
//           requirement they owe nothing on (a "counter" row), most behind first, then by
//           name. A member who owes nothing and has no credit is not in it.
//           { memberId, name: "First Last", accountType: string | null (their account
//             type's name that term), behindOn: number (how many requirements they are
//             behind on: "behind" and "cant-meet" both count),
//             progress: { [requirementId]: Standing } with a key only for a requirement
//               they owe or have credit on, Standing being the figures memberProgress gives
//               for the same member and requirement: { target, adjusted, term, year, allTime,
//               neededByNow, status } with the same pace rule. On a percentage requirement
//               target is the events needed over the term, term the events attended, status
//               one of "behind", "on-pace", "met" or "cant-meet" (needs more than are left),
//               and the standing also has `attendance` ({ percent, total, done, left, ... }),
//             owedCents?: number }
//         `access` is the viewer's (loadAccess). It decides one thing: `owedCents`, what the
//         member still owes, is only there for a viewer with "manage-dues-and-fees"; for
//         anyone else the key is left out. It checks no permission and no feature switch.
//   server/reports.ts
//     copyContacts(db, access, { list, termId, field, filters? }) -> string[]
//         list: "member-progress" | "whos-behind" | "who-owes"; field: "email" | "phone".
//         The values of every member the list shows for the term (all of them, not a page),
//         with the filters applied, that the viewer may see: a member with no value is left
//         out, and a field the viewer may not see (profile field visibility, the member's own
//         choice where the chapter lets them choose, "manage-the-roster" seeing every one,
//         as in Member details; a field private to everyone else gives nothing, the viewer's
//         own answer included) gives an empty list. Filters, as the screens have them:
//           member-progress and whos-behind: { search?: string, show?: "everyone" | "behind"
//             | "on-pace" | "met", accountTypeId?: string }. `search` is part of a name,
//             not case sensitive. "behind" is behind on at least one requirement; "on-pace"
//             is behind on none and on pace on at least one; "met" is behind on none, on pace
//             on none and owes at least one that is met. whos-behind is always the members
//             behind on at least one requirement, whatever `show` says.
//           who-owes (the members who owe more than $0, as whoOwesReport lists them, so
//             store orders not paid count while the store is on and the viewer manages dues):
//             { search?: string, accountTypeId?: string, overdueOnly?: boolean }.
//         Who owes what has emails only. No permission or feature switch check.
//   server/actions/reports.ts   (switch "reports", unless said)
//     viewProgressReport(db, actor, { termId })   a read, needs "view-reports". Data: progressReport
//         for the actor's access.
//     downloadProgress(db, actor, { termId, filters? })   an action "reports.download-progress",
//         needs "download-csvs" and (in its work) "view-reports". Data { fileName, csv } with
//         fileName "member-progress-<term slug>.csv", built with server/csv.ts. `filters` is
//         the member-progress filters above, so the file holds what the screen shows. Columns:
//         "Member", "Behind on", one for each requirement named by it, "Owes" (only when the
//         downloader may see it, as dollars and cents, "85.00"), "Account type". A cell
//         holds the figure and the status ("9h of 20h", "Behind"; a percentage requirement
//         says what was attended, "2 of 12 attended, Behind", "No events yet, On pace",
//         "1 of 12 attended, Can't meet"; a counter is the count alone; one the member
//         doesn't owe is empty). One audit entry that holds no member
//         data (not the search words either); none for a refusal.
//     copyMemberContacts(db, actor, { list, termId, field, filters? })   a read. Needs "view-reports"
//         for "member-progress" and "whos-behind" (switch "reports") and "manage-dues-and-fees"
//         for "who-owes" (switch "dues"). Data: copyContacts for the actor's access. "who-owes"
//         with field "phone" is invalid-input.
import { randomUUID } from "node:crypto";
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Loaded when used, so a missing module fails only the tests that need it.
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
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const FILE = "members-2027-02-10.csv";
const STARTS = ["Name", "Account type", "Positions"];
const PHONE = "+1 (555) 010-0000";

type Field = {
  id: string;
  key: string | null;
  name: string;
  visibility: string;
};

async function world(switchState: "everyone" | "off" = "everyone") {
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-11T05:00:00Z"),
  );
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await db.insert(s.featureSwitches).values([
    { name: "reports", state: switchState },
    { name: "roster", state: "everyone" },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, { name: "Active" });
  const board = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const service = await insert(s.groups, { name: "Service Committee" });
  const position = async (name: string, groupId = service.id) =>
    (await insert(s.positions, { groupId, name })).id;

  const member = (
    firstName: string,
    lastName: string,
    extra: Record<string, unknown> = {},
  ) =>
    insert(s.members, {
      firstName,
      lastName,
      email: `${firstName}.${lastName}@example.test`.toLowerCase(),
      ...extra,
    });
  const hold = (memberId: string, positionId: string) =>
    db
      .insert(s.positionHolders)
      .values({ memberId, positionId, termId: term.id });
  const grant = async (memberId: string, ...permissions: string[]) => {
    const role = await insert(s.roles, {
      name: `Role ${randomUUID()}`,
    });
    for (const permission of permissions) {
      await db
        .insert(s.rolePermissions)
        .values({ roleId: role.id, permission });
    }
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId });
  };

  const admin = await member("Zed", "Admin");
  await grant(admin.id, "change-chapter-settings");
  /** A member who may see the report and download it, and nothing more. */
  const viewer = await member("Rae", "Viewer");
  await grant(viewer.id, "view-reports", "download-csvs");

  const { listProfileFields } = await load("@root/server/profile-fields.ts");
  const fields = async () => (await listProfileFields(db)) as Field[];
  const fieldId = async (key: string) =>
    (await fields()).find((f) => f.key === key)!.id;
  /** The columns the report has for someone who may see these fields. */
  const columns = async (sees: (f: Field) => boolean) => [
    ...STARTS,
    ...(await fields())
      .filter((f) => f.key !== "name" && sees(f))
      .map((f) => f.name),
  ];
  /** Adds one of the chapter's own fields, after every other. */
  const addField = async (
    name: string,
    extra: Record<string, unknown> = {},
  ) => {
    const { addProfileField } = await load(
      "@root/server/actions/profile-fields.ts",
    );
    const r = await addProfileField(
      db,
      { memberId: admin.id },
      {
        name,
        kind: "short-text",
        options: [],
        visibility: "everyone",
        whoDecides: "chapter",
        whoEdits: "member-and-officers",
        askDuringOnboarding: false,
        ...extra,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  /** A member's answer and, for a field they decide, who they show it to. */
  const answer = async (
    memberId: string,
    field: string,
    value: string | null,
    visibility: string | null = null,
  ) =>
    db
      .insert(s.profileAnswers)
      .values({ memberId, fieldId: field, value, visibility });

  const actions = () => load("@root/server/actions/reports.ts");
  const view = async (memberId: string | null) =>
    (await actions()).viewMemberDetails(db, memberId ? { memberId } : null, {});
  const download = async (memberId: string | null) =>
    (await actions()).downloadMemberDetails(
      db,
      memberId ? { memberId } : null,
      {},
    );

  /** The downloaded file, read the way a spreadsheet would. */
  const file = async (memberId: string) => {
    const r = await download(memberId);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const csv = r.data.csv as string;
    const [header, ...lines] = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
      delimiter: ",",
      skipEmptyLines: true,
    }).data;
    const rows = lines.map((cells) =>
      Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
    );
    const row = (name: string) => {
      const found = rows.find((x) => x.Name === name);
      expect(found, `a row for ${name}`).toBeTruthy();
      return found!;
    };
    return {
      fileName: r.data.fileName as string,
      csv,
      header: header!,
      lines,
      rows,
      row,
    };
  };

  /** What the report's page is given, as text, to search for hidden values. */
  const sent = async (memberId: string) => {
    const r = await view(memberId);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return JSON.stringify(r.data);
  };

  const audit = async () =>
    (await db.select().from(s.auditLog)) as {
      actorMemberId: string | null;
      action: string;
      summary: string;
      recordName: string;
    }[];
  const downloads = async () =>
    (await audit()).filter(
      (a) => a.action === "reports.download-member-details",
    );

  return {
    db,
    s,
    insert,
    term,
    types: { active },
    groups: { board, service },
    position,
    member,
    hold,
    grant,
    admin,
    viewer,
    fields,
    fieldId,
    columns,
    addField,
    answer,
    view,
    download,
    file,
    sent,
    audit,
    downloads,
  };
}

type World = Awaited<ReturnType<typeof world>>;

/**
 * Ava Lin, with an account type, two positions and answers to fields everyone,
 * officers only and nobody else may see.
 */
async function ava(w: World) {
  const m = await w.member("Ava", "Lin", {
    pronouns: "she/her",
    // Saved another way, so what comes out shows the standard form is applied.
    phone: "555.010.0000",
  });
  await w.db.insert(w.s.memberAccountTypes).values({
    memberId: m.id,
    termId: w.term.id,
    accountTypeId: w.types.active.id,
  });
  await w.hold(m.id, await w.position("Service Chair"));
  await w.hold(m.id, await w.position("Historian"));
  const major = await w.addField("Major");
  await w.answer(m.id, major, "History");
  await w.answer(m.id, await w.fieldId("home-address"), "12 Elm Street");
  await w.answer(m.id, await w.fieldId("national-id"), "NID-AVA");
  return m;
}

describe("The member details file", () => {
  it("Confirm downloading gives a file named for the chapter's date, with one row for every member not removed, in the Members page's order", async () => {
    const w = await world();
    const lin = await w.member("Ava", "Lin");
    const zhou = await w.member("Ava", "Zhou");
    // Listed and ordered by the preferred first name.
    const ben = await w.member("Zachary", "Carter", {
      preferredFirstName: "Ben",
    });
    await w.member("Abe", "Gone", { removedAt: new Date("2027-01-20") });

    const f = await w.file(w.viewer.id);

    expect(f.fileName).toBe(FILE);
    expect(f.rows.map((r) => r.Name)).toEqual([
      "Ava Lin",
      "Ava Zhou",
      "Ben Carter",
      "Rae Viewer",
      "Zed Admin",
    ]);
    expect(f.csv).not.toContain("Gone");
    const v = await w.view(w.viewer.id);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    expect(v.data.rows.map((r: { memberId: string }) => r.memberId)).toEqual([
      lin.id,
      zhou.id,
      ben.id,
      w.viewer.id,
      w.admin.id,
    ]);
  });

  it("Confirm the file holds each member's name, account type, positions and the profile fields the downloader may see, and the report shows the same columns and cells", async () => {
    const w = await world();
    await ava(w);

    const f = await w.file(w.viewer.id);

    expect(f.header).toEqual(
      await w.columns((x) => x.visibility === "everyone"),
    );
    expect(f.row("Ava Lin")).toMatchObject({
      "Account type": "Active",
      Pronouns: "she/her",
      "Contact phone": PHONE,
      "Contact email": "ava.lin@example.test",
      Major: "History",
    });
    expect(f.row("Ava Lin").Positions).toContain("Service Chair");
    expect(f.row("Ava Lin").Positions).toContain("Historian");
    expect(f.row("Rae Viewer")).toMatchObject({
      "Account type": "",
      Positions: "",
      Major: "",
    });

    const v = await w.view(w.viewer.id);
    expect(v.ok, JSON.stringify(v)).toBe(true);
    expect(v.data.columns).toEqual(f.header);
    expect(v.data.rows.map((r: { cells: string[] }) => r.cells)).toEqual(
      f.lines,
    );
  });

  it("Confirm someone who manages the roster gets every profile field, in profile order", async () => {
    const w = await world();
    await ava(w);
    await w.grant(w.admin.id, "view-reports", "download-csvs");
    await w.grant(w.viewer.id, "manage-the-roster");

    const f = await w.file(w.viewer.id);

    expect(f.header).toEqual(await w.columns(() => true));
    expect(f.row("Ava Lin")).toMatchObject({
      "Home address": "12 Elm Street",
      "National ID": "NID-AVA",
    });
  });
});

describe("Private fields", () => {
  it("Confirm a field the downloader can't see for anyone else is left out of the file and the report, their own answer included", async () => {
    const w = await world();
    await ava(w);
    await w.answer(
      w.viewer.id,
      await w.fieldId("home-address"),
      "7 Viewer Lane",
    );
    await w.answer(w.viewer.id, await w.fieldId("national-id"), "NID-RAE");

    const f = await w.file(w.viewer.id);
    const page = await w.sent(w.viewer.id);

    for (const column of ["Home address", "National ID", "Birth year"]) {
      expect(f.header).not.toContain(column);
    }
    for (const hidden of [
      "12 Elm Street",
      "NID-AVA",
      "7 Viewer Lane",
      "NID-RAE",
    ]) {
      expect(f.csv).not.toContain(hidden);
      expect(page).not.toContain(hidden);
    }
  });

  it("Confirm an executive board officer's file has the fields for officers but not the private ones", async () => {
    const w = await world();
    await ava(w);
    await w.hold(w.viewer.id, await w.position("President", w.groups.board.id));

    const f = await w.file(w.viewer.id);

    expect(f.header).toEqual(
      await w.columns(
        (x) => x.visibility === "everyone" || x.visibility === "officers",
      ),
    );
    expect(f.row("Ava Lin")["National ID"]).toBe("NID-AVA");
    expect(f.csv).not.toContain("12 Elm Street");
    expect(await w.sent(w.viewer.id)).not.toContain("12 Elm Street");
  });

  it("Confirm a member's own choice of who sees an answer is followed: a hidden cell is empty and a shared one shows", async () => {
    const w = await world();
    const pronouns = await w.fieldId("pronouns");
    const home = await w.fieldId("home-address");
    const shares = await w.member("Ava", "Lin", { pronouns: "she/her" });
    const hides = await w.member("Ben", "Carter", { pronouns: "xe/xem" });
    await w.answer(shares.id, home, "12 Elm Street", "everyone");
    await w.answer(hides.id, home, "9 Oak Road");
    await w.answer(hides.id, pronouns, null, "private");
    await w.answer(w.viewer.id, home, "7 Viewer Lane");

    const f = await w.file(w.viewer.id);
    const page = await w.sent(w.viewer.id);

    expect(f.row("Ava Lin")).toMatchObject({
      Pronouns: "she/her",
      "Home address": "12 Elm Street",
    });
    expect(f.row("Ben Carter")).toMatchObject({
      Pronouns: "",
      "Home address": "",
    });
    // The column is there for someone else, so the downloader sees their own.
    expect(f.row("Rae Viewer")["Home address"]).toBe("7 Viewer Lane");
    for (const hidden of ["xe/xem", "9 Oak Road"]) {
      expect(f.csv).not.toContain(hidden);
      expect(page).not.toContain(hidden);
    }
  });

  it("Confirm a field shown to some people is in the file only for the people in its audience", async () => {
    const w = await world();
    const diet = await w.addField("Dietary needs", {
      visibility: "some",
      audience: {
        accountTypeIds: [],
        groupIds: [w.groups.service.id],
        positionIds: [],
      },
    });
    const m = await w.member("Ava", "Lin");
    await w.answer(m.id, diet, "No peanuts");

    const outside = await w.file(w.viewer.id);
    expect(outside.header).not.toContain("Dietary needs");
    expect(outside.csv).not.toContain("No peanuts");

    await w.hold(w.viewer.id, await w.position("Cook"));
    const inside = await w.file(w.viewer.id);
    expect(inside.row("Ava Lin")["Dietary needs"]).toBe("No peanuts");
  });
});

describe("Opening the file in a spreadsheet", () => {
  it("Confirm cells a spreadsheet would run as a formula are neutralised, and phone numbers are left as they are", async () => {
    const w = await world();
    const major = await w.addField("Major");
    const formulas = [
      "=1+1",
      "+SUM(A1:A9)",
      "-2+3+cmd|' /C calc'!A0",
      "@SUM(1+1)",
      "\t=2+2",
    ];
    for (const [i, value] of formulas.entries()) {
      const m = await w.member("Pat", `Formula${i}`);
      await w.answer(m.id, major, value);
    }
    const linked = await w.member('=HYPERLINK("http://x.test")', "Named", {
      email: "named@example.test",
      phone: "+44 20 7946 0958",
    });
    await w.hold(linked.id, await w.position("@Webmaster"));
    await w.member("Pat", "Phone", { phone: PHONE });

    const f = await w.file(w.viewer.id);

    const neutralised = (cell: string | undefined, original: string) => {
      expect(cell, original).not.toMatch(/^[=+\-@\t\r]/);
      expect(cell, original).toContain(original);
    };
    for (const [i, value] of formulas.entries()) {
      neutralised(f.row(`Pat Formula${i}`).Major, value.replace(/^\t/, ""));
    }
    const named = f.rows.find((r) => r.Name!.includes("HYPERLINK"))!;
    neutralised(named.Name, '=HYPERLINK("http://x.test") Named');
    neutralised(named.Positions, "@Webmaster");
    expect(named["Contact phone"]).toBe("+44 20 7946 0958");
    expect(f.row("Pat Phone")["Contact phone"]).toBe(PHONE);
  });
});

describe("The audit log", () => {
  it("Confirm each download is recorded once, with no member details, and looking at the report is not", async () => {
    const w = await world();
    await ava(w);
    const before = (await w.audit()).length;

    expect((await w.view(w.viewer.id)).ok).toBe(true);
    expect(await w.audit()).toHaveLength(before);

    await w.file(w.viewer.id);
    const entries = await w.downloads();
    expect(await w.audit()).toHaveLength(before + 1);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actorMemberId).toBe(w.viewer.id);
    const words = `${entries[0]!.summary} ${entries[0]!.recordName}`;
    for (const detail of ["Ava", "Lin", "Rae", "@", "555", "Elm", "NID"]) {
      expect(words).not.toContain(detail);
    }

    await w.file(w.viewer.id);
    expect(await w.downloads()).toHaveLength(2);
  });
});

describe("Who is refused", () => {
  const forbidden = { ok: false, error: "forbidden" };

  it("Confirm a member with View reports but not Download CSVs sees the report and is refused the download", async () => {
    const w = await world();
    const m = await w.member("Pat", "Reader");
    await w.grant(m.id, "view-reports");

    expect((await w.view(m.id)).ok).toBe(true);
    expect(await w.download(m.id)).toEqual(forbidden);
    expect(await w.downloads()).toHaveLength(0);
  });

  it("Confirm a member without View reports, even with Download CSVs, and a signed-out visitor are refused the report and the download", async () => {
    const w = await world();
    const downloadsOnly = await w.member("Pat", "Downloader");
    await w.grant(downloadsOnly.id, "download-csvs");
    const nothing = await w.member("Pat", "Plain");

    for (const m of [downloadsOnly, nothing]) {
      expect(await w.view(m.id)).toEqual(forbidden);
      expect(await w.download(m.id)).toEqual(forbidden);
    }
    const signedOut = { ok: false, error: "not-signed-in" };
    expect(await w.view(null)).toEqual(signedOut);
    expect(await w.download(null)).toEqual(signedOut);
    expect(await w.downloads()).toHaveLength(0);
  });
});

describe("The Reports feature switch", () => {
  it("Confirm the report and the download answer not found while Reports is switched off", async () => {
    const w = await world("off");

    const notFound = { ok: false, error: "not-found" };
    expect(await w.view(w.viewer.id)).toEqual(notFound);
    expect(await w.download(w.viewer.id)).toEqual(notFound);
    expect(await w.downloads()).toHaveLength(0);
  });

  it("Confirm Reports has a feature switch covering the /reports pages, and the menu leaves Reports out while it's off", async () => {
    const list = await load("@root/server/features/list.ts");
    const { buildMenu } = await load("@root/server/menu.ts");

    expect(
      list.FEATURES.find((f: { name: string }) => f.name === "reports")?.label,
    ).toBe("Reports");
    expect(list.featureForPath("/reports")).toBe("reports");
    expect(list.featureForPath("/reports/member-details")).toBe("reports");

    const links = (on: boolean) =>
      buildMenu({
        isAdmin: true,
        can: () => true,
        isOn: (f: string) => on || f !== "reports",
      })
        .flatMap((g: { items: { href: string }[] }) => g.items)
        .map((i: { href: string }) => i.href);
    expect(links(true)).toContain("/reports");
    expect(links(false)).not.toContain("/reports");
  });
});

// ---------------------------------------------------------------------------
// Member progress, Who's behind and copying contacts
// ---------------------------------------------------------------------------

// Halfway through Spring 2027 (January 19 to May 14, 116 days) in the chapter's
// default time zone (UTC): 58 days have gone, so what's needed by now is exactly
// half of a target.
const HALFWAY = new Date("2027-03-18T00:00:00Z");
const H = 60; // minutes in an hour

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function progressWorld(
  switches: { reports?: string; dues?: string } = {},
) {
  (await load("@root/server/clock.ts")).pinClock(HALFWAY);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq } = await load("drizzle-orm");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db.insert(s.featureSwitches).values([
    { name: "reports", state: switches.reports ?? "everyone" },
    { name: "dues", state: switches.dues ?? "everyone" },
  ]);
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, { name: "Active" });
  const pnm = await insert(s.accountTypes, { name: "PNM" });

  const member = async (
    firstName: string,
    lastName: string,
    typeId?: string,
    extra: Record<string, unknown> = {},
  ) => {
    const m = await insert(s.members, {
      firstName,
      lastName,
      email: `${firstName}.${lastName}@example.test`.toLowerCase(),
      ...extra,
    });
    if (typeId) {
      await db.insert(s.memberAccountTypes).values({
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    }
    return m;
  };
  /** A member with these permissions this term and no account type. */
  const officer = async (
    firstName: string,
    lastName: string,
    ...permissions: string[]
  ) => {
    const m = await member(firstName, lastName);
    const role = await insert(s.roles, { name: `Role ${randomUUID()}` });
    for (const permission of permissions) {
      await db
        .insert(s.rolePermissions)
        .values({ roleId: role.id, permission });
    }
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: m.id });
    return m;
  };
  let made = 0;
  /** A requirement set for the term, listed in the order they're made. */
  const requirement = async (
    name: string,
    kind: "hours" | "count" | "counter" | "percentage",
    targets: [accountTypeId: string, amount: number][] = [],
  ) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind,
      createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, ++made)),
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    for (const [accountTypeId, amount] of targets) {
      await db.insert(s.requirementTargets).values({
        requirementId: r.id,
        termId: term.id,
        accountTypeId,
        amount,
      });
    }
    return r;
  };
  const credit = (requirementId: string, memberId: string, amount: number) =>
    insert(s.credits, {
      requirementId,
      termId: term.id,
      memberId,
      amount,
      createdAt: new Date("2027-03-01T00:00:00Z"),
    });

  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const accessOf = (memberId: string) => loadAccess(db, memberId);
  const progress = await load("@root/server/progress.ts");
  // Loaded when first used, so a test that only needs the progress report
  // doesn't fail on the module that copies contacts.
  const reads = {
    copyContacts: async (...args: unknown[]) =>
      (await load("@root/server/reports.ts")).copyContacts(...args),
  };
  const actions = await load("@root/server/actions/reports.ts");
  const duesActions = await load("@root/server/actions/dues.ts");

  const treasurer = await officer("Tess", "Treasurer", "manage-dues-and-fees");
  const setDues = async (accountTypeId: string, amount: string) => {
    const r = await duesActions.setDues(
      db,
      { memberId: treasurer.id },
      {
        termId: term.id,
        dueOn: "2027-03-01",
        amounts: [{ accountTypeId, amount }],
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  /** A payment toward the term's dues. */
  const pay = async (memberId: string, amount: string) => {
    const r = await duesActions.recordPayment(
      db,
      { memberId: treasurer.id },
      {
        memberId,
        charge: { kind: "dues", termId: term.id },
        amount,
        paidOn: "2027-03-10",
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const addFee = async (memberIds: string[], amount: string, dueOn: string) => {
    const r = await duesActions.addFee(
      db,
      { memberId: treasurer.id },
      { name: "Spring formal", amount, dueOn, memberIds },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };

  const report = async (viewerId: string) =>
    (await progress.progressReport(db, await accessOf(viewerId), term.id)) as {
      requirements: { requirementId: string; name: string; kind: string }[];
      members: {
        memberId: string;
        name: string;
        accountType: string | null;
        behindOn: number;
        owedCents?: number;
        progress: Record<string, Any>;
      }[];
    };
  const copy = async (
    viewerId: string,
    input: { list: string; field?: string; filters?: object },
  ) =>
    (await reads.copyContacts(db, await accessOf(viewerId), {
      termId: term.id,
      field: "email",
      ...input,
    })) as string[];
  const actorOf = (who: { id: string } | null) =>
    who ? { memberId: who.id } : null;
  const download = (who: { id: string } | null, input: object = {}) =>
    actions.downloadProgress(db, actorOf(who), { termId: term.id, ...input });
  /** The downloaded file, read the way a spreadsheet would. */
  const file = async (who: { id: string }, input: object = {}) => {
    const r = await download(who, input);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const csv = r.data.csv as string;
    const [header, ...lines] = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
      delimiter: ",",
      skipEmptyLines: true,
    }).data;
    const rows = lines.map((cells) =>
      Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
    ) as Record<string, string>[];
    return {
      fileName: r.data.fileName as string,
      csv,
      header: header!,
      rows,
      names: rows.map((x) => x.Member!).sort(),
      row: (name: string) => {
        const found = rows.find((x) => x.Member === name);
        expect(found, `a row for ${name}`).toBeTruthy();
        return found!;
      },
    };
  };
  const audit = async () =>
    (await db.select().from(s.auditLog)) as {
      actorMemberId: string | null;
      action: string;
      summary: string;
      recordName: string;
    }[];
  const downloads = async () =>
    (await audit()).filter((a) => a.action === "reports.download-progress");

  return {
    db,
    s,
    eq,
    insert,
    term,
    active,
    pnm,
    member,
    officer,
    requirement,
    credit,
    treasurer,
    setDues,
    pay,
    addFee,
    accessOf,
    report,
    copy,
    download,
    file,
    audit,
    downloads,
    actions,
    reads,
    progress,
  };
}

type ProgressWorld = Awaited<ReturnType<typeof progressWorld>>;

const PHONES: Record<string, string> = {
  ava: "+1 (555) 010-0001",
  ben: "+1 (555) 010-0002",
  dee: "+1 (555) 010-0004",
  pia: "+1 (555) 010-0005",
  fay: "+1 (555) 010-0006",
  eve: "+1 (555) 010-0007",
};

/**
 * Five members who owe a requirement, and two who don't count:
 *   Ava  Active, Service 9h of 20h (behind), Interviews 3 of 6 (on pace)
 *   Ben  Active, Service 10h of 20h (on pace), Interviews 6 of 6 (met)
 *   Cy   Active, everything met, and 4 on Visits, which has no target (no phone)
 *   Dee  Active, no credit: behind on Service and on Interviews
 *   Pia  PNM, no credit: behind on Service (10h), and owes Attendance (80%) with no events yet
 *   Eve  no account type, owes nothing; Fay removed from the chapter
 * The term is halfway through, so each figure is exact.
 */
async function scene(w: ProgressWorld) {
  const service = await w.requirement("Service", "hours", [
    [w.active.id, 20 * H],
    [w.pnm.id, 10 * H],
  ]);
  const interviews = await w.requirement("Interviews", "count", [
    [w.active.id, 6],
  ]);
  const visits = await w.requirement("Visits", "counter");
  const attendance = await w.requirement("Attendance", "percentage", [
    [w.pnm.id, 80],
  ]);
  const ava = await w.member("Ava", "Alpha", w.active.id, {
    // Saved another way: copied in the standard form like the rest.
    phone: "5550100001",
  });
  const ben = await w.member("Ben", "Bravo", w.active.id, {
    phone: PHONES.ben,
  });
  const cy = await w.member("Cy", "Charlie", w.active.id);
  const dee = await w.member("Dee", "Delta", w.active.id, {
    phone: PHONES.dee,
  });
  const pia = await w.member("Pia", "Pnm", w.pnm.id, { phone: PHONES.pia });
  const eve = await w.member("Eve", "Echo", undefined, { phone: PHONES.eve });
  const fay = await w.member("Fay", "Foxtrot", w.active.id, {
    phone: PHONES.fay,
    removedAt: new Date("2027-01-20T00:00:00Z"),
  });
  await w.credit(service.id, ava.id, 9 * H);
  await w.credit(interviews.id, ava.id, 3);
  await w.credit(service.id, ben.id, 10 * H);
  await w.credit(interviews.id, ben.id, 6);
  await w.credit(service.id, cy.id, 20 * H);
  await w.credit(interviews.id, cy.id, 6);
  await w.credit(visits.id, cy.id, 4);
  await w.credit(service.id, fay.id, 5 * H);
  return {
    service,
    interviews,
    visits,
    attendance,
    ava,
    ben,
    cy,
    dee,
    pia,
    eve,
    fay,
  };
}

describe("The member progress report", () => {
  it("Confirm the report has a row for every member who owes a requirement this term, with progress, target and status on each requirement they owe, and none for removed members or members who owe nothing", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");

    const report = await w.report(reader.id);

    expect(report.requirements).toEqual([
      expect.objectContaining({
        requirementId: x.service.id,
        name: "Service",
        kind: "hours",
      }),
      expect.objectContaining({
        requirementId: x.interviews.id,
        name: "Interviews",
        kind: "count",
      }),
      expect.objectContaining({
        requirementId: x.visits.id,
        name: "Visits",
        kind: "counter",
      }),
      expect.objectContaining({
        requirementId: x.attendance.id,
        name: "Attendance",
        kind: "percentage",
      }),
    ]);
    expect(report.members.map((m) => m.memberId).sort()).toEqual(
      [x.ava, x.ben, x.cy, x.dee, x.pia].map((m) => m.id).sort(),
    );
    const by = (id: string) => report.members.find((m) => m.memberId === id)!;

    expect(by(x.ava.id)).toMatchObject({
      name: "Ava Alpha",
      accountType: "Active",
    });
    expect(by(x.ava.id).progress[x.service.id]).toMatchObject({
      target: 20 * H,
      term: 9 * H,
      neededByNow: 10 * H,
      status: "behind",
    });
    expect(by(x.ava.id).progress[x.interviews.id]).toMatchObject({
      target: 6,
      term: 3,
      status: "on-pace",
    });
    expect(by(x.ava.id).progress[x.visits.id]).toBeUndefined();
    expect(by(x.ben.id).progress[x.service.id]).toMatchObject({
      term: 10 * H,
      status: "on-pace",
    });
    expect(by(x.ben.id).progress[x.interviews.id]).toMatchObject({
      status: "met",
    });
    expect(by(x.cy.id).progress[x.service.id]).toMatchObject({
      status: "met",
    });
    // Credit on a requirement they owe nothing on is a counter row.
    expect(by(x.cy.id).progress[x.visits.id]).toMatchObject({
      target: null,
      term: 4,
      status: "counter",
    });
    // Nobody credited still owes it: behind, with 0 done.
    expect(by(x.dee.id).progress[x.service.id]).toMatchObject({
      target: 20 * H,
      term: 0,
      status: "behind",
    });
    expect(by(x.pia.id)).toMatchObject({ accountType: "PNM" });
    expect(by(x.pia.id).progress[x.service.id]).toMatchObject({
      target: 10 * H,
      neededByNow: 5 * H,
      status: "behind",
    });
    expect(by(x.pia.id).progress[x.interviews.id]).toBeUndefined();

    // A percentage requirement is a row for each member who owes it. With no
    // events in the term yet nobody has missed one: nothing needed, on pace.
    expect(by(x.pia.id).progress[x.attendance.id]).toMatchObject({
      target: 0,
      term: 0,
      status: "on-pace",
      attendance: { percent: 80, total: 0 },
    });
    for (const m of [x.ava, x.ben, x.cy, x.dee]) {
      expect(by(m.id).progress[x.attendance.id]).toBeUndefined();
    }

    const text = JSON.stringify(report);
    expect(text).not.toContain("Foxtrot");
    expect(text).not.toContain("Echo");
  });

  it("Confirm each member's figures are the ones memberProgress gives them, so the report uses the same pace rule", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");

    const report = await w.report(reader.id);

    expect(report.members.length).toBeGreaterThan(0);
    for (const m of report.members) {
      const rows = (await w.progress.memberProgress(w.db, {
        memberId: m.memberId,
        termId: w.term.id,
      })) as Any[];
      expect(Object.keys(m.progress).sort()).toEqual(
        rows.map((r) => r.requirementId).sort(),
      );
      for (const r of rows) {
        expect(m.progress[r.requirementId]).toMatchObject({
          target: r.target,
          adjusted: r.adjusted,
          term: r.term,
          year: r.year,
          allTime: r.allTime,
          neededByNow: r.neededByNow,
          status: r.status,
        });
      }
    }
  });

  it("Confirm each member has the number of requirements they are behind on, and the most behind come first", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");

    const report = await w.report(reader.id);

    const behindOn = Object.fromEntries(
      report.members.map((m) => [m.memberId, m.behindOn]),
    );
    expect(behindOn).toEqual({
      [x.dee.id]: 2,
      [x.ava.id]: 1,
      [x.pia.id]: 1,
      [x.ben.id]: 0,
      [x.cy.id]: 0,
    });
    // Most behind first, then by name.
    expect(report.members.map((m) => m.name)).toEqual([
      "Dee Delta",
      "Ava Alpha",
      "Pia Pnm",
      "Ben Bravo",
      "Cy Charlie",
    ]);
  });

  it("Confirm a member whose percentage requirement can no longer be met has the status cant-meet, counts as behind on it, and shows as Can't meet in the file and in the Behind filter", async () => {
    const w = await progressWorld();
    const attendance = await w.requirement("Attendance", "percentage", [
      [w.active.id, 80],
    ]);
    const cam = await w.member("Cam", "Cantmeet", w.active.id);
    const ona = await w.member("Ona", "Onpace", w.active.id);
    // Twelve meetings this term: nine over and closed, three still to come.
    // Ona went to all nine, Cam to the first only. 80% of 12 is 10 meetings:
    // Cam would need 9 more but only 3 are left, Ona needs 1 of the 3.
    for (let i = 0; i < 12; i++) {
      const done = i < 9;
      const startsAt = new Date(
        done
          ? `2027-02-0${i + 1}T18:00:00Z`
          : `2027-04-${String(i - 3).padStart(2, "0")}T18:00:00Z`,
      );
      const meeting = await w.insert(w.s.events, {
        title: `Meeting ${i + 1}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: done ? startsAt : null,
        closeApprovedAt: done ? startsAt : null,
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: meeting.id,
        kind: "attending",
        position: 0,
        requirementId: attendance.id,
        amount: 1,
      });
      if (!done) continue;
      for (const who of i === 0 ? [cam, ona] : [ona]) {
        await w.db.insert(w.s.eventAttendanceDecisions).values({
          eventId: meeting.id,
          memberId: who.id,
          decision: "approved",
        });
      }
    }
    const reader = await w.officer(
      "Rae",
      "Reader",
      "view-reports",
      "download-csvs",
    );

    const report = await w.report(reader.id);

    const by = (id: string) => report.members.find((m) => m.memberId === id)!;
    expect(by(cam.id).progress[attendance.id]).toMatchObject({
      target: 10,
      term: 1,
      status: "cant-meet",
      attendance: { percent: 80, total: 12, left: 3 },
    });
    expect(by(ona.id).progress[attendance.id]).toMatchObject({
      term: 9,
      status: "on-pace",
    });
    // Can't meet is behind, and worse.
    expect(by(cam.id).behindOn).toBe(1);
    expect(by(ona.id).behindOn).toBe(0);
    expect(report.members.map((m) => m.name)).toEqual([
      "Cam Cantmeet",
      "Ona Onpace",
    ]);

    const all = await w.file(reader);
    expect(all.row("Cam Cantmeet")).toMatchObject({
      "Behind on": "1",
      Attendance: "1 of 12 attended, Can't meet",
    });
    expect(all.row("Ona Onpace").Attendance).toBe("9 of 12 attended, On pace");
    const behind = await w.file(reader, { filters: { show: "behind" } });
    expect(behind.names).toEqual(["Cam Cantmeet"]);
    const emails = ["cam.cantmeet@example.test"];
    expect(
      await w.copy(reader.id, {
        list: "member-progress",
        filters: { show: "behind" },
      }),
    ).toEqual(emails);
    expect(await w.copy(reader.id, { list: "whos-behind" })).toEqual(emails);
  });

  it("Confirm a chapter with no requirements this term has an empty report", async () => {
    const w = await progressWorld();
    await w.member("Ava", "Alpha", w.active.id);
    const reader = await w.officer("Rae", "Reader", "view-reports");

    const report = await w.report(reader.id);

    expect(report.requirements).toEqual([]);
    expect(report.members).toEqual([]);
  });

  it("Confirm what a member still owes is in the report only for someone who handles money, and everyone else's report leaves the key out", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    await w.setDues(w.active.id, "85.00");
    await w.pay(x.ava.id, "30.00");
    const money = await w.officer(
      "Mo",
      "Money",
      "view-reports",
      "manage-dues-and-fees",
    );
    const reader = await w.officer("Rae", "Reader", "view-reports");

    const owes = Object.fromEntries(
      (await w.report(money.id)).members.map((m) => [m.memberId, m.owedCents]),
    );
    expect(owes).toEqual({
      [x.ava.id]: 5500,
      [x.ben.id]: 8500,
      [x.cy.id]: 8500,
      [x.dee.id]: 8500,
      // A PNM whose account type pays no dues owes $0.00.
      [x.pia.id]: 0,
    });

    for (const m of (await w.report(reader.id)).members) {
      expect(m).not.toHaveProperty("owedCents");
    }
    const read = await w.actions.viewProgressReport(
      w.db,
      { memberId: reader.id },
      { termId: w.term.id },
    );
    expect(read.ok, JSON.stringify(read)).toBe(true);
    expect(JSON.stringify(read.data)).not.toContain("owedCents");
    const moneyRead = await w.actions.viewProgressReport(
      w.db,
      { memberId: money.id },
      { termId: w.term.id },
    );
    expect(moneyRead.data.members[0]).toHaveProperty("owedCents");
  });
});

describe("Who may read the member progress report", () => {
  const forbidden = { ok: false, error: "forbidden" };

  it("Confirm View reports opens the report, and Download CSVs or Manage dues and fees alone, a plain member and a signed-out visitor are refused", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const downloader = await w.officer("Dan", "Downer", "download-csvs");
    const money = await w.officer(
      "Mo",
      "Money",
      "manage-dues-and-fees",
      "download-csvs",
    );
    const plain = await w.member("Pat", "Plain");
    const view = (who: { id: string } | null) =>
      w.actions.viewProgressReport(w.db, who ? { memberId: who.id } : null, {
        termId: w.term.id,
      });

    const ok = await view(reader);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(ok.data.members.length).toBeGreaterThan(0);
    for (const who of [downloader, money, plain]) {
      expect(await view(who)).toEqual(forbidden);
    }
    expect(await view(null)).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm the report answers not found while Reports is switched off, even for an admin", async () => {
    const w = await progressWorld({ reports: "off" });
    await scene(w);
    const admin = await w.member("Zed", "Admin");
    await w.insert(w.s.admins, { memberId: admin.id });

    const r = await w.actions.viewProgressReport(
      w.db,
      { memberId: admin.id },
      { termId: w.term.id },
    );

    expect(r).toEqual({ ok: false, error: "not-found" });
  });
});

describe("Who's behind", () => {
  const whosBehindOf = async (report: unknown) =>
    (await load("@root/lib/whos-behind.ts")).whosBehind(report) as Any[];
  /** The rows as the Overview tab has them, for someone with View reports. */
  const listed = async (w: ProgressWorld) => {
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const report = await w.report(reader.id);
    return { report, rows: await whosBehindOf(report) };
  };
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name);
  /** A day-long event giving credit, with these members signed up. */
  const eventOn = async (
    w: ProgressWorld,
    day: string,
    requirementId: string,
    amount: number,
    memberIds: string[],
  ) => {
    const e = await w.insert(w.s.events, {
      title: `Event ${day}`,
      startsAt: new Date(`${day}T14:00:00Z`),
      endsAt: new Date(`${day}T16:00:00Z`),
    });
    await w.db.insert(w.s.eventCredits).values({
      eventId: e.id,
      kind: "attending",
      position: 0,
      requirementId,
      amount,
    });
    for (const memberId of memberIds) {
      await w.db.insert(w.s.eventSignUps).values({ eventId: e.id, memberId });
    }
  };

  it("Confirm it lists only members behind on something, most requirements behind first, then the furthest behind, each with their account type and those requirements", async () => {
    const w = await progressWorld();
    const x = await scene(w);

    const { report, rows } = await listed(w);

    // Dee is behind on two. Pia, with none of 5h needed by now, is further
    // behind than Ava, with 9h of 10h, though Ava comes first by name.
    expect(rows.map((r) => r.memberId)).toEqual(
      [x.dee, x.pia, x.ava].map((m) => m.id),
    );
    const initials = (id: string) =>
      report.members.find((m) => m.memberId === id)!;
    const dee = rows[0]!;
    expect({
      ...dee,
      requirements: [...dee.requirements].sort(byName),
    }).toEqual({
      memberId: x.dee.id,
      name: "Dee Delta",
      initials: (initials(x.dee.id) as Any).initials,
      accountType: "Active",
      behindOn: 2,
      requirements: [
        { name: "Interviews", color: "blue" },
        { name: "Service", color: "blue" },
      ],
      waiting: null,
    });
    // Ava is on pace for Interviews, so it isn't named.
    expect(rows[2]).toMatchObject({
      accountType: "Active",
      behindOn: 1,
      requirements: [{ name: "Service", color: "blue" }],
    });
    expect(rows[1]).toMatchObject({ accountType: "PNM", behindOn: 1 });
  });

  it("Confirm a member who can no longer meet a percentage counts as behind", async () => {
    const w = await progressWorld();
    const meetings = await w.requirement("Meetings", "percentage", [
      [w.active.id, 75],
    ]);
    const cam = await w.member("Cam", "Cantmeet", w.active.id);
    // Two missed and two to come: 3 of 4 can't be reached.
    for (const [day, closed] of [
      ["2027-02-01", true],
      ["2027-02-02", true],
      ["2027-04-01", false],
      ["2027-04-02", false],
    ] as const) {
      const startsAt = new Date(`${day}T18:00:00Z`);
      const at = closed ? startsAt : null;
      const e = await w.insert(w.s.events, {
        title: "Meeting",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: at,
        closeApprovedAt: at,
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: meetings.id,
        amount: 1,
      });
    }

    const { report, rows } = await listed(w);

    expect(report.members[0]!.progress[meetings.id]).toMatchObject({
      status: "cant-meet",
    });
    expect(rows).toMatchObject([
      { memberId: cam.id, behindOn: 1, requirements: [{ name: "Meetings" }] },
    ]);
  });

  it("Confirm hours waiting to be counted are said only for requirements the member is behind on, never hours only signed up for, and match the member's own figure", async () => {
    const w = await progressWorld();
    const service = await w.requirement("Service", "hours", [
      [w.active.id, 20 * H],
    ]);
    const interviews = await w.requirement("Interviews", "count", [
      [w.active.id, 6],
    ]);
    const walt = await w.member("Walt", "Waiting", w.active.id);
    const sig = await w.member("Sig", "Signedup", w.active.id);
    const pat = await w.member("Pat", "Pace", w.active.id);
    for (const m of [walt, sig]) await w.credit(interviews.id, m.id, 6);
    // Walt's waiting hours would put him on pace. He's still listed, with the
    // hours said, since nothing has counted them yet.
    await w.credit(service.id, walt.id, 9 * H);
    await w.credit(service.id, pat.id, 10 * H);
    // Over and not closed; then one still to come.
    await eventOn(w, "2027-03-01", service.id, 3 * H, [walt.id, pat.id]);
    await eventOn(w, "2027-04-01", service.id, 2 * H, [
      walt.id,
      sig.id,
      pat.id,
    ]);

    const { rows } = await listed(w);

    const of = (id: string) => rows.find((r) => r.memberId === id);
    expect(of(walt.id)).toMatchObject({
      behindOn: 1,
      waiting: "3h of Service waiting to be counted",
    });
    const own = (await w.progress.memberProgress(w.db, {
      memberId: walt.id,
      termId: w.term.id,
    })) as Any[];
    expect(own.find((r) => r.requirementId === service.id)).toMatchObject({
      waiting: 3 * H,
      signedUp: 2 * H,
    });
    expect(of(sig.id)).toMatchObject({ behindOn: 1, waiting: null });
    // Behind on Interviews only: their waiting Service hours aren't the point.
    expect(of(pat.id)).toMatchObject({
      requirements: [{ name: "Interviews" }],
      waiting: null,
    });
  });

  it("Confirm waiting hours are said only for the three requirements named, so none when they wait on a fourth", async () => {
    const w = await progressWorld();
    const made = [];
    for (const name of ["Service", "Fellowship", "Leadership", "Outreach"]) {
      made.push(await w.requirement(name, "hours", [[w.active.id, 20 * H]]));
    }
    const fourth = await w.member("Fay", "Fourth", w.active.id);
    const both = await w.member("Bo", "Both", w.active.id);
    await eventOn(w, "2027-03-01", made[3]!.id, 3 * H, [fourth.id, both.id]);
    await eventOn(w, "2027-03-02", made[0]!.id, 2 * H, [both.id]);

    const { rows } = await listed(w);

    const of = (id: string) => rows.find((r) => r.memberId === id);
    expect(of(fourth.id)).toMatchObject({ behindOn: 4, waiting: null });
    expect(of(both.id)).toMatchObject({
      behindOn: 4,
      waiting: "2h of Service waiting to be counted",
    });
  });

  it("Confirm the list is empty when no one is behind", async () => {
    const w = await progressWorld();
    expect((await listed(w)).rows).toEqual([]);
    const service = await w.requirement("Service", "hours", [
      [w.active.id, 20 * H],
    ]);
    const ben = await w.member("Ben", "Bravo", w.active.id);
    await w.credit(service.id, ben.id, 20 * H);
    const reader = await w.officer("Ray", "Reader", "view-reports");
    expect(await whosBehindOf(await w.report(reader.id))).toEqual([]);
  });
});

describe("The member progress file", () => {
  const HEADER = [
    "Member",
    "Behind on",
    "Service",
    "Interviews",
    "Visits",
    "Attendance",
  ];

  it("Confirm downloading gives a file named for the term with a row for every member the report lists, and each figure with its status in the requirement's column", async () => {
    const w = await progressWorld();
    await scene(w);
    const downloader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );

    const f = await w.file(downloader);

    expect(f.fileName).toBe("member-progress-spring-2027.csv");
    expect(f.header).toEqual([...HEADER, "Account type"]);
    expect(f.names).toEqual([
      "Ava Alpha",
      "Ben Bravo",
      "Cy Charlie",
      "Dee Delta",
      "Pia Pnm",
    ]);
    const ava = f.row("Ava Alpha");
    expect(ava["Behind on"]).toBe("1");
    expect(ava["Account type"]).toBe("Active");
    expect(ava.Service).toContain("9h of 20h");
    expect(ava.Service).toContain("Behind");
    expect(ava.Interviews).toContain("3 of 6");
    expect(ava.Interviews).toContain("On pace");
    // A requirement they don't owe is empty.
    expect(ava.Visits).toBe("");
    expect(f.row("Dee Delta")["Behind on"]).toBe("2");
    expect(f.row("Ben Bravo").Interviews).toContain("Met");
    // A counter is the count alone.
    expect(f.row("Cy Charlie").Visits).toBe("4");
    expect(f.row("Pia Pnm").Service).toContain("0h of 10h");
    expect(f.row("Pia Pnm").Interviews).toBe("");
    // A percentage requirement says what was attended, then the status.
    expect(f.row("Pia Pnm").Attendance).toBe("No events yet, On pace");
    expect(ava.Attendance).toBe("");
    expect(f.csv).not.toContain("Foxtrot");
    expect(f.csv).not.toContain("Echo");
  });

  it("Confirm Owes is a column only for a downloader who handles money", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    await w.setDues(w.active.id, "85.00");
    await w.pay(x.ava.id, "30.00");
    const money = await w.officer(
      "Mo",
      "Money",
      "view-reports",
      "download-csvs",
      "manage-dues-and-fees",
    );
    const reader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );

    const withOwes = await w.file(money);
    const without = await w.file(reader);

    expect(withOwes.header).toEqual([...HEADER, "Owes", "Account type"]);
    expect(withOwes.row("Ava Alpha").Owes).toBe("55.00");
    expect(withOwes.row("Cy Charlie").Owes).toBe("85.00");
    expect(withOwes.row("Pia Pnm").Owes).toBe("0.00");
    expect(without.header).toEqual([...HEADER, "Account type"]);
    expect(without.csv).not.toContain("55.00");
  });

  it("Confirm the search and filters the screen has are applied to the file, every member they match and not a page of the list", async () => {
    const w = await progressWorld();
    await scene(w);
    const downloader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );
    const names = async (filters: object) =>
      (await w.file(downloader, { filters })).names;

    expect(await names({})).toHaveLength(5);
    expect(await names({ show: "everyone" })).toHaveLength(5);
    expect(await names({ search: "DELTA" })).toEqual(["Dee Delta"]);
    expect(await names({ show: "behind" })).toEqual([
      "Ava Alpha",
      "Dee Delta",
      "Pia Pnm",
    ]);
    // On pace: behind on nothing, on pace on something.
    expect(await names({ show: "on-pace" })).toEqual(["Ben Bravo"]);
    // Met everything: Visits has no target, so it doesn't count against it.
    expect(await names({ show: "met" })).toEqual(["Cy Charlie"]);
    expect(await names({ accountTypeId: w.pnm.id })).toEqual(["Pia Pnm"]);
    expect(await names({ accountTypeId: w.active.id })).toEqual([
      "Ava Alpha",
      "Ben Bravo",
      "Cy Charlie",
      "Dee Delta",
    ]);
    expect(
      await names({
        show: "behind",
        accountTypeId: w.active.id,
        search: "a",
      }),
    ).toEqual(["Ava Alpha", "Dee Delta"]);
  });

  it("Confirm cells a spreadsheet would run as a formula are neutralised", async () => {
    const w = await progressWorld();
    await scene(w);
    await w.member("=SUM(1+1)", "Formula", w.active.id);
    const downloader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );

    const f = await w.file(downloader);

    const cell = f.names.find((n) => n.includes("SUM(1+1)"));
    expect(cell).toBeTruthy();
    expect(cell).not.toMatch(/^[=+\-@\t\r]/);
  });

  it("Confirm each download is recorded once with no member details, the words searched for included, and looking at the report or a refused download is not", async () => {
    const w = await progressWorld();
    await scene(w);
    const downloader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const before = (await w.audit()).length;

    expect((await w.report(reader.id)).members.length).toBeGreaterThan(0);
    expect(
      (
        await w.actions.viewProgressReport(
          w.db,
          { memberId: reader.id },
          { termId: w.term.id },
        )
      ).ok,
    ).toBe(true);
    expect(await w.download(reader)).toEqual({ ok: false, error: "forbidden" });
    expect(await w.audit()).toHaveLength(before);

    await w.file(downloader, { filters: { search: "Delta", show: "behind" } });
    const entries = await w.downloads();
    expect(await w.audit()).toHaveLength(before + 1);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actorMemberId).toBe(downloader.id);
    const words = `${entries[0]!.summary} ${entries[0]!.recordName}`;
    for (const detail of [
      "Ava",
      "Dee",
      "Delta",
      "Alpha",
      "Pia",
      "@",
      "example",
      "555",
    ]) {
      expect(words).not.toContain(detail);
    }

    await w.file(downloader);
    expect(await w.downloads()).toHaveLength(2);
  });

  it("Confirm a search over 200 characters is refused with 'Keep the search to 200 characters or fewer.', and one of 200 is fine", async () => {
    const w = await progressWorld();
    await scene(w);
    const downloader = await w.officer(
      "Dan",
      "Downer",
      "view-reports",
      "download-csvs",
    );

    const refused = await w.download(downloader, {
      filters: { search: "x".repeat(201) },
    });
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe("invalid-input");
    expect(JSON.stringify(refused.fieldErrors)).toContain(
      "Keep the search to 200 characters or fewer.",
    );
    expect(JSON.stringify(refused.fieldErrors)).not.toContain(
      "Use 200 characters or fewer",
    );
    expect(await w.downloads()).toHaveLength(0);
    expect(
      (await w.download(downloader, { filters: { search: "x".repeat(200) } }))
        .ok,
    ).toBe(true);
  });

  it("Confirm the file needs both View reports and Download CSVs, and a signed-out visitor is refused", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const downloadsOnly = await w.officer("Dan", "Downer", "download-csvs");
    const money = await w.officer(
      "Mo",
      "Money",
      "manage-dues-and-fees",
      "download-csvs",
    );
    const plain = await w.member("Pat", "Plain");

    for (const who of [reader, downloadsOnly, money, plain]) {
      expect(await w.download(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.download(null)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.downloads()).toHaveLength(0);
  });

  it("Confirm the download answers not found while Reports is switched off, even for an admin, and records nothing", async () => {
    const w = await progressWorld({ reports: "off" });
    await scene(w);
    const admin = await w.member("Zed", "Admin");
    await w.insert(w.s.admins, { memberId: admin.id });

    expect(await w.download(admin)).toEqual({ ok: false, error: "not-found" });
    expect(await w.downloads()).toHaveLength(0);
  });
});

describe("Copying contacts", () => {
  const emails = (...names: string[]) =>
    names.map((n) => `${n.toLowerCase().replace(" ", ".")}@example.test`);

  it("Confirm Member progress copies every member its table lists, not removed members or members who owe nothing, and the search and filters narrow it", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const copy = async (filters?: object) =>
      (await w.copy(reader.id, { list: "member-progress", filters })).sort();

    expect(await copy()).toEqual(
      emails("Ava Alpha", "Ben Bravo", "Cy Charlie", "Dee Delta", "Pia Pnm"),
    );
    expect(await copy({ search: "delta" })).toEqual(emails("Dee Delta"));
    expect(await copy({ show: "behind" })).toEqual(
      emails("Ava Alpha", "Dee Delta", "Pia Pnm"),
    );
    expect(await copy({ show: "on-pace" })).toEqual(emails("Ben Bravo"));
    expect(await copy({ show: "met" })).toEqual(emails("Cy Charlie"));
    expect(await copy({ accountTypeId: w.pnm.id })).toEqual(emails("Pia Pnm"));
    expect(await copy({ show: "behind", accountTypeId: w.active.id })).toEqual(
      emails("Ava Alpha", "Dee Delta"),
    );
  });

  it("Confirm Copy phones gives the phone number of each listed member who has one", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const phones = async (filters?: object) =>
      (
        await w.copy(reader.id, {
          list: "member-progress",
          field: "phone",
          filters,
        })
      ).sort();

    // Cy has no phone, Fay is removed and Eve owes nothing.
    expect(await phones()).toEqual(
      [PHONES.ava, PHONES.ben, PHONES.dee, PHONES.pia].sort(),
    );
    expect(await phones({ show: "behind" })).toEqual(
      [PHONES.ava, PHONES.dee, PHONES.pia].sort(),
    );
    expect(await phones({ show: "met" })).toEqual([]);
  });

  it("Confirm Who's behind copies everyone behind on at least one requirement", async () => {
    const w = await progressWorld();
    await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const copy = async (filters?: object, field = "email") =>
      (await w.copy(reader.id, { list: "whos-behind", field, filters })).sort();

    expect(await copy()).toEqual(emails("Ava Alpha", "Dee Delta", "Pia Pnm"));
    // It is always the members behind, whatever "Show" says.
    expect(await copy({ show: "met" })).toEqual(
      emails("Ava Alpha", "Dee Delta", "Pia Pnm"),
    );
    expect(await copy({ accountTypeId: w.active.id })).toEqual(
      emails("Ava Alpha", "Dee Delta"),
    );
    expect(await copy(undefined, "phone")).toEqual(
      [PHONES.ava, PHONES.dee, PHONES.pia].sort(),
    );
  });

  it("Confirm Who owes what copies the email of every member who owes, and the search, account type and overdue filters narrow it", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    // Active dues were due March 1, before "now"; Pia's fee is due later.
    await w.setDues(w.active.id, "85.00");
    await w.addFee([x.pia.id], "10.00", "2027-04-01");
    await w.pay(x.ben.id, "85.00");
    const money = await w.officer("Mo", "Money", "manage-dues-and-fees");
    const copy = async (filters?: object) =>
      (await w.copy(money.id, { list: "who-owes", filters })).sort();

    // Ben is paid up, Fay is removed, Eve owes nothing.
    expect(await copy()).toEqual(
      emails("Ava Alpha", "Cy Charlie", "Dee Delta", "Pia Pnm"),
    );
    expect(await copy({ search: "Delta" })).toEqual(emails("Dee Delta"));
    expect(await copy({ accountTypeId: w.pnm.id })).toEqual(emails("Pia Pnm"));
    expect(await copy({ overdueOnly: true })).toEqual(
      emails("Ava Alpha", "Cy Charlie", "Dee Delta"),
    );
    expect(await copy({ overdueOnly: true, accountTypeId: w.pnm.id })).toEqual(
      [],
    );
  });

  it("Confirm Who owes what copies the email of a member who owes only an unpaid store order, not one whose order is paid, and only while the store is on", async () => {
    const w = await progressWorld();
    const store = await load("@root/server/actions/store.ts");
    const manager = await w.officer("Sue", "Store", "manage-the-store");
    const money = await w.officer("Mo", "Money", "manage-dues-and-fees");
    const shopper = await w.member("Sia", "Shopper");
    const settled = await w.member("Sol", "Settled");
    const item = await store.createStoreItem(
      w.db,
      { memberId: manager.id },
      { name: "Chapter hoodie", sizes: [{ size: "M", price: "35.00" }] },
    );
    expect(item.ok, JSON.stringify(item)).toBe(true);
    const order = async (memberId: string) => {
      const r = await store.placeOrder(
        w.db,
        { memberId },
        { itemId: item.data.id, size: "M", quantity: 1 },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data.id as string;
    };
    await order(shopper.id);
    const paid = await store.markOrderPaid(
      w.db,
      { memberId: manager.id },
      { orderId: await order(settled.id) },
    );
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
    const copied = () => w.copy(money.id, { list: "who-owes" });

    expect(await copied()).toEqual(["sia.shopper@example.test"]);

    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "store", state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await copied()).toEqual([]);
  });

  it("Confirm only the values the viewer may see are copied: a field private to everyone else gives none, a member's own choice is followed, and Manage the roster sees them all", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    const reader = await w.officer("Rae", "Reader", "view-reports");
    // The reader is in the list too, with a phone of their own.
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: reader.id,
      termId: w.term.id,
      accountTypeId: w.active.id,
    });
    const OWN = "+1 (555) 010-0099";
    await w.db
      .update(w.s.members)
      .set({ phone: OWN })
      .where(w.eq(w.s.members.id, reader.id));
    const roster = await w.officer(
      "Rob",
      "Roster",
      "view-reports",
      "manage-the-roster",
    );
    const phones = async (who: { id: string }) =>
      (
        await w.copy(who.id, { list: "member-progress", field: "phone" })
      ).sort();
    const emailsFor = async (who: { id: string }) =>
      w.copy(who.id, { list: "member-progress" });
    const fieldId = async (key: string) =>
      (
        (await w.db
          .select()
          .from(w.s.profileFields)
          .where(w.eq(w.s.profileFields.key, key))) as { id: string }[]
      )[0]!.id;
    const setField = (key: string, values: Record<string, unknown>) =>
      w.db
        .update(w.s.profileFields)
        .set(values)
        .where(w.eq(w.s.profileFields.key, key));
    const everyone = [
      PHONES.ava,
      PHONES.ben,
      PHONES.dee,
      PHONES.pia,
      OWN,
    ].sort();

    expect(await phones(reader)).toEqual(everyone);

    // The chapter lets each member choose, and Dee keeps her phone private.
    await setField("phone", { whoDecides: "member" });
    await w.db.insert(w.s.profileAnswers).values({
      memberId: x.dee.id,
      fieldId: await fieldId("phone"),
      value: null,
      visibility: "private",
    });
    expect(await phones(reader)).toEqual(
      everyone.filter((p) => p !== PHONES.dee),
    );

    // Private for everyone else: nothing to copy, the reader's own included.
    await setField("phone", { visibility: "private" });
    expect(await phones(reader)).toEqual([]);
    // Someone who manages the roster sees every one, whatever the choices.
    expect(await phones(roster)).toEqual(everyone);

    // Emails follow the same rule: five members and the reader.
    expect(await emailsFor(reader)).toHaveLength(6);
    await setField("email", { visibility: "private" });
    expect(await emailsFor(reader)).toEqual([]);
    expect(await emailsFor(roster)).toHaveLength(6);
  });
});

describe("Who may copy contacts", () => {
  const forbidden = { ok: false, error: "forbidden" };

  it("Confirm Member progress and Who's behind need View reports, Who owes what needs Manage dues and fees, and nobody else is given anyone's email", async () => {
    const w = await progressWorld();
    await scene(w);
    await w.setDues(w.active.id, "85.00");
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const money = await w.officer("Mo", "Money", "manage-dues-and-fees");
    const downloader = await w.officer("Dan", "Downer", "download-csvs");
    const plain = await w.member("Pat", "Plain");
    const copy = (who: { id: string } | null, list: string) =>
      w.actions.copyMemberContacts(w.db, who ? { memberId: who.id } : null, {
        list,
        termId: w.term.id,
        field: "email",
      });

    for (const list of ["member-progress", "whos-behind"]) {
      const ok = await copy(reader, list);
      expect(ok.ok, JSON.stringify(ok)).toBe(true);
      expect(ok.data.length).toBeGreaterThan(0);
      for (const who of [money, downloader, plain]) {
        expect(await copy(who, list)).toEqual(forbidden);
      }
      expect(await copy(null, list)).toEqual({
        ok: false,
        error: "not-signed-in",
      });
    }
    const owes = await copy(money, "who-owes");
    expect(owes.ok, JSON.stringify(owes)).toBe(true);
    expect(owes.data.sort()).toEqual(
      (await w.copy(money.id, { list: "who-owes" })).sort(),
    );
    expect(owes.data).toContain("ava.alpha@example.test");
    for (const who of [reader, downloader, plain]) {
      expect(await copy(who, "who-owes")).toEqual(forbidden);
    }
  });

  it("Confirm Who owes what has emails only", async () => {
    const w = await progressWorld();
    await scene(w);
    await w.setDues(w.active.id, "85.00");
    const money = await w.officer("Mo", "Money", "manage-dues-and-fees");

    const r = await w.actions.copyMemberContacts(
      w.db,
      { memberId: money.id },
      { list: "who-owes", termId: w.term.id, field: "phone" },
    );

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  });

  it("Confirm copying Member progress and Who's behind answers not found while Reports is switched off, even for an admin", async () => {
    const w = await progressWorld({ reports: "off" });
    await scene(w);
    const admin = await w.member("Zed", "Admin");
    await w.insert(w.s.admins, { memberId: admin.id });

    for (const list of ["member-progress", "whos-behind"]) {
      expect(
        await w.actions.copyMemberContacts(
          w.db,
          { memberId: admin.id },
          { list, termId: w.term.id, field: "email" },
        ),
      ).toEqual({ ok: false, error: "not-found" });
    }
  });

  it("Confirm copying Who owes what answers not found while Dues is switched off, even for an admin, and Member progress still copies", async () => {
    const w = await progressWorld({ dues: "off" });
    await scene(w);
    const admin = await w.member("Zed", "Admin");
    await w.insert(w.s.admins, { memberId: admin.id });
    const ask = (list: string) =>
      w.actions.copyMemberContacts(
        w.db,
        { memberId: admin.id },
        { list, termId: w.term.id, field: "email" },
      );

    expect(await ask("who-owes")).toEqual({ ok: false, error: "not-found" });
    expect((await ask("member-progress")).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The chapter's progress on each requirement, on the Overview tab
// ---------------------------------------------------------------------------
//
// lib/chapter-progress.ts
//   chapterProgress(report) takes what progressReport returns and gives:
//     requirements  one for each requirement in the report's order:
//                   { requirementId, name, kind, total, owing, met, onPace,
//                     behind, cantMeet, notStarted, average }. `total` is the credit that
//                     counts for everyone with any, in the requirement's unit
//                     (minutes for hours); `owing` is how many owe it; `behind`
//                     includes those who can't meet it and `cantMeet` says how
//                     many of them; `average` is for a percentage requirement
//                     only, a whole percent of the events done so far that
//                     members went to on average, null before any is done, and
//                     null for the other kinds.
//     members       { owing, behind, onPace, met, notStarted }: everyone who owes at least
//                   one requirement, split as Member progress's Show choices
//                   split them.

describe("The chapter's progress on each requirement", () => {
  const chapterProgressOf = async (report: unknown) =>
    (await load("@root/lib/chapter-progress.ts")).chapterProgress(report) as {
      requirements: Any[];
      members: {
        owing: number;
        behind: number;
        onPace: number;
        met: number;
        notStarted: number;
      };
    };
  const summed = async (w: ProgressWorld) => {
    const reader = await w.officer("Rae", "Reader", "view-reports");
    return chapterProgressOf(await w.report(reader.id));
  };
  /** An hour-long meeting counting toward a percentage requirement. */
  const meeting = async (
    w: ProgressWorld,
    day: string,
    requirementId: string,
    { closed, attended = [], excused = [] }: Attendees,
  ) => {
    const startsAt = new Date(`${day}T18:00:00Z`);
    const at = closed ? startsAt : null;
    const e = await w.insert(w.s.events, {
      title: `Meeting ${day}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      closedAt: at,
      closeApprovedAt: at,
    });
    await w.db.insert(w.s.eventCredits).values({
      eventId: e.id,
      kind: "attending",
      position: 0,
      requirementId,
      amount: 1,
    });
    for (const [decision, who] of [
      ["approved", attended],
      ["excused", excused],
    ] as const) {
      for (const m of who) {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId: e.id, memberId: m.id, decision });
      }
    }
  };
  type Attendees = {
    closed: boolean;
    attended?: { id: string }[];
    excused?: { id: string }[];
  };

  it("Confirm each requirement has, in the chapter's order, the credit done by everyone and how many owe it, have met it, are on pace and are behind", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    // Eve owes nothing but has 2h: in the total, in none of the counts.
    await w.credit(x.service.id, x.eve.id, 2 * H);

    const { requirements } = await summed(w);

    const none = { cantMeet: 0, average: null, notStarted: 0 };
    expect(requirements).toEqual([
      {
        requirementId: x.service.id,
        name: "Service",
        kind: "hours",
        // Ava 9h, Ben 10h, Cy 20h and Eve 2h; Fay was removed.
        total: 41 * H,
        owing: 5,
        met: 1,
        onPace: 1,
        behind: 3,
        ...none,
      },
      {
        requirementId: x.interviews.id,
        name: "Interviews",
        kind: "count",
        total: 15,
        owing: 4,
        met: 2,
        onPace: 1,
        behind: 1,
        ...none,
      },
      {
        requirementId: x.visits.id,
        name: "Visits",
        kind: "counter",
        total: 4,
        owing: 0,
        met: 0,
        onPace: 0,
        behind: 0,
        ...none,
      },
      {
        requirementId: x.attendance.id,
        name: "Attendance",
        kind: "percentage",
        total: expect.any(Number),
        owing: 1,
        met: 0,
        onPace: 1,
        behind: 0,
        ...none,
      },
    ]);
  });

  it("Confirm the members summed are everyone who owes a requirement, each once as behind on something, on pace or met everything", async () => {
    const w = await progressWorld();
    const x = await scene(w);
    await w.credit(x.service.id, x.eve.id, 2 * H);

    const { members } = await summed(w);

    // Ava is behind on Service though on pace for Interviews, so she's behind;
    // Ben is on pace; Cy met everything, the count on Visits aside. Eve owes
    // nothing and Fay was removed.
    expect(members).toEqual({
      owing: 5,
      behind: 3,
      onPace: 1,
      met: 1,
      notStarted: 0,
    });
  });

  it("Confirm a requirement nobody owes keeps its total, with nobody counted on it", async () => {
    const w = await progressWorld();
    const extra = await w.requirement("Extra hours", "hours");
    const ava = await w.member("Ava", "Alpha", w.active.id);
    await w.credit(extra.id, ava.id, 12 * H);

    const { requirements, members } = await summed(w);

    expect(requirements).toMatchObject([
      {
        total: 12 * H,
        owing: 0,
        met: 0,
        onPace: 0,
        behind: 0,
        cantMeet: 0,
        average: null,
      },
    ]);
    expect(members).toEqual({
      owing: 0,
      behind: 0,
      onPace: 0,
      met: 0,
      notStarted: 0,
    });
  });

  it("Confirm members who can't meet a requirement any more are counted among those behind, and said how many they are", async () => {
    const w = await progressWorld();
    const attendance = await w.requirement("Attendance", "percentage", [
      [w.active.id, 80],
    ]);
    const cam = await w.member("Cam", "Cantmeet", w.active.id);
    const ona = await w.member("Ona", "Onpace", w.active.id);
    const service = await w.requirement("Service", "hours", [
      [w.active.id, 20 * H],
    ]);
    await w.credit(service.id, ona.id, 20 * H);
    // Nine meetings done and three to come. Cam went to one, so needs more
    // than are left; Ona went to all nine and needs one more.
    for (let i = 1; i <= 9; i++) {
      await meeting(w, `2027-02-0${i}`, attendance.id, {
        closed: true,
        attended: i === 1 ? [cam, ona] : [ona],
      });
    }
    for (let i = 1; i <= 3; i++) {
      await meeting(w, `2027-04-0${i}`, attendance.id, { closed: false });
    }

    const { requirements, members } = await summed(w);

    expect(requirements).toMatchObject([
      {
        requirementId: attendance.id,
        owing: 2,
        met: 0,
        onPace: 1,
        behind: 1,
        cantMeet: 1,
        // 1 of 9 and 9 of 9.
        average: 56,
      },
      { requirementId: service.id, owing: 2, behind: 1, cantMeet: 0 },
    ]);
    expect(members).toEqual({
      owing: 2,
      behind: 1,
      onPace: 1,
      met: 0,
      notStarted: 0,
    });
  });

  it("Confirm Member progress, Who's behind and Overview's counts have a member behind on a percentage only under it over the meetings held so far", async () => {
    const w = await progressWorld();
    const attendance = await w.requirement("Attendance", "percentage", [
      [w.active.id, 75],
    ]);
    const all = await w.member("Ada", "All", w.active.id);
    const at = await w.member("Ona", "Attarget", w.active.id);
    const under = await w.member("Una", "Under", w.active.id);
    // Of the 4 held: Ada went to all, Ona to 3 (the required 75%), Una to 2.
    for (let i = 1; i <= 4; i++) {
      await meeting(w, `2027-02-0${i}`, attendance.id, {
        closed: true,
        attended: [all, ...(i <= 3 ? [at] : []), ...(i <= 2 ? [under] : [])],
      });
    }
    for (let i = 1; i <= 8; i++) {
      await meeting(w, `2027-04-0${i}`, attendance.id, { closed: false });
    }
    const reader = await w.officer(
      "Rae",
      "Reader",
      "view-reports",
      "download-csvs",
    );

    const report = await w.report(reader.id);

    const by = (id: string) => report.members.find((m) => m.memberId === id)!;
    for (const [who, status, behindOn] of [
      [all, "on-pace", 0],
      [at, "on-pace", 0],
      [under, "behind", 1],
    ] as const) {
      expect(by(who.id).progress[attendance.id]).toMatchObject({ status });
      expect(by(who.id).behindOn).toBe(behindOn);
    }
    const { whosBehind } = await load("@root/lib/whos-behind.ts");
    expect((whosBehind(report) as Any[]).map((r) => r.memberId)).toEqual([
      under.id,
    ]);
    const chapter = await chapterProgressOf(report);
    expect(chapter.requirements).toMatchObject([
      { owing: 3, onPace: 2, behind: 1, cantMeet: 0 },
    ]);
    expect(chapter.members).toEqual({
      owing: 3,
      behind: 1,
      onPace: 2,
      met: 0,
      notStarted: 0,
    });
    const behind = await w.file(reader, { filters: { show: "behind" } });
    expect(behind.names).toEqual(["Una Under"]);
  });

  it("Confirm a percentage requirement's average is over the events done so far, member by member, and there is none before any is done", async () => {
    const w = await progressWorld();
    const attendance = await w.requirement("Attendance", "percentage", [
      [w.active.id, 50],
    ]);
    const all = await w.member("Ada", "All", w.active.id);
    const excused = await w.member("Eli", "Excused", w.active.id);
    await meeting(w, "2027-04-01", attendance.id, { closed: false });
    const reader = await w.officer("Rae", "Reader", "view-reports");
    const read = async () =>
      (await chapterProgressOf(await w.report(reader.id))).requirements[0];

    expect((await read()).average).toBeNull();

    // Ada goes to all four done; Eli is excused from two and misses the other
    // two. That's 100% and 0%, 50% on average, not 4 of 6 meetings.
    for (let i = 1; i <= 4; i++) {
      await meeting(w, `2027-02-0${i}`, attendance.id, {
        closed: true,
        attended: [all],
        excused: i <= 2 ? [excused] : [],
      });
    }

    expect((await read()).average).toBe(50);
  });

  it("Confirm a term with no requirements sums to no requirements and no members", async () => {
    const w = await progressWorld();
    await w.member("Ava", "Alpha", w.active.id);

    expect(await summed(w)).toEqual({
      requirements: [],
      members: { owing: 0, behind: 0, onPace: 0, met: 0, notStarted: 0 },
    });
  });
});
