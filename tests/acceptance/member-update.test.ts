/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for updating members in bulk from HQ's own member list,
// server side: the download that carries each member's App ID, the preview of
// what a file would change, and the import that makes those changes. Vitest +
// PGlite. The screens are in member-update.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/member-download.ts
//     downloadMembers(db, actor, { memberIds?, columns? }) ->
//       { fileName: "members-YYYY-MM-DD.csv", csv }, audited "members.download".
//       Needs "download-csvs" and being able to open the officer table; behind
//       the "roster" switch. `columns` are officer table column ids. Headings:
//       "App ID", "Name", then the column labels.
//   server/actions/member-update.ts (both need "manage-the-roster", behind the
//   "invitations" switch)
//     previewMemberUpdate(db, actor, { columns, rows }) -> { members:
//       [{ memberId, name, details: [{ column, was, now, effect?,
//       signsInWith? }] }], skipped: [{ row, name, label, reason }],
//       leftOut: [{ column, reason }], unchanged }. Saves nothing.
//     updateMembers(db, actor, { id, columns, rows }) -> { updated,
//       invitations, links, invitationsOn }; action "members.update-from-list",
//       one audit entry, none when nothing changes. invitationsOn is
//       "2027-01-01" on every run on the production site before that day in
//       the chapter's time zone, even one that makes no invitations, and null
//       otherwise; the invitations it makes then are held until that day.
//       previewMemberUpdate also returns invitationsFrom: { at, timeZone } on
//       each such run: that midnight as an ISO string and the chapter's zone,
//       so a wrong zone is noticed before anyone presses Update. Null
//       otherwise.
//
// Every person below is made up.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { accountSetting } from "../support/google-accounts.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const NOW = new Date("2027-02-10T20:00:00Z");
const BIG = 180_000;
const ACTION = "members.update-from-list";
// HQ already asks for "edit-member-details" to correct the address of someone
// with no account, so an officer who edits from the list holds both.
const MANAGE = ["manage-the-roster", "edit-member-details"] as const;
const DOWNLOAD = "download-csvs";
const RESET = "force-a-password-reset";
const STATUS = "change-a-members-status";

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    VERCEL_ENV: process.env.VERCEL_ENV,
    GOOGLE_INTERNAL_CLIENT_ID: process.env.GOOGLE_INTERNAL_CLIENT_ID,
    GOOGLE_INTERNAL_CLIENT_SECRET: process.env.GOOGLE_INTERNAL_CLIENT_SECRET,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  delete process.env.APP_SWITCHES;
  delete process.env.VERCEL_ENV;
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

