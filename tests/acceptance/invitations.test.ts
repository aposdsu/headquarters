/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for inviting one person and the invitation list, server
// side: the actions, the queued email, the links, the list's states and the
// permission and feature switch. Vitest + PGlite, with the fake Google
// (fake-google.ts) as the only fake. The screens are in invitations.spec.ts and
// invitations.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/invitations.ts  (all behind the `invitations` switch and the
//     permission "invite-and-import-members")
//     inviteMember        "invitations.invite"; { id?: uuid, firstName, lastName,
//                         email, accountTypeId }. Makes the member (with the
//                         account type for the current term), one invitation and
//                         queues the email with queueSideEffect: kind
//                         "invite-email", key `invite-email:<invitation id>`.
//                         An email that belongs to a member, or that already has a
//                         waiting invitation, is refused: invalid-input with
//                         fieldErrors.email (a message naming the member for the
//                         first).
//     resendInvitation    { invitationId }: a new link; the old one stops working;
//                         a new email with a new key.
//     changeInvitationEmail { memberId, email }: saves the corrected address,
//                         clears the bounce mark and sends a new invitation to it.
//   server/invitations.ts
//     listInvitations(db): rows of { id, memberId, name, email, state, sentAt,
//       expiresAt, acceptedAt, bouncedAt }; state is "waiting" | "accepted" |
//       "bouncing" | "expired"; ordered bouncing, expired, waiting, accepted, each
//       newest first.
//     findInvitationByToken(db, token): the invitation while that exact link is
//       current, not expired and not accepted; otherwise null.
//   server/jobs/handlers.ts: handlers["invite-email"], which sends the email
//     through sendEmails. The link in the email is `${BETTER_AUTH_URL}/invite/<token>`.
//   server/db/schema.ts: table `invitations`, with an `accepted_at` column (the
//     tests set it directly, since accepting is a later feature).
//   feature "invitations", covering "/members/invitations", listed before "roster".
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { accountSetting } from "../support/google-accounts.ts";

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
const ENV_KEYS = [
  "APP_SWITCHES",
  "BETTER_AUTH_URL",
  "GOOGLE_SENDING_ACCOUNT",
  "GOOGLE_INTERNAL_CLIENT_ID",
  "GOOGLE_INTERNAL_CLIENT_SECRET",
] as const;

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones. The real
// "invite-email" handler reads Google's settings from the environment and calls
// the global fetch, so both are set here and put back after.
let savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = APP_URL;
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
    // Each =XX is one byte of UTF-8, so a character can span several.
    const bytes = body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, h) =>
        String.fromCharCode(parseInt(h, 16)),
      );
    return Buffer.from(bytes, "latin1").toString("utf8");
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

/** The accept link's token: what follows the app's own address and /invite/. */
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
      .find(Boolean),
    // The accept link's token: whatever follows /invite/ in the app's own address.
    token: tokenAfter(text),
  };
}

const decodeRaw = (body: string | null) =>
  Buffer.from(
    (JSON.parse(body ?? "{}") as { raw: string }).raw,
    "base64url",
  ).toString("utf8");

