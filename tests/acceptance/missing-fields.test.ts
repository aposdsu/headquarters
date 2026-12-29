// Acceptance tests for who is missing a profile field and whose email bounces,
// server side. Vitest + PGlite. The screens are in missing-fields.spec.ts and
// missing-fields.alone.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/missing-fields.ts
//     loadProfilesToFix(db, access) -> { missing, bounces, leftOut }
//       missing: by name, { memberId, name, initials, accountType: string | null,
//         lastSignedIn: string | null, fields: { id, name }[] }, the fields in the
//         order profiles show them; names of fields only, never an answer.
//       bounces: by name, { memberId, name, initials, accountType,
//         email: string | null (null when the viewer may not see it),
//         bouncedOn: "Mar 13", in the chapter's time zone }
//       leftOut: the plural name of the status that's left out, or null.
//   server/actions/reports.ts, both behind the "reports" switch, both needing
//   "view-reports" and "edit-member-details":
//     viewProfilesToFix(db, actor)      a read; its data is loadProfilesToFix's
//     downloadProfilesToFix(db, actor)  also needs "download-csvs". Data:
//       { fileName, csv }, columns "Member", "Email", "Missing fields",
//       "Email bounces", one row for each member in either list. One audit entry.
//
// A field counts when the chapter asks every member for it: contact phone and
// contact email always, and each field marked for onboarding that onboarding
// makes a new member fill in (not pronouns, not one a member can't edit, not a
// choice with nothing to choose).
//
// "Now" is 2027-03-16 05:00 UTC, which is still March 15 in the chapter's time
// zone (America/Los_Angeles).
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: { close: () => Promise<void> }[] = [];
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

const PHONE = "+1 (555) 010-0000";
const FILE = "profiles-to-fix-2027-03-15.csv";
// The evening of March 13 in the chapter's time zone, already the 14th in UTC.
const BOUNCED = new Date("2027-03-14T03:00:00Z");

async function world(switchState: "everyone" | "off" = "everyone") {
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-03-16T05:00:00Z"),
  );
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq } = await load("drizzle-orm");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await db.insert(s.featureSwitches).values([
    { name: "reports", state: switchState },
    { name: "roster", state: "everyone" },
  ]);
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const earlier = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  /** A member with a phone and an email, so nothing is missing unless said. */
  const member = (
    firstName: string,
    lastName: string,
    extra: Record<string, unknown> = {},
  ) =>
    insert(s.members, {
      firstName,
      lastName,
      email: `${firstName}.${lastName}@example.test`.toLowerCase(),
      phone: PHONE,
      ...extra,
    });
  const grant = async (memberId: string, ...permissions: string[]) => {
    const role = await insert(s.roles, { name: `Role ${randomUUID()}` });
    for (const permission of permissions) {
      await db
        .insert(s.rolePermissions)
        .values({ roleId: role.id, permission });
    }
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId });
  };

  const viewer = await member("Zed", "Viewer");
  await grant(viewer.id, "view-reports", "edit-member-details");

  /** A status, with its place in the graduation order when it's in it. */
  const status = async (
    name: string,
    pluralName: string,
    graduationPlace: number | null = null,
  ) => insert(s.accountTypes, { name, pluralName, graduationPlace });
  const setStatus = (memberId: string, typeId: string, termId = term.id) =>
    db
      .insert(s.memberAccountTypes)
      .values({ memberId, termId, accountTypeId: typeId });

  let order = 100;
  /** One of the chapter's own fields, after every other, asked for unless said. */
  const field = async (name: string, extra: Record<string, unknown> = {}) =>
    (
      await insert(s.profileFields, {
        name,
        kind: "short-text",
        visibility: "everyone",
        whoDecides: "chapter",
        whoEdits: "member-and-officers",
        askDuringOnboarding: true,
        sortOrder: order++,
        ...extra,
      })
    ).id;
  const builtIn = async (key: string) =>
    (
      await db
        .select({ id: s.profileFields.id })
        .from(s.profileFields)
        .where(eq(s.profileFields.key, key))
    )[0].id as string;
  const setField = (id: string, values: Record<string, unknown>) =>
    db.update(s.profileFields).set(values).where(eq(s.profileFields.id, id));
  const answer = (memberId: string, fieldId: string, value: string | null) =>
    db.insert(s.profileAnswers).values({ memberId, fieldId, value });

  const access = async (memberId: string) =>
    (await load("@root/server/permissions/check.ts")).loadAccess(db, memberId);
  const report = async (memberId: string = viewer.id) =>
    (await load("@root/server/missing-fields.ts")).loadProfilesToFix(
      db,
      await access(memberId),
    );
  const actions = () => load("@root/server/actions/reports.ts");
  const view = async (memberId: string | null) =>
    (await actions()).viewProfilesToFix(db, memberId ? { memberId } : null, {});
  const download = async (memberId: string | null) =>
    (await actions()).downloadProfilesToFix(
      db,
      memberId ? { memberId } : null,
      {},
    );
  const audit = async () =>
    (await db.select().from(s.auditLog)) as {
      actorMemberId: string | null;
      summary: string;
      recordName: string;
    }[];

  return {
    db,
    s,
    insert,
    term,
    earlier,
    member,
    viewer,
    grant,
    status,
    setStatus,
    field,
    builtIn,
    setField,
    answer,
    report,
    view,
    download,
    audit,
  };
}