type Person = {
  id: string;
  name: string;
  email: string | null;
  accountId: string | null;
};
type MemberInput = {
  first?: string;
  last: string;
  /** Null for none. Made from the name when left out. */
  email?: string | null;
  phone?: string;
  /** Has an account and has signed in. */
  signedIn?: boolean;
  invited?: boolean;
  type?: string;
};

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const download = await load("@root/server/actions/member-download.ts");
  const update = await load("@root/server/actions/member-update.ts");
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["invitations", "roster", "force-password-reset"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  const active = await insert(s.accountTypes, {
    name: "Test Active",
    pluralName: "Test Actives",
  });
  const associate = await insert(s.accountTypes, {
    name: "Test Associate",
    pluralName: "Test Associates",
  });
  const field = (name: string, kind: string, options: string[] = []) =>
    insert(s.profileFields, {
      name,
      kind,
      options,
      visibility: "everyone",
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      sortOrder: 100,
    });
  const major = await field("Major", "short-text");
  const shirt = await field("Shirt colour", "choice", ["Red", "Blue"]);
  const joined = await field("Pinned on", "date");

  const member = async (input: MemberInput): Promise<Person> => {
    const first = input.first ?? "Pat";
    const name = `${first} ${input.last}`;
    const email =
      input.email === undefined
        ? `${first}.${input.last}@example.test`.toLowerCase()
        : input.email;
    let accountId: string | null = null;
    if (input.signedIn) {
      accountId = (
        await createAccount(db, {
          email,
          password: "a-long-made-up-password-for-tests",
          name,
        })
      ).id;
      await db
        .update(s.accounts)
        .set({ lastSignedInAt: NOW })
        .where(eq(s.accounts.id, accountId));
    }
    const { id } = await insert(s.members, {
      firstName: first,
      lastName: input.last,
      email,
      phone: input.phone ?? null,
      accountId,
    });
    if (input.invited) {
      await insert(s.invitations, {
        memberId: id,
        tokenHash: `hash-${id}`,
        sentAt: NOW,
        expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
      });
    }
    await db.insert(s.memberAccountTypes).values({
      memberId: id,
      termId: term.id,
      accountTypeId: input.type ?? active.id,
    });
    return { id, name, email, accountId };
  };

  let officers = 0;
  const officer = async (...permissions: string[]) => {
    const m = await member({
      first: "Olive",
      last: `Officer${++officers}`,
      signedIn: true,
    });
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return { memberId: m.id, ...m };
  };
  const lister = await officer(...MANAGE, DOWNLOAD);

  const getDownload = async (actor: any, input: any = {}) => {
    const r = await download.downloadMembers(db, actor, input);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    const csv: string = r.data.csv;
    const [headers, ...rows] = Papa.parse<string[]>(
      csv.replace(/^\uFEFF/, ""),
      {
        skipEmptyLines: true,
      },
    ).data;
    const records = rows.map(
      (row) =>
        Object.fromEntries(headers!.map((h, i) => [h, row[i]!])) as Record<
          string,
          string
        >,
    );
    return {
      fileName: r.data.fileName as string,
      csv,
      headers: headers!,
      rows,
      records,
    };
  };
  /** A member's App ID, read from the download as an officer would. */
  const hqId = async (m: Person) => {
    const { records } = await getDownload(lister, { memberIds: [m.id] });
    expect(records).toHaveLength(1);
    return records[0]!["App ID"]!;
  };

  /** A file as the preview takes it: the headings, then each row's cells. */
  const file = (headings: string[], ...rows: Record<string, string>[]) => ({
    columns: headings,
    rows: rows.map((r) => headings.map((h) => r[h] ?? "")),
  });
  const preview = async (actor: any, input: any) => {
    const r = await update.previewMemberUpdate(db, actor, input);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    return r.data;
  };
  const apply = async (actor: any, input: any, id = randomUUID()) => {
    const r = await update.updateMembers(db, actor, { id, ...input });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    return r.data;
  };

  const rowsOf = async (table: string) =>
    (await t.client.query(`select * from ${table}`)).rows as any[];
  /** Everything an import could write, to prove nothing was written. */
  const snapshot = async () => {
    const out: Record<string, string[]> = {};
    for (const table of [
      "members",
      "profile_answers",
      "member_account_types",
      "invitations",
      "outbox",
      "audit_log",
      '"user"',
    ]) {
      out[table] = (await rowsOf(table)).map((r) => JSON.stringify(r)).sort();
    }
    return out;
  };
  const record = async (m: Person) =>
    (await rowsOf("members")).find((r) => r.id === m.id);
  const answer = async (m: Person, fieldId: string) =>
    (await rowsOf("profile_answers")).find(
      (r) => r.member_id === m.id && r.field_id === fieldId,
    )?.value;
  const statusOf = async (m: Person) =>
    (await rowsOf("member_account_types")).find((r) => r.member_id === m.id)
      .account_type_id;
  const invitationsOf = async (m: Person) =>
    (await rowsOf("invitations")).filter((r) => r.member_id === m.id);
  /** Outbox rows that would email this member's invitation. */
  const inviteMailFor = async (m: Person) => {
    const mine = await invitationsOf(m);
    return (await rowsOf("outbox")).filter(
      (o) =>
        ["invite-email", "invite-email-batch"].includes(o.kind) &&
        mine.some((i) => JSON.stringify(o.payload).includes(i.id)),
    );
  };
  const audits = async (action: string) =>
    (await rowsOf("audit_log")).filter((r) => r.action === action);
  const switchOff = async (name: string) => {
    await t.client.query(
      "update feature_switch set state = 'off' where name = $1",
      [name],
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  return {
    db,
    s,
    download,
    update,
    types: { active, associate },
    fields: { major, shirt, joined },
    member,
    officer,
    lister,
    getDownload,
    hqId,
    file,
    preview,
    apply,
    rowsOf,
    snapshot,
    record,
    answer,
    statusOf,
    invitationsOf,
    inviteMailFor,
    audits,
    switchOff,
  };
}

const HEADINGS = ["App ID", "Name", "Email", "Phone", "Major"];

/** A preview's changes as { name: { column: [was, now] } }. */
const changes = (data: any) =>
  Object.fromEntries(
    data.members.map((m: any) => [
      m.name,
      Object.fromEntries(m.details.map((d: any) => [d.column, [d.was, d.now]])),
    ]),
  );
const detail = (data: any, m: Person, column: string) =>
  data.members
    .find((x: any) => x.memberId === m.id)
    ?.details.find((d: any) => d.column === column);
const leftOut = (data: any) =>
  Object.fromEntries(data.leftOut.map((c: any) => [c.column, c.reason]));

describe("the member download", () => {
  it(
    "Confirm a downloaded phone is in the standard form and uploading it back, or the same number written another way, changes nothing, while a new number is saved in the standard form and one that can't be read is skipped",
    async () => {
      const w = await world();
      const ana = await w.member({
        first: "Ana",
        last: "Lopez",
        phone: "619.555.0134",
      });
      const file = await w.getDownload(w.lister, { memberIds: [ana.id] });
      // As written, with nothing put in front of the "+".
      expect(file.records[0]!.Phone).toBe("+1 (619) 555-0134");

      const upload = (phone: string) =>
        w.file(["App ID", "Phone"], {
          "App ID": file.records[0]!["App ID"]!,
          Phone: phone,
        });
      for (const same of ["+1 (619) 555-0134", "1-619-555-0134"]) {
        const seen = await w.preview(w.lister, upload(same));
        expect(seen.members, same).toEqual([]);
        expect(seen.skipped, same).toEqual([]);
        expect(seen.unchanged, same).toBe(1);
      }

      const short = await w.preview(w.lister, upload("555-0142"));
      expect(short.members).toEqual([]);
      expect(short.skipped).toEqual([
        expect.objectContaining({
          label: "Bad phone",
          reason: "“555-0142” isn't a phone number.",
        }),
      ]);

      const next = upload("619.555.0199");
      expect(changes(await w.preview(w.lister, next))).toEqual({
        "Ana Lopez": { Phone: ["+1 (619) 555-0134", "+1 (619) 555-0199"] },
      });
      await w.apply(w.lister, next);
      expect((await w.record(ana)).phone).toBe("+1 (619) 555-0199");
    },
    BIG,
  );

  it(
    "Confirm the member download holds each member's App ID beside their details, and leaves out removed members",
    async () => {
      const w = await world();
      const ana = await w.member({
        first: "Ana",
        last: "Lopez",
        phone: "+1 (619) 555-0142",
      });
      const gone = await w.member({ first: "Gus", last: "Gone" });
      await w.db
        .update(w.s.members)
        .set({ removedAt: NOW })
        .where(eq(w.s.members.id, gone.id));

      const file = await w.getDownload(w.lister);
      expect(file.fileName).toBe("members-2027-02-10.csv");
      expect(file.csv.startsWith("\uFEFF")).toBe(true);
      expect(file.headers).toEqual([
        "App ID",
        "Name",
        "Status",
        "Position",
        "PNM class",
        "Email",
        "Phone",
        "Last signed in",
      ]);
      expect(file.records.map((r) => r.Name).sort()).toEqual(
        ["Ana Lopez", w.lister.name].sort(),
      );
      expect(file.records.find((r) => r.Name === ana.name)).toMatchObject({
        Status: "Test Active",
        Email: ana.email,
        Phone: "+1 (619) 555-0142",
      });
      const ids = file.records.map((r) => r["App ID"]);
      expect(ids.every(Boolean)).toBe(true);
      expect(new Set(ids).size).toBe(ids.length);
      expect(await w.audits("members.download")).toHaveLength(1);
    },
    BIG,
  );

  it(
    "Confirm the member download follows the chosen members and columns, App ID and Name first",
    async () => {
      const w = await world();
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      await w.member({ first: "Ben", last: "Carter" });

      const file = await w.getDownload(w.lister, {
        memberIds: [ana.id],
        columns: ["email", "status"],
      });
      expect(file.headers).toEqual(["App ID", "Name", "Email", "Status"]);
      expect(file.records.map((r) => r.Name)).toEqual(["Ana Lopez"]);
    },
    BIG,
  );

  it(
    "Confirm only someone with Download CSVs who can open the member table gets the member download",
    async () => {
      const w = await world();
      const noDownload = await w.officer(...MANAGE);
      const noTable = await w.officer(DOWNLOAD);
      for (const actor of [noDownload, noTable]) {
        expect(await w.download.downloadMembers(w.db, actor, {})).toEqual({
          ok: false,
          error: "forbidden",
        });
      }
      expect(await w.download.downloadMembers(w.db, null, {})).toEqual({
        ok: false,
        error: "not-signed-in",
      });
      await w.switchOff("roster");
      expect(await w.download.downloadMembers(w.db, w.lister, {})).toEqual({
        ok: false,
        error: "not-found",
      });
      expect(await w.audits("members.download")).toHaveLength(0);
    },
    BIG,
  );
});

describe("importing the member list back", () => {
  it(
    "Confirm the downloaded file imported back unchanged changes nothing",
    async () => {
      const w = await world();
      await w.member({
        first: "Ana",
        last: "Lopez",
        phone: "+1 (619) 555-0142",
      });
      await w.member({ first: "Ben", last: "Carter", email: null });
      const down = await w.getDownload(w.lister);
      const input = { columns: down.headers, rows: down.rows };
      const before = await w.snapshot();

      const seen = await w.preview(w.lister, input);
      expect(seen.members).toEqual([]);
      expect(seen.skipped).toEqual([]);
      expect(seen.unchanged).toBe(down.rows.length);

      expect(await w.apply(w.lister, input)).toEqual({
        updated: 0,
        invitations: 0,
        links: 0,
        invitationsOn: null,
      });
      expect(await w.snapshot()).toEqual(before);
    },
    BIG,
  );

  it(
    "Confirm each row is matched by App ID and never by name, and unknown, empty and repeated IDs are listed and skipped",
    async () => {
      const w = await world();
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const ben = await w.member({ first: "Ben", last: "Carter" });
      const cam = await w.member({ first: "Cam", last: "Diaz" });
      const [anaId, camId] = [await w.hqId(ana), await w.hqId(cam)];
      const unknown = randomUUID();
      const input = w.file(
        HEADINGS,
        // Another member's name on Ana's ID: the change is Ana's.
        { "App ID": anaId, Name: ben.name, Phone: "+1 (619) 555-0001" },
        { "App ID": unknown, Name: ben.name, Phone: "+1 (619) 555-0002" },
        { "App ID": "", Name: ben.name, Phone: "+1 (619) 555-0003" },
        { "App ID": camId, Name: cam.name, Phone: "+1 (619) 555-0004" },
        { "App ID": camId, Name: cam.name, Phone: "+1 (619) 555-0005" },
      );
      const members = (await w.rowsOf("members")).length;

      const seen = await w.preview(w.lister, input);
      expect(changes(seen)).toEqual({
        "Ana Lopez": { Phone: ["", "+1 (619) 555-0001"] },
      });
      expect(seen.skipped.map((r: any) => [r.row, r.label])).toEqual([
        [2, "Unknown App ID"],
        [3, "No App ID"],
        [4, "Duplicate"],
        [5, "Duplicate"],
      ]);
      expect(seen.skipped[0].reason).toContain(unknown.slice(0, 8));
      expect(seen.skipped[1].reason).toBe("This row's App ID is empty.");
      expect(seen.skipped[2].reason).toBe(
        "This App ID is on 2 rows. Neither is used.",
      );

      expect((await w.apply(w.lister, input)).updated).toBe(1);
      expect((await w.record(ana)).phone).toBe("+1 (619) 555-0001");
      expect((await w.record(ben)).phone).toBeNull();
      expect((await w.record(cam)).phone).toBeNull();
      expect(await w.rowsOf("members")).toHaveLength(members);
    },
    BIG,
  );

  it(
    "Confirm every change is listed row by row with what it was, an empty cell leaves HQ's value, and nothing is saved until the import is confirmed",
    async () => {
      const w = await world();
      const ana = await w.member({
        first: "Ana",
        last: "Lopez",
        phone: "+1 (619) 555-0142",
      });
      const ben = await w.member({ first: "Ben", last: "Carter" });
      await w.db.insert(w.s.profileAnswers).values({
        memberId: ana.id,
        fieldId: w.fields.major.id,
        value: "Biology",
      });
      const input = w.file(
        HEADINGS,
        {
          "App ID": await w.hqId(ana),
          Name: ana.name,
          Email: "ana.new@example.test",
          Phone: "+1 (619) 555-0199",
          // Empty: her major stays.
          Major: "",
        },
        {
          "App ID": await w.hqId(ben),
          Name: ben.name,
          Email: "",
          Major: "History",
        },
      );
      const before = await w.snapshot();

      const seen = await w.preview(w.lister, input);
      expect(changes(seen)).toEqual({
        "Ana Lopez": {
          Email: [ana.email, "ana.new@example.test"],
          Phone: ["+1 (619) 555-0142", "+1 (619) 555-0199"],
        },
        "Ben Carter": { Major: ["", "History"] },
      });
      expect(seen.members.map((m: any) => m.memberId)).toEqual([
        ana.id,
        ben.id,
      ]);
      // No account and no invitation: a corrected address sets nothing off.
      expect(detail(seen, ana, "Email").effect).toBeUndefined();
      expect(detail(seen, ana, "Email").signsInWith).toBeUndefined();
      expect(await w.snapshot()).toEqual(before);

      expect(await w.apply(w.lister, input)).toEqual({
        updated: 2,
        invitations: 0,
        links: 0,
        invitationsOn: null,
      });
      expect(await w.record(ana)).toMatchObject({
        email: "ana.new@example.test",
        phone: "+1 (619) 555-0199",
      });
      expect(await w.answer(ana, w.fields.major.id)).toBe("Biology");
      expect(await w.record(ben)).toMatchObject({ email: ben.email });
      expect(await w.answer(ben, w.fields.major.id)).toBe("History");
    },
    BIG,
  );

  it(
    "Confirm a changed sign-in email for a member who has signed in is flagged and changes only once they open the emailed link",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE, RESET);
      const jo = await w.member({
        first: "Jordan",
        last: "Lee",
        signedIn: true,
      });
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(jo),
        Name: jo.name,
        Email: "jordan.new@example.test",
      });

      const seen = await w.preview(officer, input);
      expect(detail(seen, jo, "Email")).toMatchObject({
        was: jo.email,
        now: "jordan.new@example.test",
        signsInWith: jo.email,
      });

      expect(await w.apply(officer, input)).toEqual({
        updated: 1,
        invitations: 0,
        links: 1,
        invitationsOn: null,
      });
      expect((await w.record(jo)).email).toBe(jo.email);
      const links = (await w.rowsOf("outbox")).filter(
        (o) => o.kind === "email-change-confirm",
      );
      expect(links).toHaveLength(1);

      // While that link is waiting, the same file asks for nothing more.
      const again = await w.preview(officer, input);
      expect(again.members).toEqual([]);
      const before = await w.snapshot();
      expect(await w.apply(officer, input)).toEqual({
        updated: 0,
        invitations: 0,
        links: 0,
        invitationsOn: null,
      });
      expect(await w.snapshot()).toEqual(before);
    },
    BIG,
  );

  it(
    "Confirm without Force a password reset a sign-in email change is skipped and the row's other changes still apply",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE);
      const jo = await w.member({
        first: "Jordan",
        last: "Lee",
        signedIn: true,
      });
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(jo),
        Name: jo.name,
        Email: "jordan.new@example.test",
        Phone: "+1 (619) 555-0111",
      });

      const seen = await w.preview(officer, input);
      expect(changes(seen)).toEqual({
        "Jordan Lee": { Phone: ["", "+1 (619) 555-0111"] },
      });
      expect(seen.skipped).toEqual([
        expect.objectContaining({
          row: 1,
          label: "Can't change",
          reason:
            "Changing Jordan's sign-in email needs the permission to force a password reset.",
        }),
      ]);

      expect(await w.apply(officer, input)).toMatchObject({
        updated: 1,
        links: 0,
      });
      expect(await w.record(jo)).toMatchObject({
        email: jo.email,
        phone: "+1 (619) 555-0111",
      });
      expect(
        (await w.rowsOf("outbox")).filter(
          (o) => o.kind === "email-change-confirm",
        ),
      ).toHaveLength(0);
    },
    BIG,
  );

  it(
    "Confirm a column the importer may not edit is left out and listed, and only the fields they may edit change",
    async () => {
      const w = await world();
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const headings = [
        "App ID",
        "Name",
        "Full first name",
        "Status",
        "Position",
        "PNM class",
        "Phone",
        "Last signed in",
        "Two-step sign-in",
        "Email bounces",
        "Family",
        "Bigs",
        "Littles",
        "Shoe size",
      ];
      const input = w.file(headings, {
        "App ID": await w.hqId(ana),
        Name: "Someone Else",
        "Full first name": "Anastasia",
        Status: "Test Associate",
        Position: "President",
        "PNM class": "Fall 1987",
        Phone: "+1 (619) 555-0177",
        "Last signed in": "2027-02-01",
        "Two-step sign-in": "On",
        "Email bounces": "Yes",
        Family: "Oak",
        Bigs: "Grace Liu",
        Littles: "Ben Carter",
        "Shoe size": "9",
      });

      const seen = await w.preview(w.lister, input);
      expect(changes(seen)).toEqual({
        "Ana Lopez": { Phone: ["", "+1 (619) 555-0177"] },
      });
      const out = leftOut(seen);
      expect(Object.keys(out).sort()).toEqual(
        headings.filter((h) => h !== "App ID" && h !== "Phone").sort(),
      );
      expect(out).toMatchObject({
        Name: "Names are changed on each member's profile.",
        "Full first name": "Names are changed on each member's profile.",
        "PNM class":
          "It comes from when each member joined, so it isn't changed here.",
        Position:
          "Positions aren't member details. Change them in Groups and positions.",
        Family: "Changed on the family tree.",
        Bigs: "Changed on the family tree.",
        Littles: "Changed on the family tree.",
        "Last signed in": "The app keeps these itself.",
        "Two-step sign-in": "The app keeps these itself.",
        "Email bounces": "The app keeps these itself.",
        Status:
          "Changing a status needs the permission to change a member's status.",
        "Shoe size": "Not one of the app's columns.",
      });

      const before = await w.record(ana);
      await w.apply(w.lister, input);
      expect(await w.record(ana)).toEqual({
        ...before,
        phone: "+1 (619) 555-0177",
      });
      expect(await w.statusOf(ana)).toBe(w.types.active.id);
      expect(await w.rowsOf("position_holders")).toHaveLength(0);
    },
    BIG,
  );

  it(
    "Confirm someone with Change a member's status changes statuses by name, and a row with an unknown status is skipped",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE, STATUS);
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const ben = await w.member({ first: "Ben", last: "Carter" });
      const headings = ["App ID", "Status", "Phone"];
      const input = w.file(
        headings,
        { "App ID": await w.hqId(ana), Status: "Test Associate" },
        {
          "App ID": await w.hqId(ben),
          Status: "Wizard",
          Phone: "+1 (619) 555-0123",
        },
      );

      const seen = await w.preview(officer, input);
      expect(changes(seen)).toEqual({
        "Ana Lopez": { Status: ["Test Active", "Test Associate"] },
      });
      expect(seen.leftOut).toEqual([]);
      expect(seen.skipped).toEqual([
        expect.objectContaining({ row: 2, label: "Bad status" }),
      ]);

      expect(seen.skipped[0].reason).toMatch(
        /^“Wizard” isn't a status in the app\. Use .+\.$/,
      );
      for (const type of ["Test Active", "Test Associate"]) {
        expect(seen.skipped[0].reason).toContain(type);
      }

      await w.apply(officer, input);
      expect(await w.statusOf(ana)).toBe(w.types.associate.id);
      expect(await w.statusOf(ben)).toBe(w.types.active.id);
      expect((await w.record(ben)).phone).toBeNull();
    },
    BIG,
  );

  it(
    "Confirm a row with a bad email, an address in use, an unknown option or a removed member is skipped whole, with the reason",
    async () => {
      const w = await world();
      const grace = await w.member({ first: "Grace", last: "Liu" });
      const gone = await w.member({ first: "Ben", last: "Carter" });
      const goneId = await w.hqId(gone);
      await w.db
        .update(w.s.members)
        .set({ removedAt: NOW })
        .where(eq(w.s.members.id, gone.id));
      const people: Person[] = [];
      for (const first of [
        "Ana",
        "Cam",
        "Dee",
        "Eli",
        "Fay",
        "Gil",
        "Hal",
        "Ira",
      ]) {
        people.push(await w.member({ first, last: "Rowe" }));
      }
      const [bad, taken, option, phone, twinA, twinB, date, both] = people as [
        Person,
        Person,
        Person,
        Person,
        Person,
        Person,
        Person,
        Person,
      ];
      const headings = [
        "App ID",
        "Email",
        "Phone",
        "Shirt colour",
        "Pinned on",
        "Major",
      ];
      const row = async (m: Person, cells: Record<string, string>) => ({
        "App ID": await w.hqId(m),
        Major: "History",
        ...cells,
      });
      const input = w.file(
        headings,
        await row(bad, { Email: "ben.carter@gmail" }),
        await row(taken, { Email: grace.email!.toUpperCase() }),
        await row(option, { "Shirt colour": "Plaid" }),
        await row(phone, { Phone: "call me" }),
        { "App ID": goneId, Major: "History" },
        await row(twinA, { Email: "twins@example.test" }),
        await row(twinB, { Email: "twins@example.test" }),
        await row(date, { "Pinned on": "soon" }),
        await row(both, { Phone: "never", "Shirt colour": "Green" }),
      );

      const seen = await w.preview(w.lister, input);
      const byRow = new Map<number, any>(
        seen.skipped.map((r: any) => [r.row, r]),
      );
      expect(byRow.get(1)).toMatchObject({
        label: "Bad email",
        reason: "“ben.carter@gmail” isn't an email address.",
      });
      expect(byRow.get(2)).toMatchObject({
        label: "Email in use",
        reason: "Grace Liu already uses this address.",
      });
      expect(byRow.get(3)).toMatchObject({
        label: "Bad choice",
        reason: "“Plaid” isn't one of Shirt colour's choices.",
      });
      expect(byRow.get(4)).toMatchObject({
        label: "Bad phone",
        reason: "“call me” isn't a phone number.",
      });
      expect(byRow.get(8)).toMatchObject({
        label: "Bad date",
        reason: "“soon” isn't a date.",
      });
      // One entry for each bad value in the row.
      expect(
        seen.skipped
          .filter((r: any) => r.row === 9)
          .map((r: any) => r.label)
          .sort(),
      ).toEqual(["Bad choice", "Bad phone"]);
      expect(byRow.get(5)).toMatchObject({
        label: "Removed",
        reason: "Ben Carter was removed from the chapter. Restore them first.",
      });
      // Two rows can't both take one new address.
      expect((byRow.get(6) ?? byRow.get(7))?.label).toBe("Email in use");

      await w.apply(w.lister, input);
      for (const m of [bad, taken, option, phone, date, both, gone]) {
        expect(await w.record(m)).toMatchObject({
          email: m.email,
          phone: null,
        });
        expect(await w.answer(m, w.fields.major.id)).toBeUndefined();
        expect(await w.answer(m, w.fields.shirt.id)).toBeUndefined();
      }
      expect(
        (await w.rowsOf("members")).filter(
          (r) => r.email === "twins@example.test",
        ).length,
      ).toBeLessThanOrEqual(1);
    },
    BIG,
  );

  it(
    "Confirm adding an email to a member who had none sends their invitation, and a member who still has none gets no way to sign in",
    async () => {
      const w = await world();
      const never = await w.member({ first: "Nia", last: "Park", email: null });
      const waiting = await w.member({
        first: "Wes",
        last: "Hall",
        email: null,
        invited: true,
      });
      const invited = await w.member({
        first: "Ivy",
        last: "Stone",
        invited: true,
      });
      const none = await w.member({ first: "Noa", last: "Reed", email: null });
      const oldHash = (await w.invitationsOf(invited))[0].token_hash;
      const input = w.file(
        HEADINGS,
        { "App ID": await w.hqId(never), Email: "nia@example.test" },
        { "App ID": await w.hqId(waiting), Email: "wes@example.test" },
        { "App ID": await w.hqId(invited), Email: "ivy.new@example.test" },
        { "App ID": await w.hqId(none), Phone: "+1 (619) 555-0155" },
      );

      const seen = await w.preview(w.lister, input);
      expect(detail(seen, never, "Email")).toMatchObject({
        was: "",
        effect: "invitation",
      });
      expect(detail(seen, waiting, "Email").effect).toBe("invitation");
      expect(detail(seen, invited, "Email").effect).toBe("new-invitation");
      expect(await w.invitationsOf(never)).toHaveLength(0);

      expect(await w.apply(w.lister, input)).toEqual({
        updated: 4,
        invitations: 3,
        links: 0,
        invitationsOn: null,
      });
      for (const m of [never, waiting, invited]) {
        expect(await w.invitationsOf(m)).toHaveLength(1);
        expect(await w.inviteMailFor(m)).toHaveLength(1);
      }
      // A new link, so the one sent to the old address stops working.
      expect((await w.invitationsOf(invited))[0].token_hash).not.toBe(oldHash);
      expect(await w.invitationsOf(none)).toHaveLength(0);
      expect(await w.record(none)).toMatchObject({
        email: null,
        account_id: null,
      });
    },
    BIG,
  );

  it(
    "Confirm a confirmed import is one action with one audit entry, and importing the same file again changes nothing",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE, STATUS);
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const nia = await w.member({ first: "Nia", last: "Park", email: null });
      const headings = ["App ID", "Status", "Email", "Phone", "Major"];
      const input = w.file(
        headings,
        {
          "App ID": await w.hqId(ana),
          Status: "Test Associate",
          Phone: "+1 (619) 555-0001",
          Major: "History",
        },
        { "App ID": await w.hqId(nia), Email: "nia@example.test" },
      );
      const before = (await w.rowsOf("audit_log")).length;

      expect(await w.apply(officer, input)).toMatchObject({
        updated: 2,
        invitations: 1,
      });
      expect(await w.rowsOf("audit_log")).toHaveLength(before + 1);
      expect(await w.audits(ACTION)).toHaveLength(1);

      const after = await w.snapshot();
      const again = await w.preview(officer, input);
      expect(again.members).toEqual([]);
      expect(again.skipped).toEqual([]);
      expect(again.unchanged).toBe(2);
      expect(await w.apply(officer, input)).toEqual({
        updated: 0,
        invitations: 0,
        links: 0,
        invitationsOn: null,
      });
      expect(await w.snapshot()).toEqual(after);
    },
    BIG,
  );

  it(
    "Confirm someone without Manage the roster is refused both the preview and the import",
    async () => {
      const w = await world();
      const other = await w.officer("invite-and-import-members", DOWNLOAD);
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(ana),
        Phone: "+1 (619) 555-0001",
      });
      const before = await w.snapshot();
      const both = (actor: unknown) =>
        Promise.all([
          w.update.previewMemberUpdate(w.db, actor, input),
          w.update.updateMembers(w.db, actor, { id: randomUUID(), ...input }),
        ]);

      for (const result of await both(other)) {
        expect(result).toEqual({ ok: false, error: "forbidden" });
      }
      for (const result of await both(null)) {
        expect(result).toEqual({ ok: false, error: "not-signed-in" });
      }
      await w.switchOff("invitations");
      for (const result of await both(w.lister)) {
        expect(result).toEqual({ ok: false, error: "not-found" });
      }
      expect(await w.snapshot()).toEqual(before);
    },
    BIG,
  );
});