// --- the world ---------------------------------------------------------------

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const actions = await load("@root/server/actions/invitations.ts");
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
  const plain = await member("Plain", "Member", "plain@example.test");
  const jordan = await member("Jordan", "Lee", "jordan.lee@example.test");

  // The app is called "APO App", and HQ's sending account is connected.
  const changed = await changeChapterSettings(
    db,
    { memberId: admin.id },
    {
      name: "APO",
      contactEmail: "contact@example.test",
      senderName: null,
    },
  );
  expect(changed.ok, JSON.stringify(changed)).toBe(true);
  Object.assign(
    process.env,
    accountSetting("sending", SENDING, "1//0g-refresh-token"),
  );
  // Setting the chapter up wrote audit entries; the tests count only their own.
  await db.delete(s.auditLog);

  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "msg-1", threadId: "t-1" } });
  vi.stubGlobal("fetch", google.fetch);
  const mails = () =>
    google.calls
      .filter((c: any) => c.url === SEND)
      .map((c: any) => parse(decodeRaw(c.body)));

  const input = (extra: Record<string, unknown> = {}) => ({
    firstName: "Liam",
    lastName: "Patel",
    email: "liam.patel@example.test",
    accountTypeId: pnm.id,
    ...extra,
  });
  const as = (m: { id: string }) => ({ memberId: m.id });
  const invite = (extra: Record<string, unknown> = {}, who = inviter) =>
    actions.inviteMember(db, as(who), input(extra));
  const deliver = () => outbox.processOutbox(db, real.handlers);
  const list = async (): Promise<any[]> => lib.listInvitations(db);
  const byName = async (name: string) =>
    (await list()).find((r: any) => r.name === name);
  const members = async () => (await db.select().from(s.members)) as any[];
  const memberByEmail = async (email: string) =>
    (await members()).find(
      (m) => m.email?.toLowerCase() === email.toLowerCase(),
    );
  const outboxRows = async () =>
    (await db.select().from(s.outbox)) as {
      key: string;
      kind: string;
      payload: unknown;
      doneAt: Date | null;
    }[];
  const inviteRows = async () =>
    (await outboxRows()).filter((r: any) => r.kind === "invite-email");
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  const setSwitch = async (state: "off" | "everyone") => {
    await insert(s.featureSwitches, { name: "invitations", state });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };
  const markBounced = (memberId: string, at: Date) =>
    t.client.query("update members set email_bounced_at = $2 where id = $1", [
      memberId,
      at.toISOString(),
    ]);
  const markAccepted = (invitationId: string, at: Date) =>
    t.client.query("update invitations set accepted_at = $2 where id = $1", [
      invitationId,
      at.toISOString(),
    ]);
  const nothingChanged = async (before: { members: number }) => {
    expect(await members()).toHaveLength(before.members);
    expect(await list()).toHaveLength(0);
    expect(await inviteRows()).toHaveLength(0);
    expect(await auditRows()).toHaveLength(0);
  };

  return {
    ...t,
    s,
    clock,
    actions,
    lib,
    real,
    google,
    current,
    pnm,
    admin,
    inviter,
    rosterOnly,
    plain,
    jordan,
    input,
    as,
    invite,
    deliver,
    mails,
    list,
    byName,
    members,
    memberByEmail,
    outboxRows,
    inviteRows,
    auditRows,
    setSwitch,
    markBounced,
    markAccepted,
    nothingChanged,
  };
}

describe("Inviting one person", () => {
  it("Confirm inviting a person by name and email makes a member record with the chosen account type for this term and queues one invitation email through the outbox", async () => {
    const w = await world();
    const before = (await w.members()).length;

    const result = await w.invite();
    expect(result.ok, JSON.stringify(result)).toBe(true);

    const liam = await w.memberByEmail("liam.patel@example.test");
    expect(liam).toMatchObject({ firstName: "Liam", lastName: "Patel" });
    expect(await w.members()).toHaveLength(before + 1);
    const types = await w.db
      .select()
      .from(w.s.memberAccountTypes)
      .where(eq(w.s.memberAccountTypes.memberId, liam.id));
    expect(types).toHaveLength(1);
    expect(types[0]).toMatchObject({
      termId: w.current.id,
      accountTypeId: w.pnm.id,
    });

    const rows = await w.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      memberId: liam.id,
      name: "Liam Patel",
      email: "liam.patel@example.test",
      state: "going-out",
    });

    // Queued, not sent: HQ never calls Gmail from the request.
    const queued = await w.inviteRows();
    expect(queued).toHaveLength(1);
    // Made from the invitation's id, so a retried action queues it once.
    expect(queued[0]!.key).toMatch(
      new RegExp(`^invite-email:${rows[0].id}(:.+)?$`),
    );
    expect(queued[0]!.doneAt).toBeNull();
    // The queued row points at records; it doesn't copy the address.
    expect(JSON.stringify(queued[0]!.payload)).not.toContain("liam.patel");
    expect(w.google.calls.filter((c: any) => c.url === SEND)).toHaveLength(0);

    // One audit entry, naming the member and never the address or a link.
    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "invitations.invite",
      actorMemberId: w.inviter.id,
      recordName: "Liam Patel",
    });
    expect(JSON.stringify(audit[0])).not.toContain("liam.patel@");
  });

  it("Confirm the queued email is sent once from the app's name at the sending address, with the subject Join APO App, the inviter's name and the accept link", async () => {
    const w = await world();
    await w.invite();

    const result = await w.deliver();
    expect(result).toMatchObject({ failed: 0 });
    const [mail, ...rest] = w.mails();
    expect(rest).toHaveLength(0);
    expect(mail.to).toBe("liam.patel@example.test");
    expect(mail.h.subject).toBe("Join APO App");
    expect(mail.h.from).toContain(SENDING);
    expect(mail.h.from).toContain("APO App");
    expect(mail.text).toContain("Priya Raman");
    expect(mail.token, "the email holds an accept link").toBeTruthy();
    expect(mail.text).toContain(`${APP_URL}/invite/${mail.token}`);

    // Delivered again, nothing more is sent.
    await w.deliver();
    expect(w.mails()).toHaveLength(1);
    expect((await w.inviteRows())[0]!.doneAt).not.toBeNull();
  });

  it("Confirm submitting the same invitation twice makes one member, one invitation and one email", async () => {
    const w = await world();
    const id = "7d3f1b52-6c1e-4a53-9c1d-0d4c3a8e2f10";
    const before = (await w.members()).length;
    expect((await w.invite({ id })).ok).toBe(true);
    expect((await w.invite({ id })).ok).toBe(true);

    expect(await w.members()).toHaveLength(before + 1);
    expect(await w.list()).toHaveLength(1);
    expect(await w.inviteRows()).toHaveLength(1);
    expect(await w.auditRows()).toHaveLength(1);
    await w.deliver();
    expect(w.mails()).toHaveLength(1);
  });

  it("Confirm a name or email that is missing or isn't an email address is refused with an error for that field, and nothing is made", async () => {
    const w = await world();
    const before = (await w.members()).length;
    for (const [bad, field] of [
      [{ firstName: "  " }, "firstName"],
      [{ lastName: "" }, "lastName"],
      [{ email: "" }, "email"],
      [{ email: "not an email" }, "email"],
    ] as const) {
      const r = await w.invite(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(Object.keys(r.fieldErrors), JSON.stringify(bad)).toContain(field);
    }
    await w.nothingChanged({ members: before });
  });
});