type World = Awaited<ReturnType<typeof world>>;
type Row = {
  memberId: string;
  name: string;
  fields: { id: string; name: string }[];
};

const ids = (rows: { memberId: string }[]) => rows.map((r) => r.memberId);
const missingOf = (report: { missing: Row[] }, memberId: string) =>
  report.missing.find((r) => r.memberId === memberId)?.fields.map((f) => f.id);

/** Members missing a phone, members whose email bounces and one with neither. */
async function scene(w: World) {
  const major = await w.field("Major");
  const active = await w.status("Active", "Actives");
  const account = await w.insert(w.s.accounts, {
    id: `user-${randomUUID()}`,
    name: "Ava Lin",
    email: "ava.lin@example.test",
    lastSignedInAt: new Date("2027-03-13T03:00:00Z"),
  });
  const ava = await w.member("Ava", "Lin", {
    phone: null,
    accountId: account.id,
  });
  await w.setStatus(ava.id, active.id);
  const ben = await w.member("Zachary", "Carter", {
    preferredFirstName: "Ben",
    emailBouncedAt: BOUNCED,
  });
  await w.answer(ben.id, major, "Secret-History");
  const cal = await w.member("Cal", "Adams", {
    emailBouncedAt: BOUNCED,
    phone: null,
  });
  await w.setStatus(cal.id, active.id);
  await w.answer(cal.id, major, "Secret-Biology");
  const done = await w.member("Dee", "Done");
  await w.answer(done.id, major, "Secret-Physics");
  await w.answer(w.viewer.id, major, "Secret-Art");
  return { major, ava, ben, cal, done };
}