/** Connects a made-up sending account, and lists who Gmail is asked to email. */
async function mailbox(w: Awaited<ReturnType<typeof world>>) {
  process.env.GOOGLE_INTERNAL_CLIENT_ID = "internal-client-id";
  process.env.GOOGLE_INTERNAL_CLIENT_SECRET = "internal-client-secret";
  const outbox = await load("@root/server/jobs/outbox.ts");
  const { handlers } = await load("@root/server/jobs/handlers.ts");
  const admin = await w.member({ first: "Ad", last: "Min" });
  await w.db.insert(w.s.admins).values({ memberId: admin.id });
  // Saved straight to the table: changing it through the action also queues
  // other work that these tests have no queue service to deliver.
  await w.db
    .insert(w.s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  Object.assign(
    process.env,
    accountSetting(
      "sending",
      "notifications@chapter.example",
      "1//0g-refresh-token",
    ),
  );
  const send = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
  const google = createFakeGoogle();
  google.respond(send, { status: 200, json: { id: "m-1", threadId: "t-1" } });
  vi.stubGlobal("fetch", google.fetch);
  const sentTo = () =>
    google.calls
      .filter((c: any) => c.url === send)
      .map((c: any) => {
        const raw = Buffer.from(JSON.parse(c.body).raw, "base64url");
        const to = /^To: (.*)$/m.exec(raw.toString("utf8"))?.[1] ?? "";
        return /[^\s<>"]+@[^\s<>"]+/.exec(to)?.[0];
      })
      .sort();
  return { sentTo, deliver: () => outbox.processOutbox(w.db, handlers) };
}

describe("Holding the update's invitations until launch", () => {
  it(
    "Confirm a production update in December holds every invitation it makes or renews until January 1, the notice to an old address too, and then emails each address once",
    async () => {
      const w = await world();
      const mail = await mailbox(w);
      const december = new Date("2026-12-22T20:00:00Z");
      const launch = new Date("2027-01-01T08:00:00Z");
      const clock = await load("@root/server/clock.ts");
      const nia = await w.member({ first: "Nia", last: "Park", email: null });
      const ivy = await w.member({
        first: "Ivy",
        last: "Stone",
        invited: true,
      });
      const noa = await w.member({ first: "Noa", last: "Reed" });
      // Ivy's first invitation went out before this update.
      await w.db
        .update(w.s.invitations)
        .set({ sentAt: december, expiresAt: launch })
        .where(eq(w.s.invitations.memberId, ivy.id));
      // December falls between terms, when a term's roles give no permissions.
      await w.db.insert(w.s.admins).values({ memberId: w.lister.memberId });
      // Production: only the switch table decides, and the update's are on.
      process.env.VERCEL_ENV = "production";
      clock.pinClock(december);

      const headings = ["App ID", "Email", "Phone"];
      // Nobody to invite, but the officer is still told the day.
      const phoneOnly = w.file(headings, {
        "App ID": await w.hqId(noa),
        Email: noa.email!,
        Phone: "+1 (619) 555-0155",
      });
      expect(await w.apply(w.lister, phoneOnly)).toMatchObject({
        updated: 1,
        invitations: 0,
        invitationsOn: "2027-01-01",
      });

      const input = w.file(
        headings,
        { "App ID": await w.hqId(nia), Email: "nia@example.test" },
        { "App ID": await w.hqId(ivy), Email: "ivy.new@example.test" },
      );
      expect(await w.apply(w.lister, input)).toEqual({
        updated: 2,
        invitations: 2,
        links: 0,
        invitationsOn: "2027-01-01",
      });
      for (const m of [nia, ivy]) {
        expect(await w.invitationsOf(m)).toMatchObject([
          { sent_at: launch, expires_at: new Date("2027-01-08T08:00:00Z") },
        ]);
      }

      clock.pinClock(new Date(launch.getTime() - 1000));
      expect(await mail.deliver()).toMatchObject({ failed: 0 });
      // Not even Ivy's old address hears that her invitation is moving.
      expect(mail.sentTo()).toEqual([]);
      for (const m of [nia, ivy]) {
        expect(await w.inviteMailFor(m)).toMatchObject([
          { done_at: null, attempts: 0 },
        ]);
      }

      clock.pinClock(launch);
      expect(await mail.deliver()).toMatchObject({ failed: 0 });
      await mail.deliver();
      expect(mail.sentTo()).toEqual([
        "ivy.new@example.test",
        "ivy.stone@example.test",
        "nia@example.test",
      ]);
    },
    BIG,
  );
});

describe("Saying when the invitations will go out, before updating", () => {
  it(
    "Confirm a production preview of an update in December names the moment and time zone its invitations will go out, even when it makes none, and the update saves that moment",
    async () => {
      const w = await world();
      const nia = await w.member({ first: "Nia", last: "Park", email: null });
      const noa = await w.member({ first: "Noa", last: "Reed" });
      const headings = ["App ID", "Email", "Phone"];
      const phoneOnly = w.file(headings, {
        "App ID": await w.hqId(noa),
        Email: noa.email!,
        Phone: "+1 (619) 555-0155",
      });
      const input = w.file(headings, {
        "App ID": await w.hqId(nia),
        Email: "nia@example.test",
      });
      const clock = await load("@root/server/clock.ts");
      clock.pinClock(new Date("2026-12-22T20:00:00Z"));
      // December falls between terms, when a term's roles give no permissions.
      await w.db.insert(w.s.admins).values({ memberId: w.lister.memberId });
      // Outside production nothing is held.
      expect(await w.preview(w.lister, input)).toMatchObject({
        invitationsFrom: null,
      });

      await w.db
        .insert(w.s.chapterSettings)
        .values({ name: "timeZone", value: "America/Los_Angeles" });
      process.env.VERCEL_ENV = "production";
      const from = {
        at: "2027-01-01T08:00:00.000Z",
        timeZone: "America/Los_Angeles",
      };
      const before = await w.snapshot();
      expect((await w.preview(w.lister, phoneOnly)).invitationsFrom).toEqual(
        from,
      );
      const shown = await w.preview(w.lister, input);
      expect(shown.invitationsFrom).toEqual(from);
      expect(await w.snapshot()).toEqual(before);

      await w.apply(w.lister, input);
      expect((await w.invitationsOf(nia))[0].sent_at.toISOString()).toBe(
        shown.invitationsFrom.at,
      );

      clock.pinClock(new Date(from.at));
      expect(await w.preview(w.lister, phoneOnly)).toMatchObject({
        invitationsFrom: null,
      });
    },
    BIG,
  );
});

describe("The sign-ins of people who can change permissions", () => {
  async function letChangePermissions(
    w: Awaited<ReturnType<typeof world>>,
    m: Person,
  ) {
    const role = (
      (await w.db
        .insert(w.s.roles)
        .values({ name: `Changes permissions ${m.id}` })
        .returning()) as { id: string }[]
    )[0]!;
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "change-permissions" });
    const [term] = (await w.db.select().from(w.s.terms)) as { id: string }[];
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: term!.id, memberId: m.id });
  }
  const skippedFor = (reason: string) => [
    expect.objectContaining({ row: 1, label: "Can't change", reason }),
  ];

  it(
    "Confirm the list can't change the email of someone with no account who can change permissions, unless the officer can change them too",
    async () => {
      const w = await world();
      const nia = await w.member({ first: "Nia", last: "Park", invited: true });
      await letChangePermissions(w, nia);
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(nia),
        Name: nia.name,
        Email: "nia.new@example.test",
      });

      const seen = await w.preview(w.lister, input);
      expect(seen.skipped).toEqual(
        skippedFor(
          expect.stringMatching(
            /^Only someone who can change permissions can change Nia's email, because Nia will be able to change them\.\s+Ask an admin to do it\.$/,
          ),
        ),
      );
      expect(seen.members).toEqual([]);
      expect(await w.apply(w.lister, input)).toMatchObject({ updated: 0 });
      expect((await w.record(nia)).email).toBe(nia.email);

      const allowed = await w.officer(...MANAGE, "change-permissions");
      expect(await w.apply(allowed, input)).toMatchObject({ updated: 1 });
      expect((await w.record(nia)).email).toBe("nia.new@example.test");
    },
    BIG,
  );

  it(
    "Confirm the list skips a new sign-in email for someone who can change permissions, saying only they can change it",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE, RESET);
      const jo = await w.member({
        first: "Jordan",
        last: "Lee",
        signedIn: true,
      });
      await letChangePermissions(w, jo);
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(jo),
        Name: jo.name,
        Email: "jordan.new@example.test",
      });

      expect((await w.preview(officer, input)).skipped).toEqual(
        skippedFor(
          "Jordan can change permissions, so only Jordan can change this email, in Settings.",
        ),
      );
      expect(await w.apply(officer, input)).toMatchObject({ links: 0 });
      expect((await w.record(jo)).email).toBe(jo.email);
    },
    BIG,
  );

  it(
    "Confirm an import that moves a sent invitation tells the old address",
    async () => {
      const w = await world();
      const nia = await w.member({ first: "Nia", last: "Park", invited: true });
      const input = w.file(HEADINGS, {
        "App ID": await w.hqId(nia),
        Name: nia.name,
        Email: "nia.new@example.test",
      });
      expect(await w.apply(w.lister, input)).toMatchObject({ updated: 1 });

      const moved = (await w.rowsOf("outbox")).filter(
        (o) => o.kind === "invitation-moved",
      );
      expect(moved).toHaveLength(1);
      expect(moved[0].payload).toMatchObject({
        memberId: nia.id,
        sendId: expect.any(String),
        byMemberId: w.lister.memberId,
        oldEmail: nia.email,
        newEmail: "nia.new@example.test",
      });
    },
    BIG,
  );
});