describe("Who may invite", () => {
  it("Confirm a member without the permission is refused when they try to invite, resend or change an email, and nothing changes", async () => {
    const w = await world();
    const before = (await w.members()).length;
    for (const who of [w.plain, w.rosterOnly]) {
      expect(await w.invite({}, who), who.id).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.actions.inviteMember(w.db, null, w.input())).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    await w.nothingChanged({ members: before });

    // The other two actions are refused the same way, on a real invitation.
    await w.invite();
    const [row] = await w.list();
    const queuedBefore = (await w.inviteRows()).length;
    const auditBefore = (await w.auditRows()).length;
    expect(
      await w.actions.resendInvitation(w.db, w.as(w.plain), {
        invitationId: row.id,
      }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(
      await w.actions.changeInvitationEmail(w.db, w.as(w.rosterOnly), {
        memberId: row.memberId,
        email: "other@example.test",
      }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect((await w.list())[0].email).toBe("liam.patel@example.test");
    expect(await w.inviteRows()).toHaveLength(queuedBefore);
    expect(await w.auditRows()).toHaveLength(auditBefore);
  });

  it("Confirm an admin and an officer who holds only the invite permission can invite", async () => {
    const w = await world();
    expect((await w.invite({}, w.inviter)).ok).toBe(true);
    expect((await w.invite({ email: "second@example.test" }, w.admin)).ok).toBe(
      true,
    );
  });
});

describe("An email that already belongs to someone", () => {
  it("Confirm inviting an email that belongs to a member is refused with a message naming that member, whatever the letter case, and nothing changes", async () => {
    const w = await world();
    const before = (await w.members()).length;
    for (const email of [
      "jordan.lee@example.test",
      " Jordan.Lee@Example.test ",
    ]) {
      const r = await w.invite({ firstName: "Jo", lastName: "Dup", email });
      expect(r, email).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors.email.join(" "), email).toContain("Jordan Lee");
    }
    await w.nothingChanged({ members: before });
  });

  it("Confirm inviting an email that already has a waiting invitation is refused, and the first invitation stays as it was", async () => {
    const w = await world();
    await w.invite();
    const before = (await w.members()).length;
    const queued = (await w.inviteRows()).length;

    const r = await w.invite({ firstName: "Other", lastName: "Name" });
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(r.fieldErrors.email).toHaveLength(1);
    expect(await w.members()).toHaveLength(before);
    expect(await w.list()).toHaveLength(1);
    expect(await w.inviteRows()).toHaveLength(queued);
  });

  it("Confirm correcting an invitation's email to one that belongs to another member is refused, and the first address and its bounce mark stay", async () => {
    const w = await world();
    await w.invite();
    const row = (await w.list())[0];
    await w.markBounced(row.memberId, PINNED);

    const r = await w.actions.changeInvitationEmail(w.db, w.as(w.inviter), {
      memberId: row.memberId,
      email: "jordan.lee@example.test",
    });
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(r.fieldErrors.email.join(" ")).toContain("Jordan Lee");
    const after = (await w.list())[0];
    expect(after.email).toBe("liam.patel@example.test");
    expect(after.state).toBe("bouncing");
    expect(await w.inviteRows()).toHaveLength(1);
  });
});

describe("The invitation list", () => {
  it("Confirm each invitation shows its state, waiting, accepted, bouncing or expired, and when it was sent, in the order bouncing, expired, waiting and accepted, newest first", async () => {
    const w = await world();
    const person = (first: string, email: string) => ({
      firstName: first,
      lastName: "Test",
      email,
    });
    // Sent now: two will be accepted/left to expire later.
    await w.invite(person("Ann", "ann@example.test"));
    await w.invite(person("Cy", "cy@example.test"));
    await w.deliver();

    // A month later: Ann has accepted, Cy's link has run out, and three more go out.
    const later = new Date(PINNED.getTime() + 30 * DAY);
    w.clock.pinClock(later);
    await w.invite(person("Bo", "bo@example.test"));
    await w.invite(person("Di", "di@example.test"));
    await w.deliver();
    w.clock.pinClock(new Date(later.getTime() + 60_000));
    await w.invite(person("Ed", "ed@example.test"));
    await w.deliver();
    const ann = (await w.byName("Ann Test"))!;
    const bo = (await w.byName("Bo Test"))!;
    await w.markAccepted(ann.id, later);
    await w.markBounced(bo.memberId, new Date(later.getTime() + 5_000));

    const rows = await w.list();
    expect(rows.map((r: any) => [r.name, r.state])).toEqual([
      ["Bo Test", "bouncing"],
      ["Cy Test", "expired"],
      ["Ed Test", "waiting"],
      ["Di Test", "waiting"],
      ["Ann Test", "accepted"],
    ]);

    const at = (name: string) => rows.find((r: any) => r.name === name)!;
    expect(new Date(at("Cy Test").sentAt)).toEqual(PINNED);
    expect(new Date(at("Di Test").sentAt)).toEqual(later);
    expect(new Date(at("Ed Test").sentAt)).toEqual(
      new Date(later.getTime() + 60_000),
    );
    expect(new Date(at("Bo Test").bouncedAt)).toEqual(
      new Date(later.getTime() + 5_000),
    );
    expect(new Date(at("Ann Test").acceptedAt)).toEqual(later);
    for (const r of rows) {
      expect(new Date(r.expiresAt).getTime(), r.name).toBeGreaterThan(
        new Date(r.sentAt).getTime(),
      );
      expect(r.email).toMatch(/@example\.test$/);
      expect(typeof r.id).toBe("string");
      expect(typeof r.memberId).toBe("string");
    }
    // Cy's link ran out before the later date; Ed's hasn't.
    expect(new Date(at("Cy Test").expiresAt).getTime()).toBeLessThan(
      later.getTime(),
    );
    expect(new Date(at("Ed Test").expiresAt).getTime()).toBeGreaterThan(
      later.getTime(),
    );
  });

  it("Confirm members who were never invited aren't in the list", async () => {
    const w = await world();
    expect(await w.list()).toHaveLength(0);
    await w.invite();
    expect((await w.list()).map((r: any) => r.name)).toEqual(["Liam Patel"]);
  });
});

describe("An invitation whose email bounced", () => {
  it("Confirm correcting the email saves it, clears the bounce mark, sends a new invitation to the new address, and the first link stops working", async () => {
    const w = await world();
    await w.invite();
    await w.deliver();
    const first = w.mails()[0]!;
    const row = (await w.list())[0];
    expect(await w.lib.findInvitationByToken(w.db, first.token)).toBeTruthy();

    await w.markBounced(row.memberId, new Date(PINNED.getTime() + 60_000));
    expect((await w.list())[0]).toMatchObject({ state: "bouncing" });

    const fixed = await w.actions.changeInvitationEmail(w.db, w.as(w.inviter), {
      memberId: row.memberId,
      email: "liam.fixed@example.test",
    });
    expect(fixed.ok, JSON.stringify(fixed)).toBe(true);
    // The new one goes, so it's listed as sent.
    await w.deliver();

    const after = (await w.list())[0];
    expect(after).toMatchObject({
      memberId: row.memberId,
      email: "liam.fixed@example.test",
      state: "waiting",
    });
    expect(after.bouncedAt ?? null).toBeNull();
    expect(
      (await w.memberByEmail("liam.fixed@example.test")).emailBouncedAt,
    ).toBeNull();
    expect(await w.list()).toHaveLength(1);

    // A new invitation was queued and sent to the corrected address.
    expect(await w.inviteRows()).toHaveLength(2);
    expect(new Set((await w.inviteRows()).map((r: any) => r.key)).size).toBe(2);
    const mails = w.mails();
    expect(mails).toHaveLength(2);
    expect(mails[1]!.to).toBe("liam.fixed@example.test");
    expect(mails[1]!.h.subject).toBe("Join APO App");
    expect(mails[1]!.token).toBeTruthy();
    expect(mails[1]!.token).not.toBe(first.token);
    expect(
      await w.lib.findInvitationByToken(w.db, mails[1]!.token),
    ).toBeTruthy();
    expect(await w.lib.findInvitationByToken(w.db, first.token)).toBeNull();

    const audit = (await w.auditRows()).filter(
      (a: any) => a.action !== "invitations.invite",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ recordName: "Liam Patel" });
    expect(JSON.stringify(audit[0])).not.toContain("liam.fixed@");
  });

  it("Confirm a corrected address that isn't an email, or a member who doesn't exist, is refused and nothing is sent", async () => {
    const w = await world();
    await w.invite();
    const row = (await w.list())[0];
    await w.markBounced(row.memberId, PINNED);
    const queued = (await w.inviteRows()).length;

    expect(
      await w.actions.changeInvitationEmail(w.db, w.as(w.inviter), {
        memberId: row.memberId,
        email: "not an email",
      }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(
      await w.actions.changeInvitationEmail(w.db, w.as(w.inviter), {
        memberId: "7d3f1b52-6c1e-4a53-9c1d-0d4c3a8e2f11",
        email: "nobody@example.test",
      }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect((await w.list())[0]).toMatchObject({
      email: "liam.patel@example.test",
      state: "bouncing",
    });
    expect(await w.inviteRows()).toHaveLength(queued);
  });
});

describe("Resending an invitation", () => {
  it("Confirm resending sends a new link to the same address, the old link stops working, and the list still has one row for the person", async () => {
    const w = await world();
    await w.invite();
    await w.deliver();
    const first = w.mails()[0]!;
    const row = (await w.list())[0];

    const resent = await w.actions.resendInvitation(w.db, w.as(w.inviter), {
      invitationId: row.id,
    });
    expect(resent.ok, JSON.stringify(resent)).toBe(true);
    expect(await w.list()).toHaveLength(1);

    const queued = await w.inviteRows();
    expect(queued).toHaveLength(2);
    expect(new Set(queued.map((r: any) => r.key)).size, "a new key").toBe(2);
    await w.deliver();
    const mails = w.mails();
    expect(mails).toHaveLength(2);
    expect(mails[1]!.to).toBe("liam.patel@example.test");
    expect(mails[1]!.h.subject).toBe("Join APO App");
    expect(mails[1]!.token).toBeTruthy();
    expect(mails[1]!.token).not.toBe(first.token);

    expect(
      await w.lib.findInvitationByToken(w.db, mails[1]!.token),
    ).toBeTruthy();
    expect(await w.lib.findInvitationByToken(w.db, first.token)).toBeNull();

    const audit = (await w.auditRows()).filter(
      (a: any) => a.action !== "invitations.invite",
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toContain(mails[1]!.token);
  });

  it("Confirm resending an expired invitation makes it waiting again with a working link", async () => {
    const w = await world();
    await w.invite();
    await w.deliver();
    const first = w.mails()[0]!;

    const later = new Date(PINNED.getTime() + 30 * DAY);
    w.clock.pinClock(later);
    expect((await w.list())[0]).toMatchObject({ state: "expired" });
    expect(await w.lib.findInvitationByToken(w.db, first.token)).toBeNull();

    const row = (await w.list())[0];
    const resent = await w.actions.resendInvitation(w.db, w.as(w.inviter), {
      invitationId: row.id,
    });
    expect(resent.ok).toBe(true);
    await w.deliver();
    const second = w.mails()[1]!;
    expect((await w.list())[0]).toMatchObject({ state: "waiting" });
    expect(new Date((await w.list())[0].sentAt)).toEqual(later);
    expect(await w.lib.findInvitationByToken(w.db, second.token)).toBeTruthy();
  });

  it("Confirm resending an invitation that doesn't exist is answered not found and sends nothing", async () => {
    const w = await world();
    expect(
      await w.actions.resendInvitation(w.db, w.as(w.inviter), {
        invitationId: "7d3f1b52-6c1e-4a53-9c1d-0d4c3a8e2f12",
      }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.inviteRows()).toHaveLength(0);
    expect(await w.auditRows()).toHaveLength(0);
  });
});

describe("The invitation link", () => {
  it("Confirm the link works until it expires or is accepted, and a link that was never issued doesn't work", async () => {
    const w = await world();
    await w.invite();
    await w.deliver();
    const { token } = w.mails()[0]!;
    const row = (await w.list())[0];

    const found = await w.lib.findInvitationByToken(w.db, token);
    expect(found).toBeTruthy();
    expect(await w.lib.findInvitationByToken(w.db, `${token}x`)).toBeNull();
    expect(await w.lib.findInvitationByToken(w.db, "")).toBeNull();

    // A day later it still works; after the link's whole life it doesn't.
    w.clock.pinClock(new Date(PINNED.getTime() + DAY));
    expect(await w.lib.findInvitationByToken(w.db, token)).toBeTruthy();
    w.clock.pinClock(new Date(new Date(row.expiresAt).getTime() + 1_000));
    expect(await w.lib.findInvitationByToken(w.db, token)).toBeNull();

    // Accepted ones don't open again either, even before they would expire.
    w.clock.pinClock(PINNED);
    expect(await w.lib.findInvitationByToken(w.db, token)).toBeTruthy();
    await w.markAccepted(row.id, PINNED);
    expect(await w.lib.findInvitationByToken(w.db, token)).toBeNull();
  });
});

describe("The invitations feature switch", () => {
  it("Confirm the invitations feature covers the invitation list's address and is listed before the roster's, so the more specific address wins", async () => {
    const list = await load("@root/server/features/list.ts");
    const names = list.FEATURES.map((f: any) => f.name);
    expect(names).toContain("invitations");
    expect(names.indexOf("invitations")).toBeLessThan(names.indexOf("roster"));
    expect(
      list.FEATURES.find((f: any) => f.name === "invitations").paths,
    ).toContain("/members/invitations");
    expect(list.featureForPath("/members/invitations")).toBe("invitations");
    expect(list.featureForPath("/members/invitations/extra")).toBe(
      "invitations",
    );
    expect(list.featureForPath("/members")).toBe("roster");
    expect(list.featureForPath("/members/new")).toBe("roster");
  });

  it("Confirm every invitation action answers not found while the switch is off, even for an admin, and changes nothing", async () => {
    const w = await world();
    await w.invite();
    const row = (await w.list())[0];
    const members = (await w.members()).length;
    const queued = (await w.inviteRows()).length;
    const audit = (await w.auditRows()).length;

    await w.setSwitch("off");
    for (const who of [w.inviter, w.admin]) {
      expect(
        await w.invite({ email: "another@example.test" }, who),
        "invite",
      ).toMatchObject({ ok: false, error: "not-found" });
      expect(
        await w.actions.resendInvitation(w.db, w.as(who), {
          invitationId: row.id,
        }),
        "resend",
      ).toMatchObject({ ok: false, error: "not-found" });
      expect(
        await w.actions.changeInvitationEmail(w.db, w.as(who), {
          memberId: row.memberId,
          email: "another@example.test",
        }),
        "change email",
      ).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(await w.members()).toHaveLength(members);
    expect(await w.inviteRows()).toHaveLength(queued);
    expect(await w.auditRows()).toHaveLength(audit);
    expect((await w.list())[0].email).toBe("liam.patel@example.test");
  });

  it("Confirm switching it back on lets the same officer invite again", async () => {
    const w = await world();
    await w.setSwitch("off");
    expect((await w.invite()).error).toBe("not-found");
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "everyone" })
      .where(eq(w.s.featureSwitches.name, "invitations"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect((await w.invite()).ok).toBe(true);
  });
});

type World = Awaited<ReturnType<typeof world>>;

// The two sentences may sit on one line or two, as other permission refusals do.
const ONLY_THEY_CAN = expect.stringMatching(
  /^Only someone who can change permissions can change Liam's email, because Liam will be able to change them\.\s+Ask an admin to do it\.$/,
);
const MOVED = "invitation-moved";
const movedRows = async (w: World) =>
  (await w.outboxRows()).filter((r: any) => r.kind === MOVED);
const insertRow = async (w: World, table: unknown, values: any) =>
  ((await w.db.insert(table).values(values).returning()) as any[])[0] as {
    id: string;
  };
/** Gives a member a role holding this permission, for this term. */
async function grantIn(
  w: World,
  memberId: string,
  permission: string,
  termId: string,
) {
  const role = await insertRow(w, w.s.roles, {
    name: `${permission} ${memberId} ${termId}`,
  });
  await insertRow(w, w.s.rolePermissions, { roleId: role.id, permission });
  await insertRow(w, w.s.grants, { roleId: role.id, termId, memberId });
}
const termNamed = async (w: World, name: string) => {
  const found = ((await w.db.select().from(w.s.terms)) as any[]).find(
    (t) => t.name === name,
  );
  return (
    found ??
    (await insertRow(w, w.s.terms, {
      name,
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: false,
    }))
  );
};
/** The two ways an officer corrects the address of someone with no account. */
const corrections = [
  [
    "from the invitation list",
    (w: World, actor: { id: string }, memberId: string, address: string) =>
      w.actions.changeInvitationEmail(w.db, w.as(actor), {
        memberId,
        email: address,
      }),
  ],
  [
    "from the Membership table",
    async (
      w: World,
      actor: { id: string },
      memberId: string,
      address: string,
    ) => {
      const { changeMemberEmail } = await load(
        "@root/server/actions/members.ts",
      );
      return changeMemberEmail(w.db, w.as(actor), {
        memberId,
        email: address,
      });
    },
  ],
] as const;

/** An invited person, and an officer who may correct addresses both ways. */
async function invitedAndEditor() {
  const w = await world();
  expect((await w.invite()).ok).toBe(true);
  const liam = await w.memberByEmail("liam.patel@example.test");
  await grantIn(w, w.inviter.id, "edit-member-details", w.current.id);
  return { w, liam };
}

describe("Correcting the email of someone who can change permissions and has no account yet", () => {
  for (const [where, correct] of corrections) {
    for (const term of ["Spring 2027", "Fall 2027"]) {
      it(`Confirm ${where}, only someone who can change permissions may correct it when they can change them in ${term}`, async () => {
        const { w, liam } = await invitedAndEditor();
        await grantIn(
          w,
          liam.id,
          "change-permissions",
          (await termNamed(w, term)).id,
        );
        const queued = (await w.inviteRows()).length;

        const r = await correct(w, w.inviter, liam.id, "new@example.test");
        expect(r).toMatchObject({ ok: false, error: "invalid-input" });
        expect(r.fieldErrors.email).toEqual([ONLY_THEY_CAN]);
        expect(await w.memberByEmail("new@example.test")).toBeUndefined();
        expect(await w.inviteRows()).toHaveLength(queued);
        expect(await movedRows(w)).toHaveLength(0);

        const allowed = await correct(w, w.admin, liam.id, "new@example.test");
        expect(allowed.ok, JSON.stringify(allowed)).toBe(true);
        expect((await w.memberByEmail("new@example.test")).id).toBe(liam.id);
      });
    }

    it(`Confirm ${where}, a permission to change permissions that ended with a past term stops nobody`, async () => {
      const { w, liam } = await invitedAndEditor();
      await grantIn(
        w,
        liam.id,
        "change-permissions",
        (await termNamed(w, "Fall 2026")).id,
      );
      const r = await correct(w, w.inviter, liam.id, "new@example.test");
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
  }
});

describe("Telling the old address that an invitation has moved", () => {
  for (const [where, correct] of corrections) {
    it(`Confirm moving a sent invitation ${where} emails the old address the new one masked, and says the old link no longer works`, async () => {
      const { w, liam } = await invitedAndEditor();
      await w.deliver();

      const r = await correct(w, w.inviter, liam.id, "moved@example.test");
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const rows = await movedRows(w);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload).toMatchObject({
        memberId: liam.id,
        sendId: expect.any(String),
        byMemberId: w.inviter.id,
        oldEmail: "liam.patel@example.test",
        newEmail: "moved@example.test",
      });

      await w.deliver();
      const notices = w
        .mails()
        .filter(
          (m: any) =>
            m.h.subject === "Your APO App invitation is going to a new address",
        );
      expect(notices).toHaveLength(1);
      expect(notices[0]!.to).toBe("liam.patel@example.test");
      const text = notices[0]!.text.replace(/\s+/g, " ");
      expect(text).toMatch(
        /Priya Raman changed where your invitation to join APO App goes\. It now goes to \S*•+\S*@example\.test, and the link sent to this address no longer works\./,
      );
      expect(text).toContain("If you didn't expect this, talk to an officer.");
      expect(text).toContain(
        "This goes to your old address so a change you didn't ask for doesn't go unnoticed.",
      );
      expect(text).not.toContain("moved@example.test");
    });

    it(`Confirm moving an invitation ${where} tells nobody when it hasn't gone out, was bouncing or keeps the same address`, async () => {
      const { w, liam } = await invitedAndEditor();
      const move = async (address: string) => {
        const r = await correct(w, w.inviter, liam.id, address);
        expect(r.ok, JSON.stringify(r)).toBe(true);
      };
      // Not sent yet.
      await move("second@example.test");
      expect(await movedRows(w)).toHaveLength(0);

      await w.deliver();
      // The same address again.
      await move("second@example.test");
      expect(await movedRows(w)).toHaveLength(0);

      await w.deliver();
      await w.markBounced(liam.id, PINNED);
      await move("third@example.test");
      expect(await movedRows(w)).toHaveLength(0);
    });
  }

  it("Confirm adding the first address for someone who had none tells nobody", async () => {
    const w = await world();
    await grantIn(w, w.inviter.id, "edit-member-details", w.current.id);
    const nameless = await insertRow(w, w.s.members, {
      firstName: "Nia",
      lastName: "Park",
      email: null,
    });
    const r = await corrections[1][1](
      w,
      w.inviter,
      nameless.id,
      "nia@example.test",
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await movedRows(w)).toHaveLength(0);
  });
});

const MOVED_SUBJECT = "Your APO App invitation is going to a new address";
const noticesTo = (w: World) =>
  w
    .mails()
    .filter((m: any) => m.h.subject === MOVED_SUBJECT)
    .map((m: any) => m.to);
const moveFromTable = async (w: World, memberId: string, address: string) => {
  const r = await corrections[1][1](w, w.inviter, memberId, address);
  expect(r.ok, JSON.stringify(r)).toBe(true);
};

describe("Which old addresses an invitation had reached", () => {
  it("Confirm an address that was sent the invitation is told it moved, even with another copy still waiting to go out", async () => {
    const { w, liam } = await invitedAndEditor();
    await w.deliver();
    const r = await w.actions.resendInvitation(w.db, w.as(w.inviter), {
      invitationId: (await w.list())[0].id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    await moveFromTable(w, liam.id, "moved@example.test");
    await w.deliver();
    expect(noticesTo(w)).toEqual(["liam.patel@example.test"]);
  });

  it("Confirm an address the invitation moved to and hasn't gone out to yet isn't told when it moves on", async () => {
    const { w, liam } = await invitedAndEditor();
    await w.deliver();
    await moveFromTable(w, liam.id, "second@example.test");
    await moveFromTable(w, liam.id, "third@example.test");
    await w.deliver();
    expect(noticesTo(w)).toEqual(["liam.patel@example.test"]);
  });

  it("Confirm correcting an address while invitations are off stops a link that has gone out, sends no new one and still tells the old address", async () => {
    const { w, liam } = await invitedAndEditor();
    await w.deliver();
    const sent = w.mails()[0]!.token!;
    await w.setSwitch("off");
    expect(await w.lib.findInvitationByToken(w.db, sent)).not.toBeNull();
    const queued = (await w.inviteRows()).length;

    await moveFromTable(w, liam.id, "moved@example.test");

    expect(await w.lib.findInvitationByToken(w.db, sent)).toBeNull();
    expect(await w.inviteRows()).toHaveLength(queued);
    await w.deliver();
    expect(noticesTo(w)).toEqual(["liam.patel@example.test"]);
  });

  it("Confirm correcting an address while invitations are off tells nobody when the invitation never went out", async () => {
    const { w, liam } = await invitedAndEditor();
    await w.setSwitch("off");
    await moveFromTable(w, liam.id, "moved@example.test");
    expect(await movedRows(w)).toHaveLength(0);
  });

  it("Confirm correcting an address while invitations are off keeps the link of an email still waiting, which goes to the corrected address", async () => {
    const { w, liam } = await invitedAndEditor();
    await w.setSwitch("off");
    await moveFromTable(w, liam.id, "moved@example.test");
    await w.deliver();

    expect(w.mails().map((m: any) => m.to)).toEqual(["moved@example.test"]);
    expect(
      await w.lib.findInvitationByToken(w.db, w.mails()[0]!.token!),
    ).not.toBeNull();
  });
});

describe("Before an invitation is accepted", () => {
  it("Confirm someone who hasn't accepted gets the invitation by email but no notice, which waits for them in HQ", async () => {
    const w = await world();
    await w.invite();
    const liam = (await w.memberByEmail("liam.patel@example.test"))!;
    const { sendNotification } = await load(
      "@root/server/notifications/send.ts",
    );
    const moved = (key: string) =>
      sendNotification(w.db, {
        key,
        memberId: liam.id,
        category: "events",
        kind: "event-moved",
        icon: "clock",
        text: [{ text: "Beach cleanup is now at De Anza Cove." }],
        href: "/events",
        email: { subject: "Beach cleanup moved" },
      });
    const noticeEmails = async () =>
      (await w.outboxRows()).filter(
        (r: any) => r.kind === "notification-email",
      );

    await moved("before-accepting");
    expect(await noticeEmails()).toEqual([]);
    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.mails().map((m: any) => [m.to, m.h.subject])).toEqual([
      ["liam.patel@example.test", "Join APO App"],
    ]);

    const { listNotifications } = await load(
      "@root/server/notifications/read.ts",
    );
    const { NO_FILTERS } = await load("@root/server/notifications/model.ts");
    const { items } = await listNotifications(w.db, liam.id, {
      filters: NO_FILTERS,
      timeZone: "America/Los_Angeles",
    });
    expect(items).toHaveLength(1);

    // Once accepted, the same notice is emailed too.
    await acceptInvitation(w.db, liam);
    await moved("after-accepting");
    expect(await noticeEmails()).toHaveLength(1);
  });
});