describe("Who is missing a field", () => {
  it("Confirm each member missing a field the chapter asks for is listed by name, with their status, last sign-in and the fields missing", async () => {
    const w = await world();
    const { major, ava, cal } = await scene(w);
    const phone = await w.builtIn("phone");

    const r = await w.report();

    expect(ids(r.missing)).toEqual([ava.id, cal.id]);
    expect(r.missing[0]).toMatchObject({
      memberId: ava.id,
      name: "Ava Lin",
      initials: "AL",
      accountType: "Active",
      lastSignedIn: "Mar 12",
    });
    expect(missingOf(r, ava.id)).toEqual([phone, major]);
    expect(r.missing[0].fields[0].name).toMatch(/phone/i);
    expect(r.missing[0].fields[1].name).toBe("Major");
    expect(r.missing[1]).toMatchObject({
      name: "Cal Adams",
      lastSignedIn: null,
    });
    expect(missingOf(r, cal.id)).toEqual([phone]);
  });

  it("Confirm the lists hold field names only, never anyone's answer or phone number", async () => {
    const w = await world();
    await scene(w);

    const sent = JSON.stringify(await w.report());

    expect(sent).not.toContain("Secret-");
    expect(sent).not.toContain(PHONE);
  });

  it("Confirm contact phone and contact email always count, and a blank one is missing", async () => {
    const w = await world();
    const phone = await w.builtIn("phone");
    const email = await w.builtIn("email");
    // Even if their rows somehow lost the onboarding mark.
    await w.setField(phone, { askDuringOnboarding: false });
    await w.setField(email, { askDuringOnboarding: false });
    const none = await w.member("Ava", "None", { email: null, phone: null });
    const blank = await w.member("Ben", "Blank", { email: "", phone: "   " });

    const r = await w.report();

    expect(missingOf(r, none.id)).toEqual([phone, email]);
    expect(missingOf(r, blank.id)).toEqual([phone, email]);
    expect(ids(r.missing)).toEqual([none.id, blank.id]);
  });

  it("Confirm a field with no answer, an empty one or only spaces is missing", async () => {
    const w = await world();
    const major = await w.field("Major");
    await w.answer(w.viewer.id, major, "History");
    const none = await w.member("Ava", "None");
    const nothing = await w.member("Ben", "Null");
    await w.answer(nothing.id, major, null);
    const empty = await w.member("Cal", "Empty");
    await w.answer(empty.id, major, "");
    const spaces = await w.member("Dee", "Spaces");
    await w.answer(spaces.id, major, "   ");

    const r = await w.report();

    expect(ids(r.missing)).toEqual([none.id, nothing.id, empty.id, spaces.id]);
  });

  it("Confirm only fields a new member has to fill in count: not pronouns, ones only officers or an import can fill, or a choice with no choices", async () => {
    const w = await world();
    const birthday = await w.builtIn("birthday");
    const gradClass = await w.builtIn("graduation-class");
    await w.setField(birthday, { askDuringOnboarding: true });
    // A choice of the chapter's terms, so it has choices.
    await w.setField(gradClass, { askDuringOnboarding: true });
    await w.setField(await w.builtIn("pronouns"), {
      askDuringOnboarding: true,
    });
    const shirt = await w.field("T-shirt size", {
      kind: "choice",
      options: ["S", "M"],
    });
    await w.field("Nothing to choose", { kind: "choice", options: [] });
    await w.field("Officers fill this", { whoEdits: "only-officers" });
    await w.field("An import fills this", { whoEdits: "nobody" });
    await w.field("Optional", { askDuringOnboarding: false });
    const ava = await w.member("Ava", "Lin");

    const r = await w.report();

    expect(missingOf(r, ava.id)).toEqual([birthday, gradClass, shirt]);
  });

  it("Confirm a birthday that's filled in isn't missing while the chapter asks for it", async () => {
    const w = await world();
    await w.setField(await w.builtIn("birthday"), {
      askDuringOnboarding: true,
    });
    await w.member("Ava", "Lin", { birthdayMonth: 3, birthdayDay: 18 });
    const ben = await w.member("Ben", "Carter");

    const r = await w.report();

    expect(ids(r.missing)).toEqual([ben.id, w.viewer.id]);
  });

  it("Confirm a field counts from when the chapter asks for it and stops when it no longer does", async () => {
    const w = await world();
    const major = await w.field("Major", { askDuringOnboarding: false });
    const ava = await w.member("Ava", "Lin");
    expect(ids((await w.report()).missing)).toEqual([]);

    await w.setField(major, { askDuringOnboarding: true });
    expect(missingOf(await w.report(), ava.id)).toEqual([major]);

    await w.setField(major, { askDuringOnboarding: false });
    expect(ids((await w.report()).missing)).toEqual([]);
  });
});

describe("Emails that bounce", () => {
  it("Confirm each member whose email bounces is listed by name with the address and the date in the chapter's time zone", async () => {
    const w = await world();
    const { ben, cal } = await scene(w);

    const r = await w.report();

    expect(ids(r.bounces)).toEqual([ben.id, cal.id]);
    expect(r.bounces[0]).toMatchObject({
      name: "Ben Carter",
      initials: "BC",
      accountType: null,
      email: "zachary.carter@example.test",
      bouncedOn: "Mar 13",
    });
    expect(r.bounces[1]).toMatchObject({ accountType: "Active" });
  });

  it("Confirm the address is left out for someone who may not see that member's email, and there for someone who manages the roster", async () => {
    const w = await world();
    await w.setField(await w.builtIn("email"), { visibility: "private" });
    const ava = await w.member("Ava", "Lin", { emailBouncedAt: BOUNCED });
    await w.grant(w.viewer.id, "download-csvs");

    const hidden = await w.report();
    expect(ids(hidden.bounces)).toEqual([ava.id]);
    expect(hidden.bounces[0].email).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain("ava.lin@");
    const file = await w.download(w.viewer.id);
    expect(file.ok, JSON.stringify(file)).toBe(true);
    expect(file.data.csv).toContain("Ava Lin");
    expect(file.data.csv).not.toContain("ava.lin@");

    await w.grant(w.viewer.id, "manage-the-roster");
    expect((await w.report()).bounces[0].email).toBe("ava.lin@example.test");
  });
});