describe("A file that names a deleted account", () => {
  it(
    "Confirm a deleted member's row is skipped and nothing about them is written, while a current member's row updates them",
    async () => {
      const w = await world();
      const goes = await w.member({ first: "Ben", last: "Carter" });
      const stays = await w.member({ first: "Ana", last: "Lopez" });
      const officer = await w.officer(...MANAGE, DOWNLOAD, STATUS);
      const [goesId, staysId] = [await w.hqId(goes), await w.hqId(stays)];

      const eraser = await w.officer("delete-an-account", "change-permissions");
      await w.db
        .insert(w.s.featureSwitches)
        .values({ name: "remove-members", state: "everyone" });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      const members = await load("@root/server/actions/members.ts");
      const gone = await members.deleteAccount(w.db, eraser, {
        memberId: goes.id,
      });
      expect(gone.ok, JSON.stringify(gone)).toBe(true);

      const cells = (id: string, name: string, email: string) => ({
        "App ID": id,
        Name: name,
        Email: email,
        Phone: "+1 (619) 555-0199",
        Major: "History",
        Status: "Test Associate",
      });
      const input = w.file(
        ["App ID", "Name", "Email", "Phone", "Major", "Status"],
        // Not the name they had: the list of skipped rows repeats the file's.
        cells(goesId, "Former member", "ben.new@example.test"),
        cells(staysId, stays.name, "ana.new@example.test"),
      );

      const seen = await w.preview(officer, input);
      expect(seen.members.map((m: any) => m.memberId)).toEqual([stays.id]);
      expect(seen.skipped).toEqual([
        {
          row: 1,
          name: "Former member",
          label: "Account deleted",
          reason:
            "This account was deleted, so nothing about it can be changed.",
        },
      ]);
      expect(JSON.stringify(seen.skipped)).not.toContain(goes.name);

      expect((await w.apply(officer, input)).updated).toBe(1);

      expect(await w.record(goes)).toMatchObject({ email: null, phone: null });
      expect(await w.answer(goes, w.fields.major.id)).toBeUndefined();
      expect(await w.invitationsOf(goes)).toEqual([]);
      expect(await w.statusOf(goes)).toBe(w.types.active.id);

      expect(await w.record(stays)).toMatchObject({
        email: "ana.new@example.test",
        phone: "+1 (619) 555-0199",
      });
      expect(await w.answer(stays, w.fields.major.id)).toBe("History");
      expect(await w.statusOf(stays)).toBe(w.types.associate.id);
    },
    BIG,
  );
});

