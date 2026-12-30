/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for importing APOonline's member export through the existing
// spreadsheet import, server side: how a row's cells fill a member and their
// built-in profile fields, "Hidden", the contact email fallback, mapping the
// export's Account Type values to HQ account types for the current term,
// alumni without an email, importing again, what an import never makes, and the
// PNM class each imported member keeps from the export.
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
//     PNM class  "Potential New Member Class" is kept on the member as written
//                and replaces the class worked out from their earliest term
//                wherever PNM class is shown or filtered. One that names no HQ
//                term is named in that preview row's `warnings`. A blank or
//                "Hidden" one leaves the worked-out class. Importing again fills
//                it in for a member who has none.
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
//   A row whose APOonline ID belongs to a member who was removed from the
//     chapter, including one whose account was deleted, is "not-imported", and
//     nothing about that member changes.
//   On the production site before January 1, 2027 the invitations are held
//     until then, as for the plain import (people-import.test.ts).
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
let savedVercelEnv: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  savedVercelEnv = process.env.VERCEL_ENV;
  delete process.env.VERCEL_ENV;
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  if (savedVercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = savedVercelEnv;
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
    inviter,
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
    "Confirm an APOonline import stores each phone in the standard form, and drops one it can't read with the usual warning while still importing the member",
    async () => {
      const w = await world();
      const good = person({ "Phone Number": "619.555.0134" });
      const short = person({ "Phone Number": "555-0142" });

      const seen = await w.preview([good, short]);
      expect(seen.data.rows[1].warnings).toContain(
        "Contact phone “555-0142” can't be used, so it wasn't imported.",
      );
      expect(await w.importIt([good, short])).toMatchObject({
        ok: true,
        data: { imported: 2 },
      });
      const phoneOf = async (row: typeof good) =>
        (await w.member(row.apoonline["APOonline ID"]!)).phone;
      expect(await phoneOf(good)).toBe("+1 (619) 555-0134");
      expect(await phoneOf(short)).toBeNull();
    },
    BIG,
  );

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
        "Phone Number": "619-555-0142",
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
        phone: "+1 (619) 555-0142",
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

  it("Confirm the second of two rows with one APOonline ID is still a duplicate after the file was imported, and fills nothing in when it's imported again", async () => {
    const w = await world();
    const first = { id: randomUUID(), ...person() };
    const twin = {
      id: randomUUID(),
      ...person({
        "APOonline ID": first.apoonline["APOonline ID"]!,
        "Phone Number": "(619) 555-0134",
      }),
    };
    const rows = [first, twin];
    expect(await w.importIt(rows)).toMatchObject({ data: { imported: 1 } });

    const p = await w.preview(rows);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "existing",
      "duplicate",
    ]);
    expect(p.data).toMatchObject({ ready: 0, existing: 1, fromFirstTry: 1 });
    expect(await w.importIt(rows)).toMatchObject({
      data: { imported: 0, updated: 0, skipped: 1 },
    });
    expect((await w.member(first.apoonline["APOonline ID"]!)).phone).toBeNull();
    expect(await w.count("members")).toBe(1 + 1);
  });
});