describe("Who is left out", () => {
  it("Confirm members removed from the chapter are in neither list", async () => {
    const w = await world();
    await w.member("Ava", "Gone", {
      phone: null,
      emailBouncedAt: BOUNCED,
      removedAt: new Date("2027-02-01"),
    });

    const r = await w.report();

    expect(r.missing).toEqual([]);
    expect(r.bounces).toEqual([]);
  });

  it("Confirm members whose status this term is last in the graduation order aren't listed as missing, but their bounces are", async () => {
    const w = await world();
    const pnm = await w.status("PNM", "PNMs", 0);
    const active = await w.status("Active", "Actives", 1);
    const last = await w.status("Brother emeritus", "Emeriti", 2);
    // The name decides nothing: this one isn't in the order.
    const alumni = await w.status("Alumni", "Alumni");
    const gone = { phone: null, emailBouncedAt: BOUNCED };
    const inPnm = await w.member("Ava", "Pnm", gone);
    await w.setStatus(inPnm.id, pnm.id);
    const inLast = await w.member("Ben", "Last", gone);
    await w.setStatus(inLast.id, last.id);
    const named = await w.member("Cal", "Named", gone);
    await w.setStatus(named.id, alumni.id);
    const none = await w.member("Dee", "None", gone);
    // Only this term's status decides.
    const back = await w.member("Eve", "Back", gone);
    await w.setStatus(back.id, last.id, w.earlier.id);
    await w.setStatus(back.id, active.id);

    const r = await w.report();

    expect(r.leftOut).toBe("Emeriti");
    expect(ids(r.missing)).toEqual([inPnm.id, named.id, none.id, back.id]);
    expect(ids(r.bounces)).toEqual([
      inPnm.id,
      inLast.id,
      named.id,
      none.id,
      back.id,
    ]);
  });

  it("Confirm nobody is left out with no graduation order", async () => {
    const w = await world();
    const alumni = await w.status("Alumni", "Alumni");
    const ava = await w.member("Ava", "Lin", { phone: null });
    await w.setStatus(ava.id, alumni.id);

    const r = await w.report();

    expect(r.leftOut).toBeNull();
    expect(ids(r.missing)).toEqual([ava.id]);
  });

  it("Confirm nobody is left out with only one status in the graduation order", async () => {
    const w = await world();
    const alumni = await w.status("Alumni", "Alumni", 0);
    const ava = await w.member("Ava", "Lin", { phone: null });
    await w.setStatus(ava.id, alumni.id);

    const r = await w.report();

    expect(r.leftOut).toBeNull();
    expect(ids(r.missing)).toEqual([ava.id]);
  });
});

describe("What Membership's table is given", () => {
  async function table(w: World, memberId: string) {
    const access = await (
      await load("@root/server/permissions/check.ts")
    ).loadAccess(w.db, memberId);
    const viewer = await (
      await load("@root/server/profile-fields.ts")
    ).profileViewer(w.db, access);
    const loaded = await (
      await load("@root/server/members/table.ts")
    ).loadOfficerTable(w.db, access, viewer);
    return (id: string) =>
      loaded.members.find((m: Any) => m.id === id).missing as
        string[] | undefined;
  }

  it("Confirm someone who may open Profiles gets each member's missing fields, those of the left-out status too", async () => {
    const w = await world();
    const phone = await w.builtIn("phone");
    const active = await w.status("Active", "Actives", 0);
    const last = await w.status("Alumni", "Alumni", 1);
    const now = await w.member("Ava", "Now", { phone: null });
    await w.setStatus(now.id, active.id);
    const past = await w.member("Ben", "Past", { phone: null });
    await w.setStatus(past.id, last.id);

    const missing = await table(w, w.viewer.id);

    expect(missing(now.id)).toEqual([phone]);
    expect(missing(past.id)).toEqual([phone]);
    expect(missing(w.viewer.id)).toEqual([]);
    expect(ids((await w.report()).missing)).toEqual([now.id]);
  });

  it("Confirm someone who may not open Profiles isn't told what anyone is missing", async () => {
    const w = await world();
    const manager = await w.member("Pat", "Manager");
    await w.grant(manager.id, "manage-the-roster");
    const ava = await w.member("Ava", "Lin", { phone: null });

    expect((await table(w, manager.id))(ava.id)).toBeUndefined();
  });
});