describe("The day's limit on sign-in emails, and what it leaves alone", () => {
  const REACHED =
    "You've reached today's limit for changing sign-in emails. Try again tomorrow, or ask another officer.";

  const many = async (
    w: Awaited<ReturnType<typeof world>>,
    count: number,
    input: (i: number) => MemberInput,
  ) => {
    const people: Person[] = [];
    for (let i = 0; i < count; i++) people.push(await w.member(input(i)));
    return people;
  };

  it(
    "Confirm an officer corrects 150 addresses of members whose invitations are held, one by one and again from one file, and nothing is refused",
    async () => {
      const w = await world();
      const members = await load("@root/server/actions/members.ts");
      const clock = await load("@root/server/clock.ts");
      const nobodyYet = await many(w, 150, (i) => ({
        first: "Nia",
        last: `Held${i}`,
        email: null,
      }));
      // December falls between terms, when a term's roles give no permissions.
      await w.db.insert(w.s.admins).values({ memberId: w.lister.memberId });
      process.env.VERCEL_ENV = "production";
      clock.pinClock(new Date("2026-12-22T20:00:00Z"));

      const fileOf = (domain: string) =>
        w.file(
          ["App ID", "Email"],
          ...nobodyYet.map((m, i) => ({
            "App ID": m.id,
            Email: `nia.held${i}@${domain}`,
          })),
        );
      expect(await w.hqId(nobodyYet[0]!)).toBe(nobodyYet[0]!.id);
      expect(await w.apply(w.lister, fileOf("example.com"))).toMatchObject({
        invitations: 150,
        invitationsOn: "2027-01-01",
      });

      for (const [i, m] of nobodyYet.entries()) {
        const r = await members.changeMemberEmail(w.db, w.lister, {
          memberId: m.id,
          email: `nia.held${i}@example.org`,
        });
        expect(r.ok, `${i}: ${JSON.stringify(r)}`).toBe(true);
      }
      expect(await w.apply(w.lister, fileOf("example.net"))).toMatchObject({
        updated: 150,
      });

      for (const [i, m] of nobodyYet.entries())
        expect((await w.record(m)).email).toBe(`nia.held${i}@example.net`);
    },
    BIG,
  );

  it(
    "Confirm a file that changes 70 sign-in emails goes through, and one that changes more than are left changes nothing, phones and statuses included",
    async () => {
      const w = await world();
      const officer = await w.officer(...MANAGE, RESET, STATUS);
      const people = await many(w, 101, (i) => ({
        last: `Signer${i}`,
        signedIn: true,
      }));
      const [first, rest] = [people.slice(0, 70), people.slice(70)];
      const file = (of: Person[]) =>
        w.file(
          ["App ID", "Email", "Phone", "Status"],
          ...of.map((m) => ({
            "App ID": m.id,
            Email: `new.${m.email}`,
            Phone: "+1 (619) 555-0142",
            Status: "Test Associate",
          })),
        );

      expect(await w.apply(officer, file(first))).toMatchObject({
        updated: 70,
        links: 70,
      });

      // 30 are left, and this asks for 31.
      const before = await w.snapshot();
      const refused = await w.update.updateMembers(w.db, officer, {
        id: randomUUID(),
        ...file(rest),
      });
      expect(refused).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: { today: [REACHED] },
      });
      expect(await w.snapshot()).toEqual(before);

      expect(await w.apply(officer, file(rest.slice(0, 30)))).toMatchObject({
        updated: 30,
        links: 30,
      });
    },
    BIG,
  );
});

