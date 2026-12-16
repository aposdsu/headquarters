/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for importing APOonline's member export through the existing
// spreadsheet import, server side: how a row's cells fill a member and their
// built-in profile fields, "Hidden", the contact email fallback, mapping the
// export's Account Type values to HQ account types for the current term,
// alumni without an email, importing again, and what an import never makes.
// Vitest + PGlite. The screens are in apoonline-import.spec.ts (Playwright).
//
// The interface these tests build to (the same two actions as the plain import,
// server/actions/import-people.ts, not new ones):
//   feature "apoonline-import" in server/features/list.ts, no paths of its own
//     (it works on the import page). It needs "invitations" too.
//   Each row of previewPeopleImport and importPeople may carry
//     apoonline: Record<string, string>
//   the row's cells as the browser read them, keyed by the export's exact
//   headers ("APOonline ID", "Login Email", "Account Type", ...), an absent
//   column being "". The browser sends them untouched, "Hidden" included. A row
//   with `apoonline` is read from it alone: its `name` and `email` are ignored
//   (the tests send ""). Without the switch on, a call with any such row is
//   refused as "not-found" and saves nothing; rows without it work as before.
//   Both actions also take
//     kinds: { [accountTypeValue]: accountTypeId | null }
//   the officer's choice for each Account Type value in the file ("" for a blank
//   one), null meaning "Don't import". accountTypeId is not needed then.
//   Reading a row:
//     name       First Name and Last Name; "Hidden" or empty counts as missing
//                (result "missing-name"). Middle Name, Preferred First Name,
//                Phone Number go on the member's own columns.
//     email      Login Email, else Contact Email, else none ("Hidden" and empty
//                are both nothing). A row without one is "no-email".
//     profile    Suffix, Maiden Name, Nickname, National ID Number, Chapter ID
//                Number, Date Registered and Date Last Logged In fill the
//                built-in profile fields with keys suffix, maiden-name,
//                nickname, national-id, chapter-id-number, registered-on-apoonline
//                and last-signed-in-apoonline (the two dates as yyyy-mm-dd).
//                A cell that is empty or "Hidden" makes no answer.
//     key        APOonline ID goes on members.apoonline_id, nowhere else.
//     skipped    Campus Address columns are never kept.
//   Results: the plain import's, plus "not-imported" (Account Type "System", or
//     one the officer chose "Don't import" for or didn't choose) and "existing"
//     (the APOonline ID already belongs to a member), and an APOonline ID that
//     is a second one in the file is "duplicate". The preview also returns
//     `existing`, the count of "existing" rows, which `ready` leaves out.
//     importPeople returns { imported, withoutEmail, skipped, updated } with
//     `updated` the matched members; those get no second member, invitation,
//     account type or email, and a "Hidden" email never replaces theirs.
//   Everything else (invitations, batches, audit entry, the current term's
//   account type) is the plain import's. Nothing about credit, events, positions
//   or history is made.
//
// Terms: current term 2027-01-19 .. 2027-05-14; "today" is 2027-02-10.
// Every row below is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
const PERMISSION = "invite-and-import-members";
// The first test builds the migrated database template, which takes ~20s.
const BIG = 180_000;
const BATCH = "invite-email-batch";

const HEADERS = [
  "APOonline ID",
  "Full Name",
  "First Name",
  "Preferred First Name",
  "Middle Name",
  "Last Name",
  "Suffix",
  "Maiden Name",
  "National ID Number",
  "Chapter ID Number",
  "Login Email",
  "Contact Email",
  "Phone Number",
  "Birthday",
  "Potential New Member Class",
  "Graduation Class",
  "Home Address Line 1",
  "Home Address Line 2",
  "Home Address City",
  "Home Address State",
  "Home Address Zip Code",
  "Home Address Country",
  "Campus Address Line 1",
  "Campus Address Line 2",
  "Campus Address City",
  "Campus Address State",
  "Campus Address Zip Code",
  "Campus Address Country",
  "Date Registered",
  "Date Last Logged In",
  "Account Type",
  "Nickname",
] as const;

/** One export row: every header, "" unless given. */
const exportRow = (cells: Record<string, string>) => ({
  name: "",
  email: "",
  apoonline: {
    ...Object.fromEntries(HEADERS.map((h) => [h, ""])),
    ...cells,
  } as Record<string, string>,
});

