/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for importing a spreadsheet of people into the invitation
// list, server side: the preview's rules, the import, the invitation emails
// queued in batches, people without an email, and adding an email later.
// Vitest + PGlite, with the fake Google (fake-google.ts) as the only fake. The
// screens are in people-import.spec.ts and people-import.switches-off.spec.ts
// (Playwright). The browser reads the file; the server only ever sees names and
// emails, so it can't keep anything else from the file.
//
// The interface these tests build to:
//   server/actions/import-people.ts (all behind the `invitations` switch and the
//     permission "invite-and-import-members")
//     previewPeopleImport  a read, "invitations.preview-import"; input
//                          { rows: { name, email }[] } (1 to 1000 rows, the
//                          cells as read, possibly empty). Returns
//                          { rows: { result }[] (same order), ready, noEmail,
//                          wontImport } where result is "ready" | "no-email" |
//                          "bad-email" | "missing-name" | "duplicate". "ready" and
//                          "no-email" import; the other three don't. `ready`
//                          counts the rows that import (ready and no-email),
//                          `noEmail` the ones among them without an email.
//                          Saves nothing and writes no audit entry.
//                          Each row also has `warnings`, a list of sentences,
//                          empty unless the row would be imported and someone
//                          else has its name, ignoring letter case and extra
//                          spaces: a member who isn't removed, or another row
//                          that would be imported. A warning changes no result
//                          or count and blocks nothing in the preview.
//                          Each row also has `nameInHq`, true when the row would
//                          add someone and a member in HQ who isn't removed has
//                          its name (never for a name only another row has).
//                          And `toCheck`, true for exactly the rows with either
//                          same-name warning, never for another warning alone.
//                          A row with several problems shows the first of:
//                          missing name, bad email, duplicate. A name is missing
//                          when empty or when it has fewer than two words (the
//                          last word is the last name, the rest the first name;
//                          each at most 50 characters). An empty email is
//                          "no-email", not an error. A duplicate is a second or
//                          later row in the file with the same address (any letter
//                          case), or an address that already belongs to a member
//                          (any letter case); the first one in the file stays ready.
//     importPeople         an action, "invitations.import", audit summary
//                          "Imported people from a spreadsheet", recordType
//                          "import", recordId the input's id, recordName like
//                          "197 people"; no audit entry when nothing was imported.
//                          Input { id: uuid (made once per import), rows: { id:
//                          uuid, name, email }[] (1 to 1000), accountTypeId }.
//                          A row may carry what the preview showed for it:
//                          `nameInHq`, and `wouldImport`, true when it promised
//                          to add or update someone. The whole import is refused
//                          with "invalid-input" and fieldErrors.changed, and
//                          nothing is saved, queued or audited, when a row that
//                          would add someone now has the name of a member in HQ
//                          and wasn't sent with `nameInHq: true`, or a row sent
//                          with `wouldImport: true` would now neither add nor
//                          update anyone, or a row sent with `wouldImport:
//                          false` would now be added. The data also has `madeBefore`, how
//                          many of the sent rows an earlier try of the same rows
//                          already made: they never count as a change, and
//                          `imported` is only what this call added.
//                          Re-checks every row with the preview's rules, imports
//                          the rows that are ready or have no email, skips the
//                          rest, and returns { imported, withoutEmail, skipped }
//                          (imported includes withoutEmail). Each imported
//                          person's member record has the row's id as its id, the
//                          account type for the current term and exactly one
//                          invitation. A row whose id already belongs to a member
//                          is a retry and is left alone, not counted again.
//                          With an email: a one-time link, emailed through the
//                          outbox in batches of kind "invite-email-batch"
//                          (INVITE_BATCH_KIND in server/invitations.ts), at most
//                          25 invitations per row, payload { batchId,
//                          invitations: [{ invitationId, sendId, token }] }, key
//                          `invite-email-batch:<import id>:<n>`, in file order.
//                          Without an email: email null, an invitation row that
//                          has a link nobody has, nothing queued or emailed.
//   server/email/invite.ts: sendInvitationBatch(send?): Handler, registered in
//     server/jobs/handlers.ts for the batch kind. One step per invitation, named
//     `email:<invitationId>`; sends the same email as the single invitation
//     (current link only; skips an accepted invitation, one whose link was
//     replaced, and a member whose email is now null); once the row is done the
//     tokens are gone from the stored payload. A retry after a failure sends
//     only to the people not yet reached.
//   server/invitations.ts: InvitationState gains "no-email" (not accepted, and
//     the member has no email, whatever the link's age); listInvitations orders
//     bouncing, expired, no-email, waiting, accepted, each newest first.
//   Adding an email later: changeInvitationEmail on a no-email person saves it
//     and queues their invitation ("invite-email"). changeMemberEmail (permission
//     "edit-member-details") does the same for a member whose invitation isn't
//     accepted; for a member without an invitation, or who accepted, it sends
//     nothing. It only sends for an acting officer who has the `invitations`
//     switch on; with it off the email is still saved (and the bouncing mark
//     cleared) but nothing is queued.
//   feature "invitations" also covers "/members/import".
//
// Holding invitations until launch: only in production (VERCEL_ENV, read when
// the action runs), an import or a bulk update run before January 1, 2027
// 00:00 in the chapter's time zone saves each invitation as sent at that
// moment, expiring 7 days after it, and nothing is emailed until then.
// importPeople's data gains invitationsOn: "2027-01-01" on every such run,
// even one that makes no invitations (a retry after a timeout still says the
// day), and null otherwise. Inviting one person by hand still sends at once.
// previewPeopleImport's data gains invitationsFrom: { at, timeZone } on every
// such run, so a wrong time zone is noticed before anyone presses Import: `at`
// is that moment as an ISO string and `timeZone` the chapter's zone ("UTC"
// when none is saved). It's null otherwise.
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const PERMISSION = "invite-and-import-members";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const APP_URL = "https://hq.example.test";
const BATCH = "invite-email-batch";
const BIG = 180_000;
const ENV_KEYS = [
  "APP_SWITCHES",
  "VERCEL_ENV",
  "BETTER_AUTH_URL",
  "GOOGLE_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_INTERNAL_CLIENT_ID",
  "GOOGLE_INTERNAL_CLIENT_SECRET",
] as const;

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.APP_SWITCHES;
  delete process.env.VERCEL_ENV;
  process.env.BETTER_AUTH_URL = APP_URL;
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.GOOGLE_INTERNAL_CLIENT_ID = "internal-client-id";
  process.env.GOOGLE_INTERNAL_CLIENT_SECRET = "internal-client-secret";
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

// --- reading a sent message --------------------------------------------------

function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    return body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, h) =>
        String.fromCharCode(parseInt(h, 16)),
      );
  }
  return body;
}

function splitHead(raw: string) {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}

function headers(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}

function tokenAfter(text: string): string | null {
  const prefix = `${APP_URL}/invite/`;
  const at = text.indexOf(prefix);
  if (at < 0) return null;
  return /^[A-Za-z0-9_-]+/.exec(text.slice(at + prefix.length))?.[0] ?? null;
}

/** Top-level headers, plus the decoded text of every leaf part. */
function parse(raw: string) {
  const top = splitHead(raw);
  const h = headers(top.head);
  const texts: string[] = [];
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headers(p.head), p.body);
      }
    } else {
      texts.push(unquote(body, head["content-transfer-encoding"] ?? ""));
    }
  };
  walk(h, top.body);
  const text = texts.join("\n");
  return {
    h,
    text,
    to: /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/
      .exec(h.to ?? "")
      ?.slice(1, 3)
      .find(Boolean) as string | undefined,
    token: tokenAfter(text),
  };
}

const decodeRaw = (body: string | null) =>
  Buffer.from(
    (JSON.parse(body ?? "{}") as { raw: string }).raw,
    "base64url",
  ).toString("utf8");

// --- the world ---------------------------------------------------------------

