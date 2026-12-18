/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for updating members in bulk from HQ's own member list:
// the CSV download carries each member's HQ ID, a preview reads a file and
// lists every change, skipped row and left-out column without saving, and one
// action applies it. Vitest + PGlite. The screens are in member-update.spec.ts.
//
// The interface these tests build to (server/actions/update-members.ts):
//   downloadMemberList(db, actor, { memberIds?, columns? })  action
//     "members.download-list", permission "download-csvs" (and the officer
//     table must be open to the actor). data { fileName, csv }. The header row
//     is "HQ ID", "Name", then the officer table's column labels (the starting
//     columns when `columns` is left out); "HQ ID" is the member's id. Cells
//     read as the officer table shows them. Without memberIds: everyone not
//     removed.
//   previewMemberUpdate(db, actor, { columns, rows })  read, "manage-the-roster",
//     switch "invitations". `columns` is the file's header row and `rows` its
//     cells. Rows are matched by the "HQ ID" column only. data:
//       changes  { memberId, name, details: { column, label, was, now,
//                  sets: "invitation" | "new-invitation" | "sign-in-link" | null,
//                  signsInWith? }[] }[]
//       skipped  { name, label, reason }[]  labels "Unknown HQ ID", "No HQ ID",
//                "Duplicate", "Bad email", "Bad status", "Bad phone", "Bad choice",
//                "Bad date", "Email in use", "Removed", "Can't change"; one
//                entry per problem, so a row with two bad values has two
//       leftOut  { column, reason }[]
//       unchanged  number of rows that match what HQ has
//     A file with no "HQ ID" column is refused: invalid-input with the message under fieldErrors.file.
//   updateMembers(db, actor, { id, columns, rows })  action
//     "members.update-from-list", "manage-the-roster", switch "invitations".
//     One transaction, one audit entry (none when nothing changes). Returns
//     data { updated, details, invited, linked }.
//
// Terms: current term 2027-01-19 .. 2027-05-14; "today" is 2027-02-10.
// Every person below is made up.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
// The first test builds the migrated database template, which takes ~20s.
const BIG = 180_000;

const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});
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