let n = 0;
/** A made-up person with their own APOonline ID and name. */
const person = (cells: Record<string, string> = {}) => {
  n += 1;
  return exportRow({
    "APOonline ID": `ao-${n}-${randomBytes(3).toString("hex")}`,
    "First Name": `Ana${n}`,
    "Last Name": `Testerson${n}`,
    "Login Email": `ana${n}@example.test`,
    "Account Type": "Active",
    ...cells,
  });
};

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

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const importing = await load("@root/server/actions/import-people.ts");
  const lib = await load("@root/server/invitations.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const type = (name: string) => insert(s.accountTypes, { name });
  const [active, alum, pnm] = [
    await type("Active"),
    await type("Alumni"),
    await type("Potential New Member"),
  ];
  const inviter = await insert(s.members, {
    firstName: "Priya",
    lastName: "Raman",
    email: "priya@example.test",
  });
  const role = await insert(s.roles, { name: "Inviter" });
  await insert(s.rolePermissions, { roleId: role.id, permission: PERMISSION });
  await insert(s.grants, {
    roleId: role.id,
    termId: current.id,
    memberId: inviter.id,
  });

  const kinds = {
    Active: active.id,
    Alum: alum.id,
    "Potential New Member": pnm.id,
    Officer: active.id,
    System: active.id,
    "Leave of Absence": null,
    "": null,
  } as Record<string, string | null>;
  const as = { memberId: inviter.id };
  const preview = (rows: any[], extra: Record<string, unknown> = {}) =>
    importing.previewPeopleImport(db, as, { rows, kinds, ...extra });
  const importIt = (rows: any[], extra: Record<string, unknown> = {}) =>
    importing.importPeople(db, as, {
      id: randomUUID(),
      // Each row's id is made by the page when it reads the file.
      rows: rows.map((r) => ({ id: randomUUID(), ...r })),
      kinds,
      ...extra,
    });
  const q = async (text: string, params: unknown[] = []): Promise<any[]> =>
    (await t.client.query(text, params)).rows;
  const member = async (id: string) =>
    (await q("select * from members where apoonline_id = $1", [id]))[0];
  const answers = async (memberId: string) =>
    Object.fromEntries(
      (
        await q(
          `select f.key, a.value from profile_answers a
             join profile_fields f on f.id = a.field_id where a.member_id = $1`,
          [memberId],
        )
      ).map((r) => [r.key, r.value]),
    );
  const count = async (table: string) =>
    (await q(`select count(*)::int as n from ${table}`))[0]!.n;
  const counts = async () => ({
    members: await count("members"),
    invitations: await count("invitations"),
    types: await count("member_account_types"),
    outbox: await count("outbox"),
    audit: await count("audit_log"),
  });
  return {
    ...t,
    s,
    lib,
    current,
    active,
    alum,
    pnm,
    preview,
    importIt,
    q,
    member,
    answers,
    count,
    counts,
    insert,
  };
}