describe("the heading of the column that finds each member", () => {
  it(
    "Confirm a downloaded member list is headed App ID, and updating members from that file saves the change",
    async () => {
      const w = await world();
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const file = await w.getDownload(w.lister, { memberIds: [ana.id] });
      expect(file.headers[0]).toBe("App ID");
      expect(file.headers).not.toContain("HQ ID");

      const changed = w.file(["App ID", "Phone"], {
        "App ID": file.records[0]!["App ID"]!,
        Phone: "+1 (619) 555-0161",
      });
      const seen = await w.preview(w.lister, changed);
      expect(seen.skipped).toEqual([]);
      expect(seen.members.map((m: any) => m.memberId)).toEqual([ana.id]);
      await w.apply(w.lister, changed);
      expect((await w.record(ana)).phone).toBe("+1 (619) 555-0161");
    },
    BIG,
  );

  it(
    "Confirm a member list saved earlier and headed HQ ID still updates its members",
    async () => {
      const w = await world();
      const ana = await w.member({ first: "Ana", last: "Lopez" });
      const older = w.file(["HQ ID", "Phone"], {
        "HQ ID": ana.id,
        Phone: "+1 (619) 555-0162",
      });
      const seen = await w.preview(w.lister, older);
      expect(seen.skipped).toEqual([]);
      expect(seen.members.map((m: any) => m.memberId)).toEqual([ana.id]);
      await w.apply(w.lister, older);
      expect((await w.record(ana)).phone).toBe("+1 (619) 555-0162");
    },
    BIG,
  );
});