describe("Saving an export from an out-of-date preview", () => {
  /** The rows as the page saves them: ids of their own, and what was promised. */
  const promised = (rows: any[]) =>
    rows.map((r) => ({ id: randomUUID(), wouldImport: true, ...r }));

  it("Confirm saving an export again from a preview made before it was first saved isn't refused, since its people are found by APOonline ID and updated", async () => {
    const w = await world();
    const rows = [
      person({ "Login Email": "Hidden", "Contact Email": "" }),
      person(),
    ];
    const old = await w.preview(rows);
    expect(old.data.rows.map((r: any) => r.nameInHq)).toEqual([false, false]);
    expect((await w.importIt(promised(rows))).ok).toBe(true);

    const again = await w.importIt(promised(rows));
    expect(again, JSON.stringify(again)).toMatchObject({
      ok: true,
      data: { imported: 0, updated: 2, madeBefore: 0 },
    });
    // Already in HQ, so there is nobody to add under a name that's taken.
    const fresh = await w.preview(rows);
    expect(fresh.data.rows.map((r: any) => r.nameInHq)).toEqual([false, false]);
    expect(fresh.data.rows.map((r: any) => r.toCheck)).toEqual([false, false]);
  });

  it("Confirm saving is refused and changes nothing when a member the preview promised to update has since been removed", async () => {
    const w = await world();
    const rows = [person(), person()];
    expect((await w.importIt(rows)).ok).toBe(true);
    const shown = await w.preview(rows);
    expect(shown.data.rows.map((r: any) => r.result)).toEqual([
      "existing",
      "existing",
    ]);
    await w.q("update members set removed_at = $2 where apoonline_id = $1", [
      rows[0]!.apoonline["APOonline ID"],
      PINNED.toISOString(),
    ]);

    const before = await w.counts();
    expect(await w.importIt(promised(rows))).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { changed: [expect.any(String)] },
    });
    expect(await w.counts()).toEqual(before);
  });

  it("Confirm a warning about something other than a name doesn't put a row among those to check", async () => {
    const w = await world();
    const p = await w.preview([
      person({ "Potential New Member Class": "Fall 1987" }),
    ]);
    expect(p.data.rows[0].warnings).toHaveLength(1);
    expect(p.data.rows[0].toCheck).toBe(false);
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

/** What each screen that shows or filters PNM class reads it from. */
async function classes(w: Awaited<ReturnType<typeof world>>) {
  const { loadRoster, loadProfile } = await load(
    "@root/server/members/roster.ts",
  );
  const { loadOfficerTable } = await load("@root/server/members/table.ts");
  const { matches, NO_FILTER } = await load(
    "@root/server/members/table-view.ts",
  );
  const { loadTree } = await load("@root/server/family-tree.ts");
  const { loadTimeline } = await load("@root/server/members/timeline.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const { profileViewer } = await load("@root/server/profile-fields.ts");
  const access = await loadAccess(w.db, w.inviter.id);
  const viewer = await profileViewer(w.db, access);
  const roster = (await loadRoster(w.db, viewer)).members;
  const table = await loadOfficerTable(w.db, access, viewer);
  const tree = (await loadTree(w.db, viewer)).people;
  return {
    roster: (id: string) => roster.find((m: any) => m.id === id).pnmClass,
    profile: async (id: string) =>
      (await loadProfile(w.db, id, viewer)).pnmClass,
    tree: (id: string) => tree.find((m: any) => m.id === id).pnmClass,
    timeline: async (id: string) =>
      (await loadTimeline(w.db, id, viewer))
        .flatMap((t: any) => t.entries)
        .find((e: any) => e.kind === "joined").pnmClass,
    /** The classes the officer table's PNM class filter offers. */
    offered: table.columns
      .find((c: any) => c.id === "pnm-class")
      .options.map((o: any) => o.value) as string[],
    /** The member ids left when the officer table is filtered to a class. */
    filtered: (name: string) =>
      table.members
        .filter((m: any) =>
          matches(
            m,
            table.columns,
            { ...NO_FILTER, pnmClass: [name] },
            "",
            PINNED.getTime(),
          ),
        )
        .map((m: any) => m.id),
  };
}

const fall2019 = {
  name: "Fall 2019",
  startsOn: "2019-08-26",
  endsOn: "2019-12-13",
};
const classOf = (value: string) =>
  person({ "Potential New Member Class": value });
const idOf = async (w: Awaited<ReturnType<typeof world>>, row: any) =>
  (await w.member(row.apoonline["APOonline ID"])).id as string;

describe("PNM class", () => {
  it(
    "Confirm an imported member's PNM class from APOonline shows on their profile, the roster, the family tree and their timeline instead of the current term, and the officer table filters by it",
    async () => {
      const w = await world();
      await w.insert(w.s.terms, fall2019);
      const row = classOf("Fall 2019");
      const p = await w.preview([row]);
      expect(p.data.rows[0].warnings, "a class HQ has a term for").toEqual([]);
      await w.importIt([row]);
      const id = await idOf(w, row);
      const c = await classes(w);
      expect(c.roster(id)).toBe("Fall 2019");
      expect(await c.profile(id)).toBe("Fall 2019");
      expect(c.tree(id)).toBe("Fall 2019");
      expect(await c.timeline(id)).toBe("Fall 2019");
      expect(c.offered.filter((o) => o === "Fall 2019")).toHaveLength(1);
      expect(c.filtered("Fall 2019")).toEqual([id]);
      expect(c.filtered("Spring 2027")).not.toContain(id);
    },
    BIG,
  );

  it("Confirm a PNM class that names no HQ term is kept as written, listed as a warning in the import preview, and offered and matched by the officer table's filter", async () => {
    const w = await world();
    const row = classOf("Fall 1987");
    const p = await w.preview([row]);
    expect(p.data.rows[0].result).toBe("ready");
    expect(p.data.rows[0].warnings).toEqual([
      expect.stringContaining("Fall 1987"),
    ]);
    expect(p.data.rows[0].warnings[0]).toMatch(
      /PNM class|Potential New Member/i,
    );
    await w.importIt([row]);
    const id = await idOf(w, row);
    const c = await classes(w);
    expect(c.roster(id)).toBe("Fall 1987");
    expect(await c.profile(id)).toBe("Fall 1987");
    expect(c.tree(id)).toBe("Fall 1987");
    expect(await c.timeline(id)).toBe("Fall 1987");
    expect(c.offered.filter((o) => o === "Fall 1987")).toHaveLength(1);
    expect(c.filtered("Fall 1987")).toEqual([id]);
  });

  it("Confirm a member with no imported class, whether they joined through HQ or their export cell was blank or Hidden, still has the PNM class of their earliest term", async () => {
    const w = await world();
    const earlier = await w.insert(w.s.terms, {
      name: "Fall 2025",
      startsOn: "2025-08-25",
      endsOn: "2025-12-12",
    });
    const joined = await w.insert(w.s.members, {
      firstName: "Harper",
      lastName: "Quill",
    });
    for (const termId of [earlier.id, w.current.id]) {
      await w.db
        .insert(w.s.memberAccountTypes)
        .values({ memberId: joined.id, termId, accountTypeId: w.active.id });
    }
    const [blank, hidden, imported] = [
      classOf(""),
      classOf("Hidden"),
      classOf("Fall 1987"),
    ];
    await w.importIt([blank, hidden, imported]);
    const c = await classes(w);
    expect(await c.profile(joined.id)).toBe("Fall 2025");
    expect(c.roster(joined.id)).toBe("Fall 2025");
    for (const row of [blank, hidden]) {
      expect(await c.profile(await idOf(w, row))).toBe("Spring 2027");
    }
    expect(c.offered).not.toContain("Hidden");
    expect(await c.profile(await idOf(w, imported))).toBe("Fall 1987");
  });

  it("Confirm importing PNM classes makes no terms, account-type history, credit or notes, only the current term's account type", async () => {
    const w = await world();
    await w.insert(w.s.terms, fall2019);
    const tables = [
      "terms",
      "member_account_type_changes",
      "member_notes",
      "credits",
      "requirement_terms",
      "position_holders",
    ];
    const before: Record<string, number> = {};
    for (const t of tables) before[t] = await w.count(t);
    const rows = [classOf("Fall 2019"), classOf("Fall 1987")];
    await w.importIt(rows);
    for (const t of tables) expect(await w.count(t), t).toBe(before[t]);
    expect(await w.q("select term_id from member_account_types")).toEqual([
      { term_id: w.current.id },
      { term_id: w.current.id },
    ]);
    const c = await classes(w);
    expect(await c.profile(await idOf(w, rows[0]))).toBe("Fall 2019");
    expect(await c.profile(await idOf(w, rows[1]))).toBe("Fall 1987");
  });

  it("Confirm importing the export again fills in the PNM class for a member imported without one", async () => {
    const w = await world();
    const first = person();
    await w.importIt([first]);
    const again = {
      ...first,
      apoonline: {
        ...first.apoonline,
        "Potential New Member Class": "Fall 1987",
      },
    };
    expect(await w.importIt([again])).toMatchObject({
      data: { imported: 0, updated: 1 },
    });
    const c = await classes(w);
    expect(await c.profile(await idOf(w, first))).toBe("Fall 1987");
  });

  it("Confirm importing the export again leaves an officer's correction of a PNM class in place", async () => {
    const w = await world();
    const term = await w.insert(w.s.terms, fall2019);
    const row = classOf("Fall 1987");
    await w.importIt([row]);
    const id = await idOf(w, row);
    await w.insert(w.s.admins, { memberId: w.inviter.id });
    const { correctPnmClass } = await load("@root/server/actions/pnm-class.ts");
    const corrected = await correctPnmClass(
      w.db,
      { memberId: w.inviter.id },
      { memberId: id, correction: { termId: term.id } },
    );
    expect(corrected.ok, JSON.stringify(corrected)).toBe(true);
    expect(await w.importIt([row])).toMatchObject({ data: { updated: 1 } });
    const c = await classes(w);
    expect(await c.profile(id)).toBe("Fall 2019");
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

describe("Members who have left", () => {
  it("Confirm importing the export again leaves a removed member and a deleted account exactly as they are, and says their rows won't be imported", async () => {
    const w = await world();
    const members = await load("@root/server/actions/members.ts");
    await w.insert(w.s.admins, { memberId: w.inviter.id });
    const rows = [person(), person(), person()];
    const [removed, deleted, staying] = rows;
    expect(await w.importIt(rows)).toMatchObject({ data: { imported: 3 } });
    const idOf = async (r: any) =>
      (await w.member(r.apoonline["APOonline ID"])).id as string;
    const gone = [await idOf(removed), await idOf(deleted)];
    for (const [action, memberId] of [
      [members.removeMember, gone[0]],
      [members.deleteAccount, gone[1]],
    ]) {
      const r = await action(w.db, { memberId: w.inviter.id }, { memberId });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }

    // A new term, so an import would have an account type to write.
    await w.q("update terms set is_current = false");
    await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: true,
    });
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-09-10T20:00:00Z"),
    );
    // The export again, with details HQ didn't have the first time.
    const again = rows.map((r) => ({
      ...r,
      apoonline: {
        ...r.apoonline,
        "Middle Name": "Jo",
        "Preferred First Name": "Annie",
        "Phone Number": "619-555-0142",
        Birthday: "2004-03-09",
        Nickname: "Ace",
        "Maiden Name": "Larkspur",
        "Potential New Member Class": "Fall 1987",
        "Date Last Logged In": "2027-09-01",
      },
    }));

    const everythingAbout = async (id: string) => ({
      member: await w.q("select * from members where id = $1", [id]),
      answers: await w.q(
        "select * from profile_answers where member_id = $1 order by field_id",
        [id],
      ),
      types: await w.q(
        "select * from member_account_types where member_id = $1",
        [id],
      ),
      invitations: await w.q("select * from invitations where member_id = $1", [
        id,
      ]),
    });
    const before = await Promise.all(gone.map(everythingAbout));
    const counted = await w.counts();

    const p = await w.preview(again);
    expect(p.data.rows.map((x: any) => x.result)).toEqual([
      "not-imported",
      "not-imported",
      "existing",
    ]);
    expect(p.data).toMatchObject({ ready: 0, existing: 1, wontImport: 2 });
    expect(await w.importIt(again)).toMatchObject({
      ok: true,
      data: { imported: 0, updated: 1, skipped: 2 },
    });

    expect(await Promise.all(gone.map(everythingAbout))).toEqual(before);
    const after = await w.counts();
    expect([after.members, after.invitations, after.outbox]).toEqual([
      counted.members,
      counted.invitations,
      counted.outbox,
    ]);
    // The one still in the chapter is filled in as before.
    expect((await w.member(staying!.apoonline["APOonline ID"])).phone).toBe(
      "+1 (619) 555-0142",
    );
  });
});

describe("Holding the invitations until launch", () => {
  it("Confirm an APOonline import on the production site in December holds its invitations until January 1, and importing the same file again still names that day", async () => {
    const w = await world();
    const settings = await load("@root/server/actions/chapter-settings.ts");
    await w.insert(w.s.admins, { memberId: w.inviter.id });
    const zone = await settings.changeChapterSettings(
      w.db,
      { memberId: w.inviter.id },
      { timeZone: "America/Los_Angeles" },
    );
    expect(zone.ok, JSON.stringify(zone)).toBe(true);
    // Production has every feature off until it's switched on.
    process.env.VERCEL_ENV = "production";
    for (const name of ["invitations", "apoonline-import"]) {
      await w.insert(w.s.featureSwitches, { name, state: "everyone" });
    }
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2026-12-22T20:00:00Z"),
    );

    const rows = [person(), person()];
    // The preview of an export says when they'll go, before anything is saved.
    expect(await w.preview(rows)).toMatchObject({
      ok: true,
      data: {
        invitationsFrom: {
          at: "2027-01-01T08:00:00.000Z",
          timeZone: "America/Los_Angeles",
        },
      },
    });
    expect(await w.importIt(rows)).toMatchObject({
      ok: true,
      data: { imported: 2, invitationsOn: "2027-01-01" },
    });
    const dates = await w.q("select sent_at, expires_at from invitations");
    expect(dates).toEqual(
      Array(2).fill({
        sent_at: new Date("2027-01-01T08:00:00Z"),
        expires_at: new Date("2027-01-08T08:00:00Z"),
      }),
    );
    expect(await w.importIt(rows)).toMatchObject({
      ok: true,
      data: { imported: 0, updated: 2, invitationsOn: "2027-01-01" },
    });
  });
});