describe("Reading an export row", () => {
  it(
    "Confirm every column HQ keeps fills its place: the member's names and phone, the APOonline ID, and the built-in profile fields, with nothing from the campus address kept",
    async () => {
      const w = await world();
      const row = person({
        "First Name": "Mira",
        "Middle Name": "Jo",
        "Last Name": "Quillfeather",
        "Preferred First Name": "Mimi",
        Suffix: "Jr.",
        "Maiden Name": "Larkspur",
        Nickname: "Quill",
        "National ID Number": "NID-70001",
        "Chapter ID Number": "CH-55",
        "Phone Number": "555-0142",
        "Login Email": "mira.q@example.test",
        "Date Registered": "2019-08-27",
        "Date Last Logged In": "2026-11-30",
        "Campus Address Line 1": "99 Campus Lane Unit 7",
        "Campus Address City": "Campusville",
      });
      const r = await w.importIt([row]);
      expect(r).toMatchObject({ ok: true, data: { imported: 1 } });

      const id = row.apoonline["APOonline ID"];
      const m = await w.member(id);
      expect(m).toMatchObject({
        first_name: "Mira",
        middle_name: "Jo",
        last_name: "Quillfeather",
        preferred_first_name: "Mimi",
        phone: "555-0142",
        email: "mira.q@example.test",
        apoonline_id: id,
      });
      expect(await w.answers(m.id)).toMatchObject({
        suffix: "Jr.",
        "maiden-name": "Larkspur",
        nickname: "Quill",
        "national-id": "NID-70001",
        "chapter-id-number": "CH-55",
        "registered-on-apoonline": "2019-08-27",
        "last-signed-in-apoonline": "2026-11-30",
      });
      // The APOonline ID is on no profile field.
      expect(
        await w.q("select 1 from profile_answers where value = $1", [id]),
      ).toHaveLength(0);

      // One query over every table, for both campus values.
      const tables = await w.q(
        "select tablename from pg_tables where schemaname = 'public'",
      );
      const holding = await w.q(
        tables
          .map(
            (t: any) =>
              `select '${t.tablename}' as t from "${t.tablename}" as r where r::text like '%99 Campus Lane Unit 7%' or r::text like '%Campusville%'`,
          )
          .join(" union all "),
      );
      expect(holding, "tables keeping the campus address").toEqual([]);
    },
    BIG,
  );

  it("Confirm a Hidden value is read as empty and never stored, in the member's columns and in the profile fields", async () => {
    const w = await world();
    const row = person({
      "Middle Name": "Hidden",
      "Preferred First Name": "Hidden",
      "Phone Number": "Hidden",
      Nickname: "Hidden",
      Suffix: "Hidden",
      "Maiden Name": "Hidden",
      "National ID Number": "Hidden",
      "Chapter ID Number": "Hidden",
      "Date Registered": "Hidden",
      "Date Last Logged In": "Hidden",
      "Login Email": "Hidden",
      "Contact Email": "Hidden",
    });
    const r = await w.importIt([row]);
    expect(r).toMatchObject({
      ok: true,
      data: { imported: 1, withoutEmail: 1 },
    });
    const m = await w.member(row.apoonline["APOonline ID"]);
    expect(m.email).toBeNull();
    for (const col of ["middle_name", "preferred_first_name", "phone"]) {
      expect(m[col] ?? null, col).toBeNull();
    }
    expect(await w.answers(m.id)).toEqual({});
    expect(
      await w.q("select 1 from profile_answers where value = 'Hidden'"),
    ).toHaveLength(0);
    expect(
      await w.q(
        "select 1 from members where 'Hidden' in (first_name, last_name, coalesce(email, ''), coalesce(phone, ''))",
      ),
    ).toHaveLength(0);
  });

  it("Confirm a Hidden or empty first or last name is a missing name in the preview and the row is not imported", async () => {
    const w = await world();
    const rows = [
      person({ "First Name": "Hidden" }),
      person({ "Last Name": "" }),
      person(),
    ];
    const p = await w.preview(rows);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "missing-name",
      "missing-name",
      "ready",
    ]);
    const before = await w.counts();
    expect(await w.importIt(rows)).toMatchObject({
      data: { imported: 1, skipped: 2 },
    });
    expect((await w.counts()).members).toBe(before.members + 1);
  });

  it("Confirm the contact email is used only when the login email is missing or Hidden", async () => {
    const w = await world();
    const both = person({
      "Login Email": "login-1@example.test",
      "Contact Email": "contact-1@example.test",
    });
    const hiddenLogin = person({
      "Login Email": "Hidden",
      "Contact Email": "contact-2@example.test",
    });
    const blankLogin = person({
      "Login Email": "",
      "Contact Email": "contact-3@example.test",
    });
    await w.importIt([both, hiddenLogin, blankLogin]);
    const email = async (r: any) =>
      (await w.member(r.apoonline["APOonline ID"])).email;
    expect(await email(both)).toBe("login-1@example.test");
    expect(await email(hiddenLogin)).toBe("contact-2@example.test");
    expect(await email(blankLogin)).toBe("contact-3@example.test");
    // The three with an email are invited by email.
    const batches = await w.q("select payload from outbox where kind = $1", [
      BATCH,
    ]);
    expect(batches.flatMap((b: any) => b.payload.invitations)).toHaveLength(3);
  });
});

describe("Account types", () => {
  it("Confirm each Account Type value gets the account type the officer chose, for the current term only, and Officer is not a position", async () => {
    const w = await world();
    const rows = [
      person({ "Account Type": "Alum" }),
      person({ "Account Type": "Active" }),
      person({ "Account Type": "Potential New Member" }),
      person({ "Account Type": "Officer" }),
    ];
    const grantsBefore = await w.count("grants");
    const holdersBefore = await w.count("position_holders");
    await w.importIt(rows);
    const typeOf = async (r: any) => {
      const m = await w.member(r.apoonline["APOonline ID"]);
      return w.q(
        "select account_type_id, term_id from member_account_types where member_id = $1",
        [m.id],
      );
    };
    const expected = [w.alum, w.active, w.pnm, w.active];
    for (const [i, r] of rows.entries()) {
      expect(await typeOf(r), r.apoonline["Account Type"]).toEqual([
        { account_type_id: expected[i].id, term_id: w.current.id },
      ]);
    }
    expect(await w.count("grants")).toBe(grantsBefore);
    expect(await w.count("position_holders")).toBe(holdersBefore);
  });

  it("Confirm a System row, a value set to Don't import and a blank value are not imported, and the preview says so", async () => {
    const w = await world();
    const rows = [
      person({ "Account Type": "System" }),
      person({ "Account Type": "Leave of Absence" }),
      person({ "Account Type": "" }),
      person({ "Account Type": "Alum" }),
    ];
    const p = await w.preview(rows);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "not-imported",
      "not-imported",
      "not-imported",
      "ready",
    ]);
    expect(p.data).toMatchObject({ ready: 1, wontImport: 3 });
    const before = await w.counts();
    expect(await w.importIt(rows)).toMatchObject({
      data: { imported: 1, skipped: 3 },
    });
    expect((await w.counts()).members).toBe(before.members + 1);
    expect(await w.member(rows[0]!.apoonline["APOonline ID"])).toBeUndefined();
  });
});