/** Reads a CSV (quotes, doubled quotes, commas and line breaks in cells). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^﻿/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const ALL_PERMISSIONS = [
  "manage-the-roster",
  "edit-member-details",
  "force-a-password-reset",
  "download-csvs",
];

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const updating = await load("@root/server/actions/update-members.ts");
  const importing = await load("@root/server/actions/import-people.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const q = async (text: string, params: unknown[] = []): Promise<any[]> =>
    (await t.client.query(text, params)).rows;

  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, { name: "Active" });

  let n = 0;
  /** A member; `signedIn` gives them an account (they have signed in). */
  const member = async (
    first: string,
    last: string,
    email: string | null,
    options: { signedIn?: boolean; removed?: boolean } = {},
  ) => {
    n += 1;
    let accountId: string | null = null;
    if (options.signedIn && email) {
      accountId = `user-update-${n}`;
      await insert(s.accounts, {
        id: accountId,
        name: `${first} ${last}`,
        email,
        lastSignedInAt: new Date("2027-02-01T12:00:00Z"),
      });
    }
    const m = await insert(s.members, {
      firstName: first,
      lastName: last,
      email,
      accountId,
    });
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: current.id,
      accountTypeId: active.id,
    });
    if (options.removed) {
      await t.client.query("update members set removed_at = $2 where id = $1", [
        m.id,
        "2027-01-30T12:00:00Z",
      ]);
    }
    return { id: m.id, first, last, name: `${first} ${last}`, email };
  };

  /** An officer with exactly these permissions this term, through a role. */
  const officer = async (permissions: string[], label = "officer") => {
    const m = await member("Off", `Icer ${label}`, `off-${++n}@example.test`);
    const role = await insert(s.roles, { name: `Role ${n} ${label}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: current.id,
      memberId: m.id,
    });
    return m;
  };

  const boss = await officer(ALL_PERMISSIONS, "boss");
  const as = (m: { id: string } | null) => (m ? { memberId: m.id } : null);

  const setSwitch = async (state: "off" | "everyone") => {
    await insert(s.featureSwitches, { name: "invitations", state });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  const preview = (
    columns: string[],
    rows: string[][],
    who: { id: string } | null = boss,
  ) => updating.previewMemberUpdate(db, as(who), { columns, rows });
  const update = (
    columns: string[],
    rows: string[][],
    who: { id: string } | null = boss,
  ) => updating.updateMembers(db, as(who), { id: randomUUID(), columns, rows });
  const download = (
    input: Record<string, unknown> = {},
    who: { id: string } | null = boss,
  ) => updating.downloadMemberList(db, as(who), input);

  const count = async (table: string) =>
    (await q(`select count(*)::int as n from ${table}`))[0]!.n;
  const snapshot = async () => ({
    members: await q(
      "select id, first_name, last_name, email, phone from members order by id",
    ),
    invitations: await count("invitations"),
    outbox: await count("outbox"),
    audit: await count("audit_log"),
    answers: await count("profile_answers"),
  });
  const emailOf = async (id: string) =>
    (await q("select email from members where id = $1", [id]))[0]!.email;
  const outboxKinds = async (): Promise<string[]> =>
    (await q("select kind from outbox")).map((r) => r.kind as string);

  /** A member from the plain import without an email, so they have an invitation. */
  const withoutEmail = async (first: string, last: string) => {
    const id = randomUUID();
    const inviter = await officer(["invite-and-import-members"], "inviter");
    const r = await importing.importPeople(db, as(inviter), {
      id: randomUUID(),
      rows: [{ id, name: `${first} ${last}`, email: "" }],
      accountTypeId: active.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await t.client.query("delete from audit_log");
    await t.client.query("delete from outbox");
    return { id, first, last, name: `${first} ${last}`, email: null };
  };

  return {
    ...t,
    boss,
    member,
    officer,
    setSwitch,
    preview,
    update,
    download,
    q,
    count,
    snapshot,
    emailOf,
    outboxKinds,
    withoutEmail,
  };
}

describe("The member list download", () => {
  it(
    "Confirm the download starts with HQ ID and Name, then the starting columns, with each member's id and the values as the officer table shows them",
    async () => {
      const w = await world();
      const ben = await w.member("Ben", "Carter", "ben@example.test");
      await w.q(
        "update members set phone = $2, birthday_month = 3, birthday_day = 18 where id = $1",
        [ben.id, "555-0142"],
      );
      const r = await w.download();
      expect(r).toMatchObject({ ok: true });
      expect(r.data.fileName).toMatch(/\.csv$/);
      const [header, ...rows] = parseCsv(r.data.csv);
      expect(header!.slice(0, 2)).toEqual(["HQ ID", "Name"]);
      expect(header).toEqual(
        expect.arrayContaining([
          "Status",
          "Position",
          "PNM class",
          "Email",
          "Phone",
          "Last signed in",
        ]),
      );
      const row = rows.find((c) => c[0] === ben.id);
      expect(row, "Ben's row, found by his HQ ID").toBeTruthy();
      expect(row![1]).toBe("Ben Carter");
      expect(row![header!.indexOf("Status")]).toBe("Active");
      expect(row![header!.indexOf("Email")]).toBe("ben@example.test");
      expect(row![header!.indexOf("Phone")]).toBe("555-0142");

      const wide = await w.download({ columns: ["email", "birthday"] });
      const [wideHeader, ...wideRows] = parseCsv(wide.data.csv);
      expect(wideHeader).toEqual(["HQ ID", "Name", "Email", "Birthday"]);
      expect(wideRows.find((c) => c[0] === ben.id)).toEqual([
        ben.id,
        "Ben Carter",
        "ben@example.test",
        "March 18",
      ]);
    },
    BIG,
  );

  it("Confirm the download holds every member who isn't removed, or only the members asked for", async () => {
    const w = await world();
    const a = await w.member("Ann", "Archer", "ann@example.test");
    const b = await w.member("Bo", "Baker", null);
    const gone = await w.member("Gil", "Gone", "gone@example.test", {
      removed: true,
    });
    const ids = (r: any) =>
      parseCsv(r.data.csv)
        .slice(1)
        .map((c) => c[0]);
    const all = ids(await w.download());
    expect(all).toEqual(expect.arrayContaining([a.id, b.id, w.boss.id]));
    expect(all).not.toContain(gone.id);
    expect(ids(await w.download({ memberIds: [b.id] }))).toEqual([b.id]);
  });

  it("Confirm the download is refused without Download CSVs, without a way into the officer table, and when not signed in", async () => {
    const w = await world();
    const rosterOnly = await w.officer(["manage-the-roster"]);
    const csvOnly = await w.officer(["download-csvs"]);
    const plain = await w.member("Plain", "Member", "plain@example.test");
    for (const who of [rosterOnly, csvOnly, plain]) {
      expect(await w.download({}, who), who.name).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.download({}, null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
  });
});

describe("Reading a file before anything is saved", () => {
  it("Confirm each row is matched to a member by its HQ ID, never by name, and a row with an unknown HQ ID is listed and skipped", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const grace = await w.member("Grace", "Liu", "grace@example.test");
    const r = await w.preview(
      ["HQ ID", "Name", "Phone"],
      [
        // Ben's ID with Grace's name: the ID decides.
        [ben.id, "Grace Liu", "555-0001"],
        // A real name with an ID no member has.
        [randomUUID(), "Grace Liu", "555-0002"],
      ],
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.changes).toHaveLength(1);
    expect(r.data.changes[0]).toMatchObject({ memberId: ben.id });
    expect(r.data.changes[0].details).toEqual([
      expect.objectContaining({
        column: "phone",
        label: "Phone",
        was: null,
        now: "555-0001",
      }),
    ]);
    expect(r.data.changes.map((c: any) => c.memberId)).not.toContain(grace.id);
    expect(r.data.skipped).toEqual([
      expect.objectContaining({ label: "Unknown HQ ID" }),
    ]);
  });

  it("Confirm a row with no HQ ID, and an HQ ID on two rows, are skipped with their own labels and neither duplicate is used", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const ann = await w.member("Ann", "Archer", "ann@example.test");
    const r = await w.preview(
      ["HQ ID", "Phone"],
      [
        ["", "555-0003"],
        [ben.id, "555-0004"],
        [ben.id, "555-0005"],
        [ann.id, "555-0006"],
      ],
    );
    expect(r.ok).toBe(true);
    expect(r.data.skipped.map((x: any) => x.label).sort()).toEqual([
      "Duplicate",
      "Duplicate",
      "No HQ ID",
    ]);
    expect(r.data.changes.map((c: any) => c.memberId)).toEqual([ann.id]);
  });

  it("Confirm a file with no HQ ID column is refused as invalid input on the file", async () => {
    const w = await world();
    await w.member("Ben", "Carter", "ben@example.test");
    const r = await w.preview(
      ["Name", "Email"],
      [["Ben Carter", "x@example.test"]],
    );
    expect(r).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        file: [
          "This file has no HQ ID column. Download the member list and change that file.",
        ],
      },
    });
  });

  it("Confirm the preview saves nothing, queues nothing and writes no audit entry", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const none = await w.withoutEmail("Nia", "Nomail");
    const jordan = await w.member("Jordan", "Lee", "jordan@example.test", {
      signedIn: true,
    });
    const before = await w.snapshot();
    const r = await w.preview(
      ["HQ ID", "Email", "Phone"],
      [
        [ben.id, "ben.new@example.test", "555-0007"],
        [none.id, "nia@example.test", ""],
        [jordan.id, "jordan.new@example.test", ""],
      ],
    );
    expect(r.ok).toBe(true);
    expect(r.data.changes).toHaveLength(3);
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm every change is listed row by row with what it was and what it will be, and rows that match what HQ has are counted", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const ann = await w.member("Ann", "Archer", "ann@example.test");
    await w.q("update members set phone = '555-0100' where id = $1", [ann.id]);
    const r = await w.preview(
      ["HQ ID", "Email", "Phone"],
      [
        [ben.id, "ben@example.test", "555-0200"],
        [ann.id, "ann@example.test", "555-0100"],
      ],
    );
    expect(r.ok).toBe(true);
    expect(r.data.unchanged).toBe(1);
    expect(r.data.changes).toEqual([
      expect.objectContaining({
        memberId: ben.id,
        name: "Ben Carter",
        details: [
          expect.objectContaining({
            column: "phone",
            was: null,
            now: "555-0200",
            sets: null,
          }),
        ],
      }),
    ]);
  });

  it("Confirm a changed sign-in email for a member who has already signed in is flagged with the email they sign in with now", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee", "jordan.lee@example.edu", {
      signedIn: true,
    });
    const r = await w.preview(
      ["HQ ID", "Email"],
      [[jordan.id, "jordan.new@example.test"]],
    );
    expect(r.ok).toBe(true);
    expect(r.data.changes[0].details).toEqual([
      expect.objectContaining({
        column: "email",
        was: "jordan.lee@example.edu",
        now: "jordan.new@example.test",
        sets: "sign-in-link",
        signsInWith: "jordan.lee@example.edu",
      }),
    ]);
  });

  it("Confirm a member with no email who gains one is marked as getting an invitation, and an unaccepted invitation moved to another address as a new one", async () => {
    const w = await world();
    const none = await w.withoutEmail("Nia", "Nomail");
    const plain = await w.member("Ben", "Carter", "ben@example.test");
    const r = await w.preview(
      ["HQ ID", "Email"],
      [
        [none.id, "nia@example.test"],
        [plain.id, "ben.new@example.test"],
      ],
    );
    expect(r.ok).toBe(true);
    const detail = (id: string) =>
      r.data.changes.find((c: any) => c.memberId === id).details[0];
    expect(detail(none.id)).toMatchObject({
      was: null,
      now: "nia@example.test",
      sets: "invitation",
    });
    expect(detail(plain.id)).toMatchObject({
      was: "ben@example.test",
      now: "ben.new@example.test",
      sets: null,
    });

    // Once Nia has an email and an unaccepted invitation, a different one is a new invitation.
    expect(
      (await w.update(["HQ ID", "Email"], [[none.id, "nia@example.test"]])).ok,
    ).toBe(true);
    const again = await w.preview(
      ["HQ ID", "Email"],
      [[none.id, "nia.other@example.test"]],
    );
    expect(again.data.changes[0].details[0]).toMatchObject({
      sets: "new-invitation",
    });
  });

  it("Confirm columns the importer may not edit or HQ doesn't know are listed as left out and change nothing", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const names = () =>
      w.q("select first_name, last_name from members where id = $1", [ben.id]);
    const before = await names();
    const columns = [
      "HQ ID",
      "Name",
      "Status",
      "Last signed in",
      "Two-step sign-in",
      "Email bounces",
      "Shoe size",
      "Phone",
    ];
    const cells = [
      ben.id,
      "Someone Else",
      "Alumni",
      "2020-01-01",
      "On",
      "Yes",
      "11",
      "555-0300",
    ];
    const r = await w.preview(columns, [cells]);
    expect(r.ok).toBe(true);
    expect(r.data.leftOut.map((x: any) => x.column).sort()).toEqual(
      [
        "Email bounces",
        "Last signed in",
        "Name",
        "Shoe size",
        "Status",
        "Two-step sign-in",
      ].sort(),
    );
    for (const left of r.data.leftOut) expect(left.reason).toBeTruthy();
    expect(r.data.changes[0].details.map((d: any) => d.column)).toEqual([
      "phone",
    ]);

    const done = await w.update(columns, [cells]);
    expect(done).toMatchObject({ ok: true, data: { updated: 1, details: 1 } });
    expect(await names()).toEqual(before);
    expect(
      (await w.q("select phone from members where id = $1", [ben.id]))[0]!
        .phone,
    ).toBe("555-0300");
  });

  it("Confirm Status stops being left out for someone with Change a member's status", async () => {
    const w = await world();
    const changer = await w.officer(
      ["manage-the-roster", "change-a-members-status"],
      "status",
    );
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const r = await w.preview(
      ["HQ ID", "Status"],
      [[ben.id, "Active"]],
      changer,
    );
    expect(r.ok).toBe(true);
    expect(r.data.leftOut.map((x: any) => x.column)).not.toContain("Status");
  });

  it("Confirm a bad email, an email another member uses, a removed member and a sign-in email change without Force a password reset are skipped with their labels", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const grace = await w.member("Grace", "Liu", "grace@example.test");
    const gone = await w.member("Gil", "Gone", "gone@example.test", {
      removed: true,
    });
    const jordan = await w.member("Jordan", "Lee", "jordan@example.test", {
      signedIn: true,
    });
    const noForce = await w.officer(
      ["manage-the-roster", "edit-member-details"],
      "noforce",
    );
    const r = await w.preview(
      ["HQ ID", "Email"],
      [
        [ben.id, "ben.carter@gmail"],
        [grace.id, "BEN@example.test"],
        [gone.id, "gil.new@example.test"],
        [jordan.id, "jordan.new@example.test"],
      ],
      noForce,
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const labels = Object.fromEntries(
      r.data.skipped.map((x: any) => [x.name, x.label]),
    );
    expect(labels).toEqual({
      "Ben Carter": "Bad email",
      "Grace Liu": "Email in use",
      "Gil Gone": "Removed",
      "Jordan Lee": "Can't change",
    });
    for (const skipped of r.data.skipped) expect(skipped.reason).toBeTruthy();
    expect(r.data.changes).toEqual([]);
  });

  it("Confirm a row with a bad status and a bad date is skipped whole with a label and reason for each, and changes nothing", async () => {
    const w = await world();
    // The chapter's account types, in their order.
    await w.q("update account_types set sort_order = 1 where name = 'Active'");
    await w.q(
      "insert into account_types (name, plural_name, sort_order) values ('Potential New Member', '', 0), ('Associate', '', 2), ('Alumni', '', 3)",
    );
    const changer = await w.officer(
      ["manage-the-roster", "edit-member-details", "change-a-members-status"],
      "status",
    );
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const columns = ["HQ ID", "Status", "Birthday", "Phone"];
    const rows = [[ben.id, "Activ", "Feb 30", "555-0700"]];
    const r = await w.preview(columns, rows, changer);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.skipped).toEqual([
      expect.objectContaining({
        name: "Ben Carter",
        label: "Bad status",
        reason:
          "“Activ” isn't a status in HQ. Use Potential New Member, Active, Associate or Alumni.",
      }),
      expect.objectContaining({
        name: "Ben Carter",
        label: "Bad date",
        reason: "“Feb 30” isn't a date.",
      }),
    ]);
    expect(r.data.changes).toEqual([]);

    const before = await w.snapshot();
    const done = await w.update(columns, rows, changer);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm a bad phone and a bad choice are skipped with their labels and reasons", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const ann = await w.member("Ann", "Archer", "ann@example.test");
    const r = await w.preview(
      ["HQ ID", "Phone", "Graduation class"],
      [
        [ben.id, "619-555", "Spring 2027"],
        [ann.id, "555-0701", "Sprng 2028"],
      ],
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Ben Carter",
          label: "Bad phone",
          reason: "“619-555” isn't a phone number.",
        }),
        expect.objectContaining({
          name: "Ann Archer",
          label: "Bad choice",
          reason: "“Sprng 2028” isn't one of Graduation class's choices.",
        }),
      ]),
    );
    expect(r.data.skipped).toHaveLength(2);
    expect(r.data.changes).toEqual([]);
  });

  it("Confirm each column left out comes with its reason, and Position stays left out for someone who manages groups and positions", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const columns = [
      "HQ ID",
      "Name",
      "Full first name",
      "PNM class",
      "Position",
      "Family",
      "Bigs",
      "Littles",
      "Last signed in",
      "Two-step sign-in",
      "Email bounces",
      "Status",
      "Shoe size",
    ];
    const row = columns.map((c) => (c === "HQ ID" ? ben.id : "x"));
    const manager = await w.officer(
      ["manage-the-roster", "manage-groups-and-positions"],
      "positions",
    );
    const NAMES = "Names are changed on each member's profile.";
    const KEEPS = "HQ keeps these itself.";
    const TREE = "Changed on the family tree.";
    const reasons = async (who: { id: string }) => {
      const r = await w.preview(columns, [row], who);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return Object.fromEntries(
        r.data.leftOut.map((x: any) => [x.column, x.reason]),
      );
    };
    expect(await reasons(manager)).toEqual({
      Name: NAMES,
      "Full first name": NAMES,
      "PNM class":
        "It comes from when each member joined, so it isn't changed here.",
      Position:
        "Positions aren't member details. Change them in Groups and positions.",
      Family: TREE,
      Bigs: TREE,
      Littles: TREE,
      "Last signed in": KEEPS,
      "Two-step sign-in": KEEPS,
      "Email bounces": KEEPS,
      Status: "Needs Change a member's status.",
      "Shoe size": "Not one of HQ's columns.",
    });

    const changer = await w.officer(
      ["manage-the-roster", "change-a-members-status"],
      "status",
    );
    const withStatus = await reasons(changer);
    expect(withStatus).not.toHaveProperty("Status");
    expect(withStatus.Position).toBe(
      "Positions aren't member details. Change them in Groups and positions.",
    );
  });

  it("Confirm a blank Email cell never removes an email", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const r = await w.preview(["HQ ID", "Email"], [[ben.id, ""]]);
    expect(r.ok).toBe(true);
    expect(r.data.changes).toEqual([]);
    expect((await w.update(["HQ ID", "Email"], [[ben.id, ""]])).ok).toBe(true);
    expect(await w.emailOf(ben.id)).toBe("ben@example.test");
  });

  it("Confirm the preview is refused without Manage the roster and when not signed in, and answers not found while the invitations switch is off", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const csvOnly = await w.officer(["download-csvs"]);
    const plain = await w.member("Plain", "Member", "plain@example.test");
    const cols = ["HQ ID", "Phone"];
    const rows = [[ben.id, "555-0400"]];
    for (const who of [csvOnly, plain]) {
      expect(await w.preview(cols, rows, who), who.name).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.preview(cols, rows, null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    await w.setSwitch("off");
    expect(await w.preview(cols, rows)).toMatchObject({
      ok: false,
      error: "not-found",
    });
  });
});

describe("Updating members from the file", () => {
  it("Confirm the update saves the changes as one action with one audit entry and reports what it did", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const ann = await w.member("Ann", "Archer", "ann@example.test");
    await w.q("delete from audit_log");
    const r = await w.update(
      ["HQ ID", "Email", "Phone"],
      [
        [ben.id, "ben.new@example.test", "555-0501"],
        [ann.id, "ann@example.test", "555-0502"],
      ],
    );
    expect(r).toMatchObject({
      ok: true,
      data: { updated: 2, details: 3, invited: 0, linked: 0 },
    });
    expect(await w.emailOf(ben.id)).toBe("ben.new@example.test");
    expect(
      (await w.q("select phone from members where id = $1", [ann.id]))[0]!
        .phone,
    ).toBe("555-0502");
    const audit = await w.q("select * from audit_log");
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toContain("ben.new@example.test");
  });

  it("Confirm a member with no email who gains one has their invitation queued, and a member who still has none gets nothing and can't sign in", async () => {
    const w = await world();
    const gains = await w.withoutEmail("Nia", "Nomail");
    const stays = await w.withoutEmail("Sam", "Stillnone");
    const r = await w.update(
      ["HQ ID", "Email"],
      [
        [gains.id, "nia@example.test"],
        [stays.id, ""],
      ],
    );
    expect(r).toMatchObject({
      ok: true,
      data: { updated: 1, invited: 1, linked: 0 },
    });
    expect(await w.emailOf(gains.id)).toBe("nia@example.test");
    expect(await w.emailOf(stays.id)).toBeNull();
    const kinds: string[] = await w.outboxKinds();
    expect(kinds.filter((k) => k.startsWith("invite-email"))).toHaveLength(1);
    expect(
      (
        await w.q(
          "select count(*)::int as n from members where id = $1 and account_id is not null",
          [stays.id],
        )
      )[0]!.n,
    ).toBe(0);
  });

  it("Confirm a member who has signed in keeps their email until they open the confirmation link, and the link is queued", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee", "jordan.lee@example.edu", {
      signedIn: true,
    });
    const r = await w.update(
      ["HQ ID", "Email"],
      [[jordan.id, "jordan.new@example.test"]],
    );
    expect(r).toMatchObject({
      ok: true,
      data: { updated: 1, linked: 1, invited: 0 },
    });
    expect(await w.emailOf(jordan.id)).toBe("jordan.lee@example.edu");
    const account = await w.q(
      'select email from "user" where id = (select account_id from members where id = $1)',
      [jordan.id],
    );
    expect(account[0]!.email).toBe("jordan.lee@example.edu");
    expect(await w.outboxKinds()).toContain("email-change-confirm");
  });

  it("Confirm a sign-in email change for a member who has signed in needs Force a password reset, and the officer's other rows still save", async () => {
    const w = await world();
    const noForce = await w.officer(
      ["manage-the-roster", "edit-member-details"],
      "noforce",
    );
    const jordan = await w.member("Jordan", "Lee", "jordan@example.test", {
      signedIn: true,
    });
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    await w.q("delete from audit_log");
    const r = await w.update(
      ["HQ ID", "Email"],
      [
        [jordan.id, "jordan.new@example.test"],
        [ben.id, "ben.new@example.test"],
      ],
      noForce,
    );
    expect(r).toMatchObject({ ok: true, data: { updated: 1, linked: 0 } });
    expect(await w.emailOf(jordan.id)).toBe("jordan@example.test");
    expect(await w.emailOf(ben.id)).toBe("ben.new@example.test");
    expect(await w.outboxKinds()).not.toContain("email-change-confirm");
  });

  it("Confirm changing the email of a member who hasn't signed in also needs Edit member details", async () => {
    const w = await world();
    const rosterOnly = await w.officer(["manage-the-roster"], "rosteronly");
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    await w.q("delete from audit_log");
    const r = await w.update(
      ["HQ ID", "Email"],
      [[ben.id, "ben.new@example.test"]],
      rosterOnly,
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.updated).toBe(0);
    expect(await w.emailOf(ben.id)).toBe("ben@example.test");
    expect(await w.count("audit_log")).toBe(0);
    const preview = await w.preview(
      ["HQ ID", "Email"],
      [[ben.id, "ben.new@example.test"]],
      rosterOnly,
    );
    expect(preview.data.skipped).toEqual([
      expect.objectContaining({ label: "Can't change" }),
    ]);
  });

  it("Confirm the same file imported twice changes nothing the second time and writes no audit entry", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const gains = await w.withoutEmail("Nia", "Nomail");
    const cols = ["HQ ID", "Email", "Phone"];
    const rows = [
      [ben.id, "ben.new@example.test", "555-0601"],
      [gains.id, "nia@example.test", ""],
    ];
    expect((await w.update(cols, rows)).ok).toBe(true);
    const once = await w.snapshot();
    expect(once.audit).toBe(1);

    const again = await w.update(cols, rows);
    expect(again).toMatchObject({
      ok: true,
      data: { updated: 0, details: 0, invited: 0, linked: 0 },
    });
    expect(await w.snapshot()).toEqual(once);
    const preview = await w.preview(cols, rows);
    expect(preview.data.changes).toEqual([]);
    expect(preview.data.unchanged).toBe(2);
  });

  it("Confirm the update never adds a member, and a file with nothing to change writes no audit entry", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    await w.q("delete from audit_log");
    const before = await w.count("members");
    const r = await w.update(
      ["HQ ID", "Name", "Email"],
      [
        [randomUUID(), "Brand New", "brand.new@example.test"],
        [ben.id, "Ben Carter", "ben@example.test"],
      ],
    );
    expect(r).toMatchObject({ ok: true, data: { updated: 0 } });
    expect(await w.count("members")).toBe(before);
    expect(await w.count("audit_log")).toBe(0);
  });

  it("Confirm the update is refused without Manage the roster and when not signed in, answers not found while the invitations switch is off, and saves nothing", async () => {
    const w = await world();
    const ben = await w.member("Ben", "Carter", "ben@example.test");
    const csvOnly = await w.officer(["download-csvs", "edit-member-details"]);
    const cols = ["HQ ID", "Phone"];
    const rows = [[ben.id, "555-0700"]];
    const before = await w.snapshot();
    expect(await w.update(cols, rows, csvOnly)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    expect(await w.update(cols, rows, null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    await w.setSwitch("off");
    expect(await w.update(cols, rows)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.snapshot()).toEqual(before);
  });
});