describe("The file", () => {
  async function file(w: World) {
    const r = await w.download(w.viewer.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const csv = r.data.csv as string;
    const [header, ...lines] = Papa.parse<string[]>(
      csv.replace(/^\uFEFF/, ""),
      {
        delimiter: ",",
        skipEmptyLines: true,
      },
    ).data;
    const rows = lines.map((cells) =>
      Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
    );
    return { fileName: r.data.fileName as string, csv, header, rows };
  }

  it("Confirm the download is named for the chapter's date and has one row for each member in either list", async () => {
    const w = await world();
    await scene(w);
    await w.grant(w.viewer.id, "download-csvs");

    const f = await file(w);

    expect(f.fileName).toBe(FILE);
    expect(f.header).toEqual([
      "Member",
      "Email",
      "Missing fields",
      "Email bounces",
    ]);
    expect(f.rows.map((r) => r.Member).sort()).toEqual([
      "Ava Lin",
      "Ben Carter",
      "Cal Adams",
    ]);
    const row = (name: string) => f.rows.find((r) => r.Member === name)!;
    expect(row("Ava Lin").Email).toBe("ava.lin@example.test");
    expect(row("Ava Lin")["Missing fields"]).toMatch(/phone, Major$/i);
    expect(["", "No"]).toContain(row("Ava Lin")["Email bounces"]);
    expect(row("Ben Carter")["Missing fields"]).toBe("");
    expect(["", "No"]).not.toContain(row("Ben Carter")["Email bounces"]);
    expect(row("Cal Adams")["Missing fields"]).toMatch(/phone$/i);
    expect(["", "No"]).not.toContain(row("Cal Adams")["Email bounces"]);
    expect(f.csv).not.toContain("Secret-");
    expect(f.csv).not.toContain(PHONE);
  });

  it("Confirm each download is in the audit log once, with none of the file's contents, and looking is not", async () => {
    const w = await world();
    await scene(w);
    await w.grant(w.viewer.id, "download-csvs");
    const before = (await w.audit()).length;

    expect((await w.view(w.viewer.id)).ok).toBe(true);
    expect(await w.audit()).toHaveLength(before);

    await file(w);
    const entries = await w.audit();
    expect(entries).toHaveLength(before + 1);
    const added = entries.filter((e) => e.actorMemberId === w.viewer.id);
    expect(added).toHaveLength(1);
    const words = `${added[0]!.summary} ${added[0]!.recordName}`;
    for (const detail of ["Ava", "Carter", "Adams", "@", "Major"]) {
      expect(words).not.toContain(detail);
    }
  });
});

describe("Who may see it", () => {
  const forbidden = { ok: false, error: "forbidden" };

  it("Confirm the lists are read by someone with View reports and Edit member details", async () => {
    const w = await world();
    await scene(w);

    const r = await w.view(w.viewer.id);

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toEqual(await w.report());
  });

  it("Confirm without View reports or Edit member details the lists and the file are refused, even with Download CSVs", async () => {
    const w = await world();
    const noEdit = await w.member("Pat", "Reader");
    await w.grant(noEdit.id, "view-reports", "download-csvs");
    const noView = await w.member("Pat", "Editor");
    await w.grant(noView.id, "edit-member-details", "download-csvs");
    const before = (await w.audit()).length;

    for (const m of [noEdit, noView]) {
      expect(await w.view(m.id)).toEqual(forbidden);
      expect(await w.download(m.id)).toEqual(forbidden);
    }
    const signedOut = { ok: false, error: "not-signed-in" };
    expect(await w.view(null)).toEqual(signedOut);
    expect(await w.download(null)).toEqual(signedOut);
    expect(await w.audit()).toHaveLength(before);
  });

  it("Confirm the file needs Download CSVs on top of seeing the lists", async () => {
    const w = await world();
    const before = (await w.audit()).length;

    expect((await w.view(w.viewer.id)).ok).toBe(true);
    expect(await w.download(w.viewer.id)).toEqual(forbidden);
    expect(await w.audit()).toHaveLength(before);
  });

  it("Confirm both answer not found while Reports is switched off, and the Profiles address is behind that switch", async () => {
    const w = await world("off");
    await w.grant(w.viewer.id, "download-csvs");

    const notFound = { ok: false, error: "not-found" };
    expect(await w.view(w.viewer.id)).toEqual(notFound);
    expect(await w.download(w.viewer.id)).toEqual(notFound);
    const { featureForPath } = await load("@root/server/features/list.ts");
    expect(featureForPath("/reports/profiles")).toBe("reports");
  });
});