type Row = {
  name: string;
  email: string;
  nameInHq?: boolean;
  wouldImport?: boolean;
};
type IdRow = Row & { id: string };

/** n people with two-word names and their own addresses. */
const people = (n: number, prefix = "p"): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    name: `First${i} Last${i}`,
    email: `${prefix}${i}@example.test`,
  }));

/** The rows as the browser sends them to the import: each with an id of its own. */
const withIds = (rows: Row[]): IdRow[] =>
  rows.map((r) => ({ id: randomUUID(), ...r }));

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const importing = await load("@root/server/actions/import-people.ts");
  const invites = await load("@root/server/actions/invitations.ts");
  const memberActions = await load("@root/server/actions/members.ts");
  const lib = await load("@root/server/invitations.ts");
  const real = await load("@root/server/jobs/handlers.ts");
  const { changeChapterSettings } = await load(
    "@root/server/actions/chapter-settings.ts",
  );
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const pnm = await insert(s.accountTypes, { name: "Potential New Member" });

  const member = (firstName: string, lastName: string, email: string) =>
    insert(s.members, { firstName, lastName, email });
  const grantedOnly = async (
    permission: string,
    firstName: string,
    lastName: string,
  ) => {
    const m = await member(
      firstName,
      lastName,
      `${firstName}.${lastName}@example.test`.toLowerCase(),
    );
    const role = await insert(s.roles, { name: `Role for ${permission}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: current.id,
      memberId: m.id,
    });
    return m;
  };
  const admin = await member("Ad", "Min", "admin@example.test");
  await insert(s.admins, { memberId: admin.id });
  const inviter = await grantedOnly(PERMISSION, "Priya", "Raman");
  const rosterOnly = await grantedOnly("manage-the-roster", "Rosa", "Roster");
  const editor = await grantedOnly("edit-member-details", "Edie", "Details");
  const plain = await member("Plain", "Member", "plain@example.test");
  const jordan = await member("Jordan", "Lee", "jordan.lee@example.test");

  const changed = await changeChapterSettings(
    db,
    { memberId: admin.id },
    {
      name: "APO",
      contactEmail: "contact@example.test",
      sendingEmail: SENDING,
      senderName: null,
    },
  );
  expect(changed.ok, JSON.stringify(changed)).toBe(true);
  await tokens.saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING,
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    process.env,
  );
  await db.delete(s.auditLog);

  const google = createFakeGoogle();
  const ok = { status: 200, json: { id: "msg-1", threadId: "t-1" } };
  google.respond(SEND, ok);
  // Who Gmail accepted a message for, in order (a refused call isn't in it).
  const delivered: string[] = [];
  vi.stubGlobal("fetch", async (url: any, init?: RequestInit) => {
    const res = await google.fetch(url, init);
    if (String(url) === SEND && res.status === 200) {
      delivered.push(parse(decodeRaw(init?.body as string)).to!);
    }
    return res;
  });
  const mails = () =>
    google.calls
      .filter((c: any) => c.url === SEND)
      .map((c: any) => parse(decodeRaw(c.body)));

  const as = (m: { id: string }) => ({ memberId: m.id });
  const preview = (rows: Row[], who: { id: string } | null = inviter) =>
    importing.previewPeopleImport(db, who && as(who), { rows });
  const importIt = (
    rows: IdRow[],
    extra: Record<string, unknown> = {},
    who: { id: string } | null = inviter,
  ) =>
    importing.importPeople(db, who && as(who), {
      id: randomUUID(),
      rows,
      accountTypeId: pnm.id,
      ...extra,
    });
  const deliver = () => outbox.processOutbox(db, real.handlers);
  const list = async (): Promise<any[]> => lib.listInvitations(db);
  const byName = async (name: string) =>
    (await list()).find((r: any) => r.name === name);
  const members = async () => (await db.select().from(s.members)) as any[];
  const memberById = async (id: string) =>
    (await members()).find((m) => m.id === id);
  const memberByEmail = async (email: string) =>
    (await members()).find(
      (m) => m.email?.toLowerCase() === email.toLowerCase(),
    );
  const outboxRows = async () => (await db.select().from(s.outbox)) as any[];
  const batchRows = async () =>
    (await outboxRows()).filter((r) => r.kind === BATCH);
  const singleRows = async () =>
    (await outboxRows()).filter((r) => r.kind === "invite-email");
  const invitationRows = async () =>
    (await db.select().from(s.invitations)) as any[];
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  const setSwitch = async (state: "off" | "everyone") => {
    await insert(s.featureSwitches, { name: "invitations", state });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };
  const markAccepted = (invitationId: string, at: Date) =>
    t.client.query("update invitations set accepted_at = $2 where id = $1", [
      invitationId,
      at.toISOString(),
    ]);
  const markBounced = (memberId: string, at: Date) =>
    t.client.query("update members set email_bounced_at = $2 where id = $1", [
      memberId,
      at.toISOString(),
    ]);
  const snapshot = async () => ({
    members: (await members()).length,
    invitations: (await invitationRows()).length,
    outbox: (await outboxRows()).length,
    audit: (await auditRows()).length,
    types: (await db.select().from(s.memberAccountTypes)).length,
  });

  return {
    ...t,
    s,
    clock,
    importing,
    invites,
    memberActions,
    lib,
    real,
    google,
    ok,
    delivered,
    current,
    pnm,
    admin,
    inviter,
    rosterOnly,
    editor,
    plain,
    jordan,
    as,
    preview,
    importIt,
    deliver,
    mails,
    list,
    byName,
    members,
    memberById,
    memberByEmail,
    outboxRows,
    batchRows,
    singleRows,
    invitationRows,
    auditRows,
    setSwitch,
    markAccepted,
    markBounced,
    snapshot,
  };
}

const results = (r: any) => r.data.rows.map((x: any) => x.result);

describe("Previewing a spreadsheet before anything is saved", () => {
  it("Confirm the preview gives each row its result in the file's order and counts the rows that import, the ones among them without an email, and the ones that won't", async () => {
    const w = await world();
    const rows: [string, string, string][] = [
      ["Ann Archer", "ann@example.test", "ready"],
      ["Bo Baker", "", "no-email"],
      ["Cy", "cy@example.test", "missing-name"],
      ["", "nobody@example.test", "missing-name"],
      ["Di Dunn", "not an email", "bad-email"],
      ["Ed Eaves", "ann@example.test", "duplicate"],
      ["Flo Fox", "jordan.lee@example.test", "duplicate"],
      ["Gus Gray", "gus@example.test", "ready"],
      ["Hal Hunt", "", "no-email"],
    ];

    const r = await w.preview(rows.map(([name, email]) => ({ name, email })));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(results(r)).toEqual(rows.map((x) => x[2]));
    expect(r.data).toMatchObject({ ready: 4, noEmail: 2, wontImport: 5 });
  });

  it("Confirm a name needs at least two words, the last word is the last name, and a first or last name over 50 characters is a missing name", async () => {
    const w = await world();
    const r = await w.preview([
      { name: "Mary Ann Smith", email: "m1@example.test" },
      { name: "  Mary   Smith  ", email: "m2@example.test" },
      { name: "Cher", email: "m3@example.test" },
      { name: "   ", email: "m4@example.test" },
      { name: `${"A".repeat(50)} ${"B".repeat(50)}`, email: "m5@example.test" },
      { name: `${"A".repeat(51)} Smith`, email: "m6@example.test" },
      { name: `Mary ${"B".repeat(51)}`, email: "m7@example.test" },
    ]);
    expect(results(r)).toEqual([
      "ready",
      "ready",
      "missing-name",
      "missing-name",
      "ready",
      "missing-name",
      "missing-name",
    ]);
  });

  it("Confirm a malformed address is a bad email and an empty one is not an error", async () => {
    const w = await world();
    const r = await w.preview([
      { name: "Ann Archer", email: "plainaddress" },
      { name: "Bo Baker", email: "bo@" },
      { name: "Cy Cole", email: "@example.test" },
      { name: "Di Dunn", email: "di dunn@example.test" },
      { name: "Ed Eaves", email: "" },
    ]);
    expect(results(r)).toEqual([
      "bad-email",
      "bad-email",
      "bad-email",
      "bad-email",
      "no-email",
    ]);
  });

  it("Confirm the same address again in the file is a duplicate whatever its letter case while the first stays ready, an address that belongs to a member is a duplicate whatever its case, and two rows with no email aren't duplicates of each other", async () => {
    const w = await world();
    const r = await w.preview([
      { name: "Ann Archer", email: "Ann@Example.test" },
      { name: "Bo Baker", email: "ann@example.test" },
      { name: "Cy Cole", email: "ANN@EXAMPLE.TEST" },
      { name: "Di Dunn", email: "JORDAN.LEE@example.test" },
      { name: "Ed Eaves", email: "admin@example.test" },
      { name: "Flo Fox", email: "" },
      { name: "Gus Gray", email: "" },
    ]);
    expect(results(r)).toEqual([
      "ready",
      "duplicate",
      "duplicate",
      "duplicate",
      "duplicate",
      "no-email",
      "no-email",
    ]);
    expect(r.data).toMatchObject({ ready: 3, noEmail: 2, wontImport: 4 });
  });

  it("Confirm a row with several problems shows the first of missing name, bad email, then duplicate", async () => {
    const w = await world();
    const r = await w.preview([
      { name: "Ann Archer", email: "ann@example.test" },
      { name: "Solo", email: "ann@example.test" }, // missing name and duplicate
      { name: "", email: "not an email" }, // missing name and bad email
      { name: "Bo Baker", email: "not an email" },
      { name: "Cy Cole", email: "not an email" }, // the same bad address again
      { name: "Di", email: "jordan.lee@example.test" }, // missing name and a member's
    ]);
    expect(results(r)).toEqual([
      "ready",
      "missing-name",
      "missing-name",
      "bad-email",
      "bad-email",
      "missing-name",
    ]);
  });

  it("Confirm the preview warns about a row whose name someone in HQ or another row already has, so a person without an email isn't added twice unnoticed, without blocking the import", async () => {
    const w = await world();
    const IN_HQ =
      "Same name as someone already in HQ. Check they aren't the same person.";
    const IN_FILE =
      "Same name as another row. Check they aren't the same person.";
    const warnings = (r: any) => r.data.rows.map((x: any) => x.warnings);

    // A file is imported, then the same people are previewed again, as when
    // the officer chooses a file whose import saved after the page gave up.
    const file = [
      { name: "Nia Nobody", email: "" },
      { name: "Pat Waiting", email: "pat@example.test" },
    ];
    expect((await w.importIt(withIds(file))).ok).toBe(true);
    const again = await w.preview(file);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(results(again)).toEqual(["no-email", "duplicate"]);
    expect(warnings(again)).toEqual([[IN_HQ], []]);
    expect(again.data.rows.map((x: any) => x.toCheck)).toEqual([true, false]);
    expect(again.data).toMatchObject({ ready: 1, noEmail: 1, wontImport: 1 });

    await w.db.insert(w.s.members).values({
      firstName: "Rae",
      lastName: "Removed",
      email: "rae@example.test",
      removedAt: PINNED,
    });
    const mixed = await w.preview([
      { name: "  jORDAN    lee ", email: "other.jordan@example.test" },
      { name: "New Person", email: "" },
      { name: "Sam Twin", email: "" },
      { name: " sam   TWIN", email: "sam@example.test" },
      { name: "Rae Removed", email: "" },
    ]);
    expect(results(mixed)).toEqual([
      "ready",
      "no-email",
      "no-email",
      "ready",
      "no-email",
    ]);
    expect(warnings(mixed)).toEqual([[IN_HQ], [], [IN_FILE], [IN_FILE], []]);
    expect(mixed.data.rows.map((x: any) => x.toCheck)).toEqual([
      true,
      false,
      true,
      true,
      false,
    ]);
    expect(mixed.data.rows.map((x: any) => x.nameInHq)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(mixed.data).toMatchObject({ ready: 5, noEmail: 3, wontImport: 0 });

    // Two people can share a name: the warned row is still added, once the
    // officer has been shown that the name is in HQ.
    const second = await w.importIt(withIds([{ ...file[0]!, nameInHq: true }]));
    expect(second.data).toMatchObject({
      imported: 1,
      withoutEmail: 1,
      skipped: 0,
    });
    expect(
      (await w.members()).filter(
        (m: any) => m.firstName === "Nia" && m.lastName === "Nobody",
      ),
    ).toHaveLength(2);
  });

  it("Confirm saving from an out-of-date preview is refused and changes nothing when a name has since been added to HQ or a promised row can no longer be imported, and works once the officer has been shown the new preview", async () => {
    const w = await world();
    const file = [
      { name: "Nia Nobody", email: "" },
      { name: "Pat Waiting", email: "pat@example.test" },
    ];
    const shown = (r: any) => r.data.rows.map((x: any) => x.nameInHq);
    // The rows as the page saves them: with what its preview showed.
    const asShown = (rows: IdRow[], r: any): IdRow[] =>
      rows.map((row, i) => ({
        ...row,
        nameInHq: r.data.rows[i].nameInHq,
        wouldImport: ["ready", "no-email"].includes(r.data.rows[i].result),
      }));

    // The file is read twice, so with different row ids, and both previews are
    // made before either is saved.
    const [first, second] = [withIds(file), withIds(file)];
    const previews = [await w.preview(first), await w.preview(second)];
    for (const r of previews) {
      expect(shown(r)).toEqual([false, false]);
      expect(r.data.rows.map((x: any) => x.toCheck)).toEqual([false, false]);
      expect(r.data.rows.map((x: any) => x.warnings)).toEqual([[], []]);
    }
    const saved = await w.importIt(asShown(first, previews[0]));
    expect(saved.data, JSON.stringify(saved)).toMatchObject({
      imported: 2,
      madeBefore: 0,
    });

    const before = await w.snapshot();
    const [noEmail, withEmail] = asShown(second, previews[1]);
    for (const rows of [
      [noEmail!, withEmail!],
      // The name alone refuses this one,
      [noEmail!],
      // and the address that is now taken refuses this one.
      [{ ...withEmail!, nameInHq: true }],
    ]) {
      expect(await w.importIt(rows)).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: { changed: [expect.any(String)] },
      });
      expect(await w.snapshot()).toEqual(before);
    }

    const again = await w.preview(second);
    expect(shown(again)).toEqual([true, false]);
    expect(again.data.rows[0].warnings).toEqual([
      "Same name as someone already in HQ. Check they aren't the same person.",
    ]);
    const after = await w.importIt(asShown(second, again));
    expect(after.data, JSON.stringify(after)).toMatchObject({
      imported: 1,
      skipped: 1,
      madeBefore: 0,
    });
    expect(await w.memberById(second[0]!.id)).toMatchObject({
      firstName: "Nia",
      lastName: "Nobody",
    });

    // The other way round: a row the preview said wouldn't import could be
    // added by the time it's saved, because its address has been freed.
    const freed = withIds([
      { name: "Dee Freed", email: "jordan.lee@example.test" },
    ]);
    const old = await w.preview(freed);
    expect(results(old)).toEqual(["duplicate"]);
    await w.client.query("update members set email = $2 where id = $1", [
      w.jordan.id,
      "jordan.moved@example.test",
    ]);
    const untouched = await w.snapshot();
    expect(await w.importIt(asShown(freed, old))).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { changed: [expect.any(String)] },
    });
    expect(await w.snapshot()).toEqual(untouched);

    const fresh = await w.preview(freed);
    expect(results(fresh)).toEqual(["ready"]);
    const added = await w.importIt(asShown(freed, fresh));
    expect(added.data, JSON.stringify(added)).toMatchObject({ imported: 1 });
  });

  it("Confirm a name shared only between rows of the file never refuses the import, and a retry of an import that saved succeeds, adds nobody and says how many it had made", async () => {
    const w = await world();
    const rows = withIds([
      { name: "Sam Twin", email: "", wouldImport: true },
      { name: "sam  twin", email: "", wouldImport: true },
      { name: "Nia Nobody", email: "nia@example.test", wouldImport: true },
    ]);
    const preview = await w.preview(rows);
    expect(preview.data.rows.map((x: any) => x.nameInHq)).toEqual([
      false,
      false,
      false,
    ]);
    const importId = randomUUID();
    const r = await w.importIt(rows, { id: importId });
    expect(r.data, JSON.stringify(r)).toMatchObject({
      imported: 3,
      madeBefore: 0,
    });

    const before = await w.snapshot();
    const retry = await w.importIt(rows, { id: importId });
    expect(retry, JSON.stringify(retry)).toMatchObject({
      ok: true,
      data: { imported: 0, madeBefore: 3 },
    });
    expect((await w.snapshot()).members).toBe(before.members);

    // A row that wouldn't import, because an earlier row of the same file has
    // its address, still wouldn't once that row has been saved.
    const twice = withIds([
      { name: "Uma Once", email: "uma@example.test", wouldImport: true },
      { name: "Uma Again", email: "uma@example.test", wouldImport: false },
    ]);
    const id = randomUUID();
    expect((await w.importIt(twice, { id })).data).toMatchObject({
      imported: 1,
      skipped: 1,
    });
    expect(await w.importIt(twice, { id })).toMatchObject({
      ok: true,
      data: { imported: 0, madeBefore: 1 },
    });
  });

  it("Confirm the preview saves nothing, queues nothing and writes no audit entry", async () => {
    const w = await world();
    const before = await w.snapshot();
    const r = await w.preview([
      ...people(3),
      { name: "No Email", email: "" },
      { name: "Bad", email: "x" },
    ]);
    expect(r.ok).toBe(true);
    expect(await w.snapshot()).toEqual(before);
    expect(await w.list()).toHaveLength(0);
  });

  it("Confirm a preview is refused without the permission, when not signed in and while the switch is off, and changes nothing", async () => {
    const w = await world();
    const before = await w.snapshot();
    for (const who of [w.plain, w.rosterOnly]) {
      expect(await w.preview(people(2), who), who.id).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.preview(people(2), null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    expect((await w.preview(people(2), w.admin)).ok).toBe(true);

    await w.setSwitch("off");
    for (const who of [w.inviter, w.admin]) {
      expect(await w.preview(people(2), who)).toMatchObject({
        ok: false,
        error: "not-found",
      });
    }
    expect(await w.snapshot()).toEqual(before);
  });
});

describe("Importing the people", () => {
  it("Confirm importing makes a member record for each ready row and each row without an email, with the first and last name split, the account type for this term and one invitation, and skips the rest", async () => {
    const w = await world();
    const rows = withIds([
      { name: "Mary Ann Smith", email: "mary@example.test" },
      { name: "Bo Baker", email: "bo@example.test" },
      { name: "Nia Nobody", email: "" },
      { name: "Cy", email: "cy@example.test" },
      { name: "Di Dunn", email: "not an email" },
      { name: "Ed Eaves", email: "BO@example.test" },
      { name: "Flo Fox", email: "jordan.lee@example.test" },
    ]);
    const before = (await w.members()).length;

    const r = await w.importIt(rows);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toEqual({
      imported: 3,
      withoutEmail: 1,
      skipped: 4,
      madeBefore: 0,
      invitationsOn: null,
    });

    const members = await w.members();
    expect(members).toHaveLength(before + 3);
    const mary = await w.memberById(rows[0]!.id);
    expect(mary).toMatchObject({
      firstName: "Mary Ann",
      lastName: "Smith",
      email: "mary@example.test",
    });
    expect(await w.memberById(rows[1]!.id)).toMatchObject({
      firstName: "Bo",
      lastName: "Baker",
    });
    expect(await w.memberById(rows[2]!.id)).toMatchObject({
      firstName: "Nia",
      lastName: "Nobody",
      email: null,
    });
    for (const skipped of rows.slice(3)) {
      expect(await w.memberById(skipped.id), skipped.name).toBeUndefined();
    }
    expect(await w.memberByEmail("not an email")).toBeUndefined();

    for (const row of rows.slice(0, 3)) {
      const types = await w.db
        .select()
        .from(w.s.memberAccountTypes)
        .where(eq(w.s.memberAccountTypes.memberId, row.id));
      expect(types, row.name).toHaveLength(1);
      expect(types[0]).toMatchObject({
        termId: w.current.id,
        accountTypeId: w.pnm.id,
      });
      const invitations = (await w.invitationRows()).filter(
        (i: any) => i.memberId === row.id,
      );
      expect(invitations, row.name).toHaveLength(1);
    }
    expect(await w.invitationRows()).toHaveLength(3);
  });

  it("Confirm importing writes one audit entry naming the import and the number of people, with no names or addresses, and none when nothing is imported", async () => {
    const w = await world();
    const id = randomUUID();
    const rows = withIds([
      { name: "Mary Smith", email: "mary@example.test" },
      { name: "Bo Baker", email: "bo@example.test" },
      { name: "Nia Nobody", email: "" },
      { name: "Cy", email: "cy@example.test" },
    ]);
    expect((await w.importIt(rows, { id })).ok).toBe(true);

    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "invitations.import",
      summary: "Imported people from a spreadsheet",
      recordType: "import",
      recordId: id,
      recordName: "3 people",
      actorMemberId: w.inviter.id,
    });
    const text = JSON.stringify(audit[0]);
    expect(text).not.toContain("mary@");
    expect(text).not.toContain("Nobody");

    // Nothing to import: it succeeds with nothing done, and the log stays as it was.
    const none = await w.importIt(
      withIds([
        { name: "Solo", email: "solo@example.test" },
        { name: "Di Dunn", email: "nope" },
      ]),
    );
    expect(none.ok, JSON.stringify(none)).toBe(true);
    expect(none.data).toEqual({
      imported: 0,
      withoutEmail: 0,
      skipped: 2,
      madeBefore: 0,
      invitationsOn: null,
    });
    expect(await w.auditRows()).toHaveLength(1);
  });

  it("Confirm the import checks every row itself, so rows the preview would refuse are skipped even when the browser sends them", async () => {
    const w = await world();
    const rows = withIds([
      { name: "Ann Archer", email: "ann@example.test" },
      { name: "Ann Again", email: "ann@example.test" },
      { name: "Single", email: "single@example.test" },
      { name: "Bad Mail", email: "bad mail" },
      { name: `${"A".repeat(51)} Smith`, email: "long@example.test" },
      { name: "Jo Lee", email: "Jordan.Lee@Example.test" },
    ]);
    const before = (await w.members()).length;
    const r = await w.importIt(rows);
    expect(r.data).toEqual({
      imported: 1,
      withoutEmail: 0,
      skipped: 5,
      madeBefore: 0,
      invitationsOn: null,
    });
    expect(await w.members()).toHaveLength(before + 1);
    expect(await w.memberById(rows[0]!.id)).toBeTruthy();
    expect(await w.outboxRows()).toHaveLength(1);
  });

  it("Confirm a person without an email is a member record with no email and an invitation, and nothing is queued, sent or reachable for them, while everyone else's invitation works", async () => {
    const w = await world();
    const rows = withIds([
      { name: "Ann Archer", email: "ann@example.test" },
      { name: "Nia Nobody", email: "" },
      { name: "Bo Baker", email: "bo@example.test" },
      { name: "Noa Nobody", email: "" },
    ]);
    expect((await w.importIt(rows)).ok).toBe(true);

    for (const nobody of [rows[1]!, rows[3]!]) {
      expect(await w.memberById(nobody.id)).toMatchObject({ email: null });
      const own = (await w.invitationRows()).filter(
        (i: any) => i.memberId === nobody.id,
      );
      expect(own, nobody.name).toHaveLength(1);
      expect(await w.byName(nobody.name)).toMatchObject({
        memberId: nobody.id,
        email: null,
        state: "no-email",
        acceptedAt: null,
      });
    }

    // Only the two with an email are queued, and only their links work.
    const queued = (await w.batchRows()).flatMap(
      (r: any) => r.payload.invitations as any[],
    );
    expect(queued).toHaveLength(2);
    expect(await w.singleRows()).toHaveLength(0);
    const listed = await w.list();
    const nobodyIds = new Set(
      listed.filter((r: any) => r.state === "no-email").map((r: any) => r.id),
    );
    expect(nobodyIds.size).toBe(2);
    for (const q of queued) {
      expect(nobodyIds.has(q.invitationId)).toBe(false);
      const found = await w.lib.findInvitationByToken(w.db, q.token);
      expect(found?.id).toBe(q.invitationId);
    }

    // Delivered, only they get an email.
    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect([...w.delivered].sort()).toEqual([
      "ann@example.test",
      "bo@example.test",
    ]);
  });

  it("Confirm the invitation list orders bouncing, expired, no email, waiting and accepted, each newest first, and a person without an email stays in no email however old the import is", async () => {
    const w = await world();
    const person = (first: string, email: string) => ({
      firstName: first,
      lastName: "Test",
      email,
      accountTypeId: w.pnm.id,
    });
    const invite = (first: string, email: string) =>
      w.invites.inviteMember(w.db, w.as(w.inviter), person(first, email));
    await invite("Ann", "ann@example.test");
    await invite("Cy", "cy@example.test");
    // The first import is a month old by the time the rest is made.
    await w.importIt(withIds([{ name: "Nia Test", email: "" }]));
    await w.deliver();

    const later = new Date(PINNED.getTime() + 30 * DAY);
    w.clock.pinClock(later);
    await invite("Bo", "bo@example.test");
    await invite("Di", "di@example.test");
    await w.deliver();
    w.clock.pinClock(new Date(later.getTime() + 60_000));
    await w.importIt(withIds([{ name: "Noa Test", email: "" }]));
    w.clock.pinClock(new Date(later.getTime() + 120_000));
    await invite("Ed", "ed@example.test");
    await w.deliver();
    await w.markAccepted((await w.byName("Ann Test")).id, later);
    await w.markBounced((await w.byName("Bo Test")).memberId, later);

    expect((await w.list()).map((r: any) => [r.name, r.state])).toEqual([
      ["Bo Test", "bouncing"],
      ["Cy Test", "expired"],
      ["Noa Test", "no-email"],
      ["Nia Test", "no-email"],
      ["Ed Test", "waiting"],
      ["Di Test", "waiting"],
      ["Ann Test", "accepted"],
    ]);
  });

  it("Confirm importing the same file twice with the same ids, a double submit or a retry, makes each person, invitation and queued email once and answers success", async () => {
    const w = await world();
    const id = randomUUID();
    const rows = withIds([
      { name: "Ann Archer", email: "ann@example.test" },
      { name: "Bo Baker", email: "bo@example.test" },
      { name: "Nia Nobody", email: "" },
    ]);
    const before = (await w.members()).length;

    const first = await w.importIt(rows, { id });
    expect(first.ok).toBe(true);
    const once = await w.snapshot();
    const second = await w.importIt(rows, { id });
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect(second.data.imported).toBe(0);

    expect(await w.snapshot()).toEqual(once);
    expect(await w.members()).toHaveLength(before + 3);
    expect(await w.invitationRows()).toHaveLength(3);
    expect(await w.auditRows()).toHaveLength(1);
    await w.deliver();
    expect([...w.delivered].sort()).toEqual([
      "ann@example.test",
      "bo@example.test",
    ]);
  });

  it("Confirm an import that is refused for lack of permission, not being signed in, a bad input or the switch being off changes nothing", async () => {
    const w = await world();
    const rows = withIds(people(3));
    const before = await w.snapshot();

    for (const who of [w.plain, w.rosterOnly]) {
      expect(await w.importIt(rows, {}, who), who.id).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.importIt(rows, {}, null)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.importIt([])).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(
      await w.importIt(rows, { accountTypeId: "not-a-uuid" }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.importIt(rows, { id: "not-a-uuid" })).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(
      await w.importIt([{ id: "not-a-uuid", name: "Ann Archer", email: "" }]),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    // An account type that doesn't exist.
    const unknown = await w.importIt(rows, { accountTypeId: randomUUID() });
    expect(unknown.ok).toBe(false);

    await w.setSwitch("off");
    for (const who of [w.inviter, w.admin]) {
      expect(await w.importIt(rows, {}, who)).toMatchObject({
        ok: false,
        error: "not-found",
      });
    }
    expect(await w.snapshot()).toEqual(before);
  });

  it(
    "Confirm a 1,001-row input is refused by the preview and the import, and a 1,000-row file previews and imports in full",
    async () => {
      const w = await world();
      const before = await w.snapshot();
      expect(await w.preview(people(1001))).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(await w.importIt(withIds(people(1001)))).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(await w.preview([])).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(await w.snapshot()).toEqual(before);

      const rows = people(1000);
      const preview = await w.preview(rows);
      expect(preview.ok, JSON.stringify(preview).slice(0, 300)).toBe(true);
      expect(preview.data).toMatchObject({
        ready: 1000,
        noEmail: 0,
        wontImport: 0,
      });
      expect(preview.data.rows).toHaveLength(1000);

      const r = await w.importIt(withIds(rows));
      expect(r.ok, JSON.stringify(r).slice(0, 300)).toBe(true);
      expect(r.data).toEqual({
        imported: 1000,
        withoutEmail: 0,
        skipped: 0,
        madeBefore: 0,
        invitationsOn: null,
      });
      expect(await w.list()).toHaveLength(1000);
      const batches = await w.batchRows();
      expect(batches).toHaveLength(40);
      for (const b of batches) {
        expect(b.payload.invitations.length).toBeLessThanOrEqual(25);
      }
    },
    BIG,
  );
});

describe("Sending 200 invitations through the outbox in batches", () => {
  it(
    "Confirm 200 people are queued as 8 outbox rows of at most 25 invitations each, in file order, holding links and ids but no addresses, and none holds all 200",
    async () => {
      const w = await world();
      const rows = withIds(people(200));
      const id = randomUUID();
      const r = await w.importIt(rows, { id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toEqual({
        imported: 200,
        withoutEmail: 0,
        skipped: 0,
        madeBefore: 0,
        invitationsOn: null,
      });

      const batches = await w.batchRows();
      expect(batches).toHaveLength(8);
      expect(await w.singleRows()).toHaveLength(0);
      const keys = new Set<string>();
      for (const b of batches) {
        expect(b.key).toMatch(new RegExp(`^invite-email-batch:${id}:\\d+$`));
        keys.add(b.key);
        expect(b.doneAt).toBeNull();
        expect(typeof b.payload.batchId).toBe("string");
        const held = b.payload.invitations as any[];
        expect(held.length).toBeGreaterThan(0);
        expect(held.length).toBeLessThanOrEqual(25);
        for (const i of held) {
          expect(typeof i.invitationId).toBe("string");
          expect(typeof i.sendId).toBe("string");
          expect(typeof i.token).toBe("string");
        }
        // Ids and links, never the people's own details.
        expect(JSON.stringify(b.payload)).not.toContain("@example.test");
        expect(JSON.stringify(b.payload)).not.toContain("First");
      }
      expect(keys.size).toBe(8);

      // In the batches' own order, the invitations run in the file's order.
      const inOrder = [...batches]
        .sort(
          (a, b) =>
            Number(a.key.split(":").pop()) - Number(b.key.split(":").pop()),
        )
        .flatMap((b) => b.payload.invitations as any[]);
      expect(inOrder).toHaveLength(200);
      expect(new Set(inOrder.map((i) => i.invitationId)).size).toBe(200);
      expect(new Set(inOrder.map((i) => i.sendId)).size).toBe(200);
      const emailOf = new Map(
        (await w.list()).map((x: any) => [x.id, x.email as string]),
      );
      expect(inOrder.map((i) => emailOf.get(i.invitationId))).toEqual(
        rows.map((x) => x.email),
      );
    },
    BIG,
  );

  it(
    "Confirm processing the outbox sends each of the 200 people exactly one invitation with their own working link, and the stored rows forget the links",
    async () => {
      const w = await world();
      const rows = withIds(people(200));
      expect((await w.importIt(rows)).ok).toBe(true);

      const result = await w.deliver();
      expect(result).toMatchObject({ failed: 0 });
      expect(w.delivered).toHaveLength(200);
      expect(new Set(w.delivered).size).toBe(200);
      expect([...w.delivered].sort()).toEqual(rows.map((r) => r.email).sort());

      const mails = w.mails();
      expect(mails).toHaveLength(200);
      const invitationOf = new Map(
        (await w.list()).map((x: any) => [x.email as string, x.id as string]),
      );
      for (const mail of mails) {
        expect(mail.h.subject).toBe("Join APO App");
        expect(mail.h.from).toContain(SENDING);
        expect(mail.text).toContain("Priya Raman");
        expect(mail.token, mail.to).toBeTruthy();
        const found = await w.lib.findInvitationByToken(w.db, mail.token!);
        expect(found?.id, mail.to).toBe(invitationOf.get(mail.to!));
      }

      const batches = await w.batchRows();
      expect(batches).toHaveLength(8);
      const tokens = mails.map((m: any) => m.token as string);
      for (const b of batches) {
        expect(b.doneAt).not.toBeNull();
        const stored = JSON.stringify(b.payload);
        expect(stored).not.toContain('"token"');
        for (const token of tokens) expect(stored).not.toContain(token);
        for (const i of b.payload.invitations as any[]) {
          expect(b.doneSteps).toContain(`email:${i.invitationId}`);
        }
      }

      // Processed again, nothing more goes out.
      await w.deliver();
      expect(w.delivered).toHaveLength(200);
    },
    BIG,
  );

  it(
    "Confirm 200 invitations sent at the same moment schedule one delivery-failure check between them, and a failure in the middle then a retry neither sends anyone two emails nor adds a check",
    async () => {
      const w = await world();
      const checks = async () =>
        (
          (await w.db.select().from(w.s.scheduledJob)) as {
            key: string;
            kind: string;
          }[]
        ).filter((j) => j.kind === "bounce-check");
      const rows = withIds(people(200));
      expect((await w.importIt(rows)).ok).toBe(true);

      // Gmail takes 60 messages, refuses one, then recovers.
      w.google.respond(
        SEND,
        ...Array.from({ length: 60 }, () => w.ok),
        { status: 400, json: { error: { message: "refused" } } },
        w.ok,
      );
      expect((await w.deliver()).failed).toBeGreaterThan(0);
      expect(w.delivered.length).toBeGreaterThanOrEqual(60);
      expect(w.delivered.length).toBeLessThan(200);
      expect(await w.deliver()).toMatchObject({ failed: 0 });

      expect(w.delivered).toHaveLength(200);
      expect(new Set(w.delivered).size).toBe(200);
      const scheduled = await checks();
      expect(scheduled).toHaveLength(1);

      // Processing again changes nothing.
      await w.deliver();
      expect(w.delivered).toHaveLength(200);
      expect(await checks()).toHaveLength(1);
    },
    BIG,
  );

  it(
    "Confirm a failure in the middle of a batch and a retry sends nobody two emails and everybody one",
    async () => {
      const w = await world();
      const rows = withIds(people(30));
      expect((await w.importIt(rows)).ok).toBe(true);
      expect(await w.batchRows()).toHaveLength(2);

      // Gmail takes ten messages, refuses the eleventh, then recovers.
      w.google.respond(
        SEND,
        ...Array.from({ length: 10 }, () => w.ok),
        { status: 400, json: { error: { message: "refused" } } },
        w.ok,
      );
      const first = await w.deliver();
      expect(first.failed).toBeGreaterThan(0);
      expect(w.delivered.length).toBeGreaterThanOrEqual(10);
      expect(w.delivered.length).toBeLessThan(30);
      expect(new Set(w.delivered).size).toBe(w.delivered.length);

      const retry = await w.deliver();
      expect(retry).toMatchObject({ failed: 0 });
      expect(w.delivered).toHaveLength(30);
      expect(new Set(w.delivered).size).toBe(30);
      expect([...w.delivered].sort()).toEqual(rows.map((r) => r.email).sort());
      for (const b of await w.batchRows()) expect(b.doneAt).not.toBeNull();
    },
    BIG,
  );

  it("Confirm the batch skips someone who accepted, someone whose link was replaced and someone whose email is now empty, and still sends the others", async () => {
    const w = await world();
    const rows = withIds(people(5));
    expect((await w.importIt(rows)).ok).toBe(true);
    const idOf = async (email: string) =>
      (await w.byName(rows.find((r) => r.email === email)!.name)).id as string;

    await w.markAccepted(await idOf("p0@example.test"), PINNED);
    const resent = await w.invites.resendInvitation(w.db, w.as(w.inviter), {
      invitationId: await idOf("p1@example.test"),
    });
    expect(resent.ok, JSON.stringify(resent)).toBe(true);
    await w.client.query("update members set email = null where id = $1", [
      rows[2]!.id,
    ]);

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect([...w.delivered].sort()).toEqual([
      "p1@example.test", // once, from the new link
      "p3@example.test",
      "p4@example.test",
    ]);
    const forP1 = w.mails().find((m: any) => m.to === "p1@example.test")!;
    const found = await w.lib.findInvitationByToken(w.db, forP1.token!);
    expect(found?.id).toBe(await idOf("p1@example.test"));
  });
});

describe("Adding an email to a person who has none", () => {
  const nia = () => withIds([{ name: "Nia Nobody", email: "" }]);

  it("Confirm saving an email for a person without one sends them their invitation, and their link works", async () => {
    const w = await world();
    const [row] = nia();
    await w.importIt([row!]);
    await w.deliver();
    expect(w.delivered).toHaveLength(0);

    const taken = await w.invites.changeInvitationEmail(w.db, w.as(w.inviter), {
      memberId: row!.id,
      email: "jordan.lee@example.test",
    });
    expect(taken).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.byName("Nia Nobody")).toMatchObject({ state: "no-email" });
    expect(await w.singleRows()).toHaveLength(0);

    const r = await w.invites.changeInvitationEmail(w.db, w.as(w.inviter), {
      memberId: row!.id,
      email: "nia@example.test",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.singleRows()).toHaveLength(1);

    await w.deliver();
    expect(await w.byName("Nia Nobody")).toMatchObject({
      email: "nia@example.test",
      state: "waiting",
    });
    expect(w.delivered).toEqual(["nia@example.test"]);
    const mail = w.mails()[0]!;
    expect(mail.h.subject).toBe("Join APO App");
    expect(mail.token).toBeTruthy();
    expect((await w.lib.findInvitationByToken(w.db, mail.token!))?.id).toBe(
      (await w.byName("Nia Nobody")).id,
    );
  });

  it("Confirm changing a member's email in the member's details sends the invitation when it hasn't been accepted, a new link replacing the old one, and sends nothing for a member who has none or who accepted", async () => {
    const w = await world();
    const [noEmail] = nia();
    await w.importIt([noEmail!]);
    const liam = await w.invites.inviteMember(w.db, w.as(w.inviter), {
      firstName: "Liam",
      lastName: "Patel",
      email: "liam.patel@example.test",
      accountTypeId: w.pnm.id,
    });
    expect(liam.ok).toBe(true);
    await w.deliver();
    const firstToken = w.mails()[0]!.token!;
    const accepted = await w.invites.inviteMember(w.db, w.as(w.inviter), {
      firstName: "Ann",
      lastName: "Archer",
      email: "ann@example.test",
      accountTypeId: w.pnm.id,
    });
    expect(accepted.ok).toBe(true);
    await w.deliver();
    await w.markAccepted((await w.byName("Ann Archer")).id, PINNED);
    const change = (memberId: string, email: string) =>
      w.memberActions.changeMemberEmail(w.db, w.as(w.editor), {
        memberId,
        email,
      });
    const queuedBefore = (await w.singleRows()).length;
    const sentBefore = w.delivered.length;

    // A person imported without an email.
    expect((await change(noEmail!.id, "nia@example.test")).ok).toBe(true);
    // A waiting invitation: the address is corrected.
    const liamId = (await w.byName("Liam Patel")).memberId;
    expect((await change(liamId, "liam.new@example.test")).ok).toBe(true);
    expect(await w.singleRows()).toHaveLength(queuedBefore + 2);

    // A member who was never invited, and one who accepted.
    expect((await change(w.jordan.id, "jordan.new@example.test")).ok).toBe(
      true,
    );
    expect(
      (
        await change(
          (await w.byName("Ann Archer")).memberId,
          "ann.new@example.test",
        )
      ).ok,
    ).toBe(true);
    expect(await w.singleRows()).toHaveLength(queuedBefore + 2);

    await w.deliver();
    // Liam's old address had his invitation, so it's told that it moved.
    expect(w.delivered.slice(sentBefore).sort()).toEqual([
      "liam.new@example.test",
      "liam.patel@example.test",
      "nia@example.test",
    ]);
    const mails = w.mails();
    const toLiam = mails.find((m: any) => m.to === "liam.new@example.test")!;
    expect(toLiam.token).not.toBe(firstToken);
    expect((await w.lib.findInvitationByToken(w.db, toLiam.token!))?.id).toBe(
      (await w.byName("Liam Patel")).id,
    );
    expect(await w.lib.findInvitationByToken(w.db, firstToken)).toBeNull();
    expect(await w.byName("Nia Nobody")).toMatchObject({ state: "waiting" });
    expect(await w.byName("Jordan Lee")).toBeUndefined();
    expect(await w.byName("Ann Archer")).toMatchObject({ state: "accepted" });
  });

  it("Confirm that with invitations switched off, adding an email to a person imported without one saves it but queues and sends no invitation", async () => {
    const w = await world();
    const [row] = nia();
    expect((await w.importIt([row!])).ok).toBe(true);
    await w.deliver();
    const queuedBefore = (await w.outboxRows()).length;
    await w.setSwitch("off");

    const r = await w.memberActions.changeMemberEmail(w.db, w.as(w.editor), {
      memberId: row!.id,
      email: "nia@example.test",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.memberById(row!.id)).toMatchObject({
      email: "nia@example.test",
    });
    expect(await w.outboxRows()).toHaveLength(queuedBefore);
    expect(await w.singleRows()).toHaveLength(0);

    await w.deliver();
    expect(w.delivered).toHaveLength(0);
    expect(w.mails()).toHaveLength(0);
  });

  it("Confirm that with invitations switched off, changing the email of a member with a waiting invitation saves it and clears the bouncing mark but sends nothing, for an officer with the permission and for an admin", async () => {
    const w = await world();
    const ids: string[] = [];
    for (const first of ["Liam", "Lena"]) {
      const invited = await w.invites.inviteMember(w.db, w.as(w.inviter), {
        firstName: first,
        lastName: "Patel",
        email: `${first.toLowerCase()}@example.test`,
        accountTypeId: w.pnm.id,
      });
      expect(invited.ok).toBe(true);
      const id = (await w.byName(`${first} Patel`)).memberId as string;
      await w.markBounced(id, PINNED);
      ids.push(id);
    }
    await w.deliver();
    await w.setSwitch("off");
    const queuedBefore = (await w.outboxRows()).length;
    const sentBefore = w.delivered.length;

    for (const [id, who, email] of [
      [ids[0]!, w.editor, "liam.new@example.test"],
      [ids[1]!, w.admin, "lena.new@example.test"],
    ] as const) {
      const r = await w.memberActions.changeMemberEmail(w.db, w.as(who), {
        memberId: id,
        email,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await w.memberById(id)).toMatchObject({
        email,
        emailBouncedAt: null,
      });
    }
    expect(await w.outboxRows()).toHaveLength(queuedBefore);

    await w.deliver();
    expect(w.delivered.slice(sentBefore)).toEqual([]);
  });
});

describe("The invitations feature switch and the import page", () => {
  it("Confirm the invitations feature also covers the import page's address, so it is switched off with the rest", async () => {
    const list = await load("@root/server/features/list.ts");
    const feature = list.FEATURES.find((f: any) => f.name === "invitations");
    // The invited person's pages, the link's and onboarding, are switched
    // off with these too.
    expect([...feature.paths].sort()).toEqual(
      [
        "/members/import",
        "/members/update",
        "/members/invitations",
        "/invite",
        "/welcome",
      ].sort(),
    );
    expect(list.featureForPath("/members/import")).toBe("invitations");
    // Updating members from HQ's list sends invitations too.
    expect(list.featureForPath("/members/update")).toBe("invitations");
    expect(list.featureForPath("/members/invitations")).toBe("invitations");
    expect(list.featureForPath("/members")).toBe("roster");
  });
});

// --- holding invitations until launch ----------------------------------------

/** Midnight starting January 1 where the chapter is. */
const LAUNCH = new Date("2027-01-01T08:00:00Z");
const BEFORE_LAUNCH = new Date(LAUNCH.getTime() - 1000);
const DECEMBER = new Date("2026-12-22T20:00:00Z");
const WEEK_AFTER_LAUNCH = new Date(LAUNCH.getTime() + 7 * DAY);

/**
 * The chapter in its own time zone, or with none saved, on the production site
 * with invitations on.
 */
async function productionWorld(
  at: Date,
  timeZone: string | null = "America/Los_Angeles",
) {
  const w = await world();
  // Saved straight to the table: changing it through the action also queues
  // other work that these tests have no queue service to deliver.
  if (timeZone) {
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "timeZone", value: timeZone });
  }
  // December and January 1 fall between terms, when a term's roles give no
  // permissions, so the officers who act here are admins too.
  await w.db
    .insert(w.s.admins)
    .values([{ memberId: w.inviter.id }, { memberId: w.editor.id }]);
  // Production has every feature off until it's switched on.
  process.env.VERCEL_ENV = "production";
  await w.setSwitch("everyone");
  w.clock.pinClock(at);

  const datesOf = async (memberId: string) => {
    const i = (await w.invitationRows()).find(
      (row: any) => row.memberId === memberId,
    );
    return { sentAt: i.sentAt, expiresAt: i.expiresAt };
  };
  /** Each email Gmail took, with whether its link opens for that person now. */
  const received = async () =>
    Promise.all(
      w.mails().map(async (m: ReturnType<typeof parse>) => ({
        to: m.to,
        until: /This link works until (.+?)\. If/.exec(m.text)?.[1],
        link: (await w.lib.readInvitationLink(w.db, m.token!)).state,
      })),
    );
  return { ...w, datesOf, received };
}

const HELD = { sentAt: LAUNCH, expiresAt: WEEK_AFTER_LAUNCH };
/** An email sent at launch: its link opens, and works for a week from January 1. */
const launchEmail = (to: string) => ({ to, until: "Fri, Jan 8", link: "open" });
const byAddress = (a: { to?: string }, b: { to?: string }) =>
  a.to!.localeCompare(b.to!);

describe("Holding the import's invitations until launch", () => {
  it("Confirm a production import in December emails nobody until January 1, then emails each person once with a link that works for a week from that day", async () => {
    const w = await productionWorld(DECEMBER);
    const rows = withIds(people(30));
    const id = randomUUID();
    const r = await w.importIt(rows, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toEqual({
      imported: 30,
      withoutEmail: 0,
      skipped: 0,
      madeBefore: 0,
      invitationsOn: "2027-01-01",
    });
    // Sent again after a timeout: it makes nothing, and still says the day.
    expect((await w.importIt(rows, { id })).data).toMatchObject({
      imported: 0,
      madeBefore: 30,
      invitationsOn: "2027-01-01",
    });
    for (const row of [rows[0]!, rows[29]!]) {
      expect(await w.datesOf(row.id)).toEqual(HELD);
    }

    // Up to the last second of December 31 nothing goes out, and waiting
    // isn't a failure that uses up the row's attempts.
    const queued = await w.batchRows();
    for (const at of [DECEMBER, BEFORE_LAUNCH]) {
      w.clock.pinClock(at);
      expect(await w.deliver()).toMatchObject({ failed: 0 });
      expect(w.delivered).toEqual([]);
      const rowsNow = await w.batchRows();
      expect(rowsNow).toHaveLength(2);
      for (const b of rowsNow) {
        expect(b).toMatchObject({ doneAt: null, attempts: 0 });
        expect(b.payload).toEqual(
          queued.find((q: { id: string }) => q.id === b.id).payload,
        );
        for (const i of b.payload.invitations) expect(i.token).toBeTruthy();
      }
    }

    w.clock.pinClock(LAUNCH);
    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect((await w.received()).sort(byAddress)).toEqual(
      rows.map((x) => launchEmail(x.email)).sort(byAddress),
    );
    await w.deliver();
    expect(w.delivered).toHaveLength(30);
  });

  it("Confirm a held invitation stays held when an officer resends it, corrects its email or adds the missing one, while someone invited by hand gets theirs at once", async () => {
    const w = await productionWorld(DECEMBER);
    const rows = withIds([
      { name: "Rae Resent", email: "rae@example.test" },
      { name: "Cal Corrected", email: "cal.typo@example.test" },
      { name: "Ada Added", email: "" },
      { name: "Eli Edited", email: "" },
    ]);
    const [resent, corrected, added, edited] = rows;
    expect((await w.importIt(rows)).ok).toBe(true);

    const invitationId = async (memberId: string) =>
      (await w.invitationRows()).find((i: any) => i.memberId === memberId).id;
    for (const r of [
      await w.invites.resendInvitation(w.db, w.as(w.inviter), {
        invitationId: await invitationId(resent!.id),
      }),
      await w.invites.changeInvitationEmail(w.db, w.as(w.inviter), {
        memberId: corrected!.id,
        email: "cal@example.test",
      }),
      await w.invites.changeInvitationEmail(w.db, w.as(w.inviter), {
        memberId: added!.id,
        email: "ada@example.test",
      }),
      await w.memberActions.changeMemberEmail(w.db, w.as(w.editor), {
        memberId: edited!.id,
        email: "eli@example.test",
      }),
    ]) {
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }

    // A tester invited by hand, and invited again, hears at once.
    const tester = await w.invites.inviteMember(w.db, w.as(w.inviter), {
      firstName: "Tess",
      lastName: "Tester",
      email: "tess@example.test",
      accountTypeId: w.pnm.id,
    });
    expect(tester.ok, JSON.stringify(tester)).toBe(true);
    await w.deliver();
    expect(w.delivered).toEqual(["tess@example.test"]);
    expect(await w.datesOf(tester.data.id)).toEqual({
      sentAt: DECEMBER,
      expiresAt: new Date(DECEMBER.getTime() + 7 * DAY),
    });
    const again = await w.invites.resendInvitation(w.db, w.as(w.inviter), {
      invitationId: await invitationId(tester.data.id),
    });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.delivered).toEqual(["tess@example.test", "tess@example.test"]);

    for (const row of rows) {
      expect(await w.datesOf(row.id), row.name).toEqual(HELD);
    }
    w.clock.pinClock(LAUNCH);
    // Not counting failures here: the bounce checks the tester's emails
    // scheduled are due by now, and the fake Google doesn't answer them.
    await w.deliver();
    await w.deliver();
    expect((await w.received()).slice(2).sort(byAddress)).toEqual(
      ["ada", "cal", "eli", "rae"].map((n) => launchEmail(`${n}@example.test`)),
    );
  });

  it("Confirm invitations go out at once from January 1 in production, and at any time anywhere else", async () => {
    const w = await productionWorld(LAUNCH);
    const onTheDay = withIds([
      { name: "Jan First", email: "jan@example.test" },
    ]);
    expect((await w.importIt(onTheDay)).data).toEqual({
      imported: 1,
      withoutEmail: 0,
      skipped: 0,
      madeBefore: 0,
      invitationsOn: null,
    });
    expect((await w.datesOf(onTheDay[0]!.id)).sentAt).toEqual(LAUNCH);
    await w.deliver();
    expect(w.delivered).toEqual(["jan@example.test"]);

    // A preview deployment, then a developer's computer, both in December.
    w.clock.pinClock(DECEMBER);
    for (const [env, address, name] of [
      ["preview", "pre@example.test", "Pre View"],
      [undefined, "dev@example.test", "Dee Cember"],
    ] as const) {
      if (env) process.env.VERCEL_ENV = env;
      else delete process.env.VERCEL_ENV;
      const rows = withIds([{ name, email: address }]);
      expect((await w.importIt(rows)).data).toMatchObject({
        imported: 1,
        invitationsOn: null,
      });
      expect((await w.datesOf(rows[0]!.id)).sentAt).toEqual(DECEMBER);
      await w.deliver();
      expect(w.delivered.at(-1)).toBe(address);
    }
  });
});

describe("Saying when the invitations will go out, before importing", () => {
  it("Confirm a production preview in December names the moment and time zone the invitations will go out, even with nobody to invite, and the import saves that moment", async () => {
    const w = await productionWorld(DECEMBER);
    const from = {
      at: "2027-01-01T08:00:00.000Z",
      timeZone: "America/Los_Angeles",
    };
    const before = await w.snapshot();

    const nobody = await w.preview([{ name: "Solo", email: "" }]);
    expect(nobody.data).toMatchObject({ ready: 0, invitationsFrom: from });
    const rows = withIds(people(2));
    const shown = await w.preview(
      rows.map(({ name, email }) => ({ name, email })),
    );
    expect(shown.data.invitationsFrom).toEqual(from);
    expect(await w.snapshot()).toEqual(before);

    expect((await w.importIt(rows)).ok).toBe(true);
    for (const row of rows) {
      expect((await w.datesOf(row.id)).sentAt.toISOString()).toBe(
        shown.data.invitationsFrom.at,
      );
    }
  });

  it("Confirm with no time zone saved the preview says UTC, and that midnight is when the import's invitations are saved to go", async () => {
    const w = await productionWorld(DECEMBER, null);
    const rows = withIds(people(1));
    const shown = await w.preview(
      rows.map(({ name, email }) => ({ name, email })),
    );
    expect(shown.data.invitationsFrom).toEqual({
      at: "2027-01-01T00:00:00.000Z",
      timeZone: "UTC",
    });

    expect((await w.importIt(rows)).ok).toBe(true);
    expect((await w.datesOf(rows[0]!.id)).sentAt.toISOString()).toBe(
      shown.data.invitationsFrom.at,
    );
  });

  it("Confirm the preview names no date from January 1 in production, or anywhere else", async () => {
    const w = await productionWorld(BEFORE_LAUNCH);
    const fromAt = async (at: Date) => {
      w.clock.pinClock(at);
      const r = await w.preview([
        { name: "Ann Archer", email: "ann@example.test" },
      ]);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data.invitationsFrom;
    };
    expect(await fromAt(BEFORE_LAUNCH)).toMatchObject({
      at: LAUNCH.toISOString(),
    });
    expect(await fromAt(LAUNCH)).toBeNull();

    process.env.VERCEL_ENV = "preview";
    expect(await fromAt(DECEMBER)).toBeNull();
    delete process.env.VERCEL_ENV;
    expect(await fromAt(DECEMBER)).toBeNull();
  });
});