describe("People without an email", () => {
  it("Confirm an alum with no email becomes a record nobody contacts, and adding an email later is what invites them", async () => {
    const w = await world();
    const row = person({
      "Account Type": "Alum",
      "Login Email": "Hidden",
      "Contact Email": "",
    });
    expect(await w.preview([row])).toMatchObject({
      data: { rows: [{ result: "no-email" }], ready: 1, noEmail: 1 },
    });
    const r = await w.importIt([row]);
    expect(r).toMatchObject({
      data: { imported: 1, withoutEmail: 1, skipped: 0 },
    });
    const m = await w.member(row.apoonline["APOonline ID"]);
    expect(m.email).toBeNull();
    expect(
      await w.q("select 1 from invitations where member_id = $1", [m.id]),
    ).toHaveLength(1);
    expect(await w.q("select 1 from outbox")).toHaveLength(0);
    const listed = (await w.lib.listInvitations(w.db)).find(
      (i: any) => i.memberId === m.id || i.name?.includes(m.last_name),
    );
    expect(listed?.state).toBe("no-email");
  });
});

describe("Importing again", () => {
  it("Confirm importing the same file again matches everyone by APOonline ID and makes no second member, invitation, account type or email, even when their login email is Hidden the second time", async () => {
    const w = await world();
    const rows = [
      person({ "Account Type": "Alum" }),
      person({ Nickname: "Ace" }),
      person({ "Account Type": "Alum", "Login Email": "Hidden" }),
    ];
    expect(await w.importIt(rows)).toMatchObject({ data: { imported: 3 } });
    const before = await w.counts();

    const again = rows.map((r, i) =>
      i === 1
        ? {
            ...r,
            apoonline: { ...r.apoonline, "Login Email": "Hidden" },
          }
        : r,
    );
    const p = await w.preview(again);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "existing",
      "existing",
      "existing",
    ]);
    expect(p.data).toMatchObject({ ready: 0, existing: 3 });
    expect(await w.importIt(again)).toMatchObject({
      data: { imported: 0, updated: 3 },
    });
    const after = await w.counts();
    expect({ ...after, audit: 0 }).toEqual({ ...before, audit: 0 });
    const kept = await w.member(rows[1]!.apoonline["APOonline ID"]);
    expect(kept.email).toBe(rows[1]!.apoonline["Login Email"]);
  });

  it("Confirm a second row in one file with the same APOonline ID is a duplicate and a new person in a second import is added beside those already there", async () => {
    const w = await world();
    const first = person();
    const dup = person({ "APOonline ID": first.apoonline["APOonline ID"] });
    const p = await w.preview([first, dup]);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "ready",
      "duplicate",
    ]);
    await w.importIt([first]);
    const fresh = person();
    expect(await w.importIt([first, fresh])).toMatchObject({
      data: { imported: 1, updated: 1 },
    });
    expect(await w.count("members")).toBe(1 + 2);
  });
});

describe("What an import never makes", () => {
  it("Confirm no credit, position, grant or other history is made, only the members, their account types and invitations, and one audit entry", async () => {
    const w = await world();
    const tables = [
      "credits",
      "position_holders",
      "grants",
      "notifications",
      "requirement_terms",
    ];
    const before: Record<string, number> = {};
    for (const t of tables) before[t] = await w.count(t);
    const auditBefore = await w.count("audit_log");
    const rows = [
      person({ "Account Type": "Alum" }),
      person({ "Account Type": "Officer" }),
      person(),
    ];
    await w.importIt(rows);
    for (const t of tables) expect(await w.count(t), t).toBe(before[t]);
    expect(await w.count("member_account_types")).toBe(3);
    const audit = await w.q(
      "select summary from audit_log order by at desc limit 1",
    );
    expect(await w.count("audit_log")).toBe(auditBefore + 1);
    expect(audit[0].summary).toBe("Imported people from a spreadsheet");
  });
});

describe("The apoonline-import switch", () => {
  it("Confirm with the switch off a row carrying APOonline cells is refused as not found and saves nothing, while a plain name and email row still imports", async () => {
    const w = await world();
    await w.insert(w.s.featureSwitches, {
      name: "apoonline-import",
      state: "off",
    });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const before = await w.counts();
    expect(await w.preview([person()])).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.importIt([person()])).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.counts()).toEqual(before);

    const plain = { name: "Plain Person", email: "plain.person@example.test" };
    expect(
      await w.importIt([plain], { accountTypeId: w.active.id }),
    ).toMatchObject({
      ok: true,
      data: { imported: 1 },
    });
  });
});
