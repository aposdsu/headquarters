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
const PHONE = "+1 555 010 0000";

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
    phone: PHONE,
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
