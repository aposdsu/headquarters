/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for changing a member's sign-in email, server side: a
// member's own request, the link that confirms it, an officer's request for a
// member, and the emails, audit entries and refusals around them. Vitest +
// PGlite. The screens are in sign-in-email-change.spec.ts and
// sign-in-email-change.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/email-change.ts
//     EMAIL_CHANGE_DAYS = 7 (a link works 7 days).
//     getPendingEmailChange(db, memberId) -> { email, sentAt: Date,
//       expiresAt: Date, requestedByMemberId: string } | null: the change
//       waiting to be confirmed.
//     Outbox kinds, each with a handler in server/jobs/handlers.ts:
//       "email-change-confirm" (to the NEW address; the payload holds `url`,
//       `${BETTER_AUTH_URL}/confirm-email/<token>`), "email-change-notice" (to
//       the OLD address at once, only when an officer asked) and
//       "email-changed" (to the OLD address once the link is opened).
//     sendConfirmEmail(send), sendNoticeEmail(send), sendChangedEmail(send):
//       the handlers for those kinds, each passing its email to `send`.
//   server/actions/email-change.ts
//     requestEmailChange(db, actor, { email, password }), "account.request-email-change":
//       the actor's own account. Refusals are invalid-input with
//       fieldErrors.email or fieldErrors.password (each a list of one message).
//       Success queues "email-change-confirm" only; nothing else changes.
//     resendEmailChange(db, actor, { memberId }), "account.resend-email-change",
//     cancelEmailChange(db, actor, { memberId }), "account.cancel-email-change":
//       the member themselves, or an officer with "force-a-password-reset"
//       while the "force-password-reset" switch is on for them.
//     confirmEmailChange(db, token) -> { ok: true, data: { email, byOfficer,
//       googleDisconnected } } or { ok: false, error: "expired" } (unknown,
//       expired after 7 days, or already used). One audit entry
//       "account.confirm-email-change" for the member, with no address in it.
//   server/actions/members.ts changeMemberEmail(db, actor, { memberId, email }):
//     for a member WITH an account it starts a waiting change (permission
//     "force-a-password-reset", switch "force-password-reset"; not-found with
//     the switch off) and queues "email-change-confirm" to the new address and
//     "email-change-notice" to the old one; for a member without an account it
//     still saves at once (permission "edit-member-details").
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const FORCE = "force-a-password-reset";
const NOW = new Date("2027-02-10T20:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const MSG = {
  invalid: "Enter an email address, like name@example.com.",
  sameOwn: "That's already your email.",
  sameTheirs: "That's already their email.",
  taken: "Another HQ account uses that address.",
  password: "That's not your password.",
  google: "To change it, disconnect Google sign-in first.",
};

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = ORIGIN;
});

type Opened = { db: any; client: any; close: () => Promise<void> };
const open: Opened[] = [];
afterEach(async () => {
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

let nextIp = 10;
const freshIp = () => `198.51.100.${nextIp++}`;

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAuth } = await load("@root/server/auth.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const members = await load("@root/server/actions/members.ts");
  const ec = await load("@root/server/actions/email-change.ts");
  const lib = await load("@root/server/email-change.ts");
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const auth = createAuth(db);

  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await insert(s.featureSwitches, {
    name: "force-password-reset",
    state: "everyone",
  });
  await insert(s.featureSwitches, { name: "roster", state: "everyone" });

  let n = 0;
  const member = async (lastName = `Rivera${++n}`) => {
    const email = `member${++n}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: `Pat ${lastName}`,
    });
    const m = await insert(s.members, {
      firstName: "Pat",
      lastName,
      email,
      accountId,
    });
    return { id: m.id, accountId, email, lastName };
  };
  /** A member with no sign-in yet. */
  const noAccount = async () => {
    const email = `invited${++n}@example.test`;
    const m = await insert(s.members, {
      firstName: "Ivy",
      lastName: `Invited${n}`,
      email,
    });
    return { id: m.id, email };
  };
  const grantOnly = async (...permissions: string[]) => {
    const m = await member();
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
  const connectGoogle = (m: { accountId: string }) =>
    insert(s.signInMethods, {
      id: `g-${m.accountId}`,
      accountId: `google-${m.accountId}`,
      providerId: "google",
      userId: m.accountId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  const googleRows = async (m: { accountId: string }) =>
    (await db.select().from(s.signInMethods)).filter(
      (r: any) => r.userId === m.accountId && r.providerId === "google",
    );
  const switchOff = async () => {
    await t.client.query(
      "update feature_switch set state = 'off' where name = 'force-password-reset'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  const signIn = (email: string, password: string) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": freshIp(),
        },
        body: JSON.stringify({ email, password }),
      }),
    ) as Promise<Response>;

  const outbox = async (kind: string) =>
    ((await db.select().from(s.outbox)) as any[]).filter(
      (r) => r.kind === kind,
    );
  /** The outbox rows of a kind that mention any of these values. */
  const rowsFor = async (kind: string, ...needles: string[]) =>
    (await outbox(kind)).filter((r) => {
      const text = JSON.stringify(r.payload);
      return needles.some((x) => text.includes(x));
    });
  const tokenOf = (row: any) => {
    const text = JSON.stringify(row.payload).replace(/\\\//g, "/");
    const m = /\/confirm-email\/([^"\s\\?#]+)/.exec(text);
    expect(m, `a /confirm-email/<token> link in ${text}`).toBeTruthy();
    return m![1]!;
  };
  /** Tokens of the confirm emails queued for this member, oldest first. */
  const tokens = async (m: { accountId: string; id: string }) =>
    (await rowsFor("email-change-confirm", m.accountId, m.id)).map(tokenOf);
  const auditRows = async (action?: string) =>
    ((await db.select().from(s.auditLog)) as any[]).filter(
      (r) => !action || r.action === action,
    );
  /** The one email a queued row sends, read off its handler without sending. */
  const emailOf = async (row: any) => {
    const handler = {
      "email-change-confirm": lib.sendConfirmEmail,
      "email-change-notice": lib.sendNoticeEmail,
      "email-changed": lib.sendChangedEmail,
    }[row.kind as string];
    const sent: any[] = [];
    await handler(async ({ emails }: any) => {
      sent.push(...emails);
    })({ payload: row.payload, db, step: (_: string, fn: any) => fn() });
    expect(sent).toHaveLength(1);
    return sent[0] as { text: string; footer: string };
  };
  /** The app's name, as the emails say it. */
  const appName = async () => {
    const cs = await load("@root/server/chapter-settings.ts");
    return cs.appName(await cs.getChapterSettings(db)) as string;
  };
  const accountEmail = async (id: string) =>
    (await db.select().from(s.accounts)).find((a: any) => a.id === id).email;
  const memberEmail = async (id: string) =>
    (await db.select().from(s.members)).find((a: any) => a.id === id).email;

  return {
    ...t,
    s,
    members,
    ec,
    lib,
    clock,
    insert,
    member,
    noAccount,
    grantOnly,
    connectGoogle,
    googleRows,
    switchOff,
    signIn,
    outbox,
    rowsFor,
    tokenOf,
    tokens,
    auditRows,
    emailOf,
    appName,
    accountEmail,
    memberEmail,
    as: (m: { id: string }) => ({ memberId: m.id }),
    request: (m: { id: string }, email: string, password = PASSWORD) =>
      ec.requestEmailChange(db, { memberId: m.id }, { email, password }),
    confirm: (token: string) => ec.confirmEmailChange(db, token),
    officerChange: (o: { id: string }, memberId: string, email: string) =>
      members.changeMemberEmail(db, { memberId: o.id }, { memberId, email }),
  };
}

const NEW = "new.address@example.test";
const OLD_ADDRESS_FOOTER =
  "This goes to your old address so a change you didn't ask for doesn't go unnoticed.";

describe("A member changes their own sign-in email", () => {
  it("Confirm sending the change queues one link to the new address, shows it as waiting for 7 days, and changes nothing else", async () => {
    const w = await world();
    const m = await w.member();
    const r = await w.request(m, NEW);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const rows = await w.rowsFor(
      "email-change-confirm",
      m.accountId,
      m.id,
      NEW,
    );
    expect(rows).toHaveLength(1);
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    for (const kind of [
      "email-change-confirm",
      "email-change-notice",
      "email-changed",
    ]) {
      expect(Object.keys(handlers)).toContain(kind);
    }
    expect(JSON.stringify(rows[0].payload)).toContain(NEW);
    expect(w.tokenOf(rows[0]).length).toBeGreaterThan(8);
    // Only the member's own change: the old address isn't told at once.
    expect(await w.outbox("email-change-notice")).toHaveLength(0);

    expect(w.lib.EMAIL_CHANGE_DAYS).toBe(7);
    const pending = await w.lib.getPendingEmailChange(w.db, m.id);
    expect(pending).toMatchObject({ email: NEW, requestedByMemberId: m.id });
    expect(pending.expiresAt.getTime() - pending.sentAt.getTime()).toBe(
      7 * DAY,
    );

    expect(await w.accountEmail(m.accountId)).toBe(m.email);
    expect(await w.memberEmail(m.id)).toBe(m.email);
    expect((await w.signIn(m.email, PASSWORD)).status).toBe(200);
    expect((await w.signIn(NEW, PASSWORD)).status).toBeGreaterThanOrEqual(400);
    expect(await w.lib.getPendingEmailChange(w.db, (await w.member()).id)).toBe(
      null,
    );
  });

  it("Confirm opening the link changes the sign-in email and the contact email, the new address signs in with the same password, the old one doesn't, and the old address is emailed", async () => {
    const w = await world();
    const m = await w.member();
    await w.request(m, NEW);
    const [token] = await w.tokens(m);
    const app = await w.appName();
    const [link] = await w.rowsFor("email-change-confirm", m.id);
    const asked = await w.emailOf(link);
    expect(asked.text).toContain(
      `You asked to change your ${app} sign-in email to this address. Confirm it to start using it.`,
    );
    expect(asked.text).not.toContain("disconnects Google");

    const r = await w.confirm(token!);
    expect(r).toMatchObject({
      ok: true,
      data: { email: NEW, byOfficer: false, googleDisconnected: false },
    });

    expect(await w.accountEmail(m.accountId)).toBe(NEW);
    expect(await w.memberEmail(m.id)).toBe(NEW);
    expect((await w.signIn(NEW, PASSWORD)).status).toBe(200);
    expect((await w.signIn(m.email, PASSWORD)).status).toBeGreaterThanOrEqual(
      400,
    );
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);
    const changed = await w.rowsFor(
      "email-changed",
      m.accountId,
      m.id,
      m.email,
    );
    expect(changed).toHaveLength(1);
    const told = await w.emailOf(changed[0]);
    // The new address is masked, so the old one never sees it spelled out.
    const [before, after] = told.text
      .split("\n\n")[1]!
      .split(/\S*•+\S*@example\.test/);
    expect(before).toBe(`Your ${app} sign-in email is now `);
    expect(after).toBe(
      ", and members see it as your contact email. You can't sign in with this address anymore.",
    );
    expect(told.text).not.toContain(NEW);
    expect(told.footer).toBe(OLD_ADDRESS_FOOTER);
  });

  it("Confirm opening the link writes one audit entry for the member with no address in it", async () => {
    const w = await world();
    const m = await w.member("Okafor");
    await w.request(m, NEW);
    const before = (await w.auditRows("account.confirm-email-change")).length;
    expect((await w.confirm((await w.tokens(m))[0]!)).ok).toBe(true);

    const rows = (await w.auditRows("account.confirm-email-change")).slice(
      before,
    );
    expect(rows).toHaveLength(1);
    expect(`${rows[0].recordName} ${rows[0].summary}`).toContain("Pat Okafor");
    const text = JSON.stringify(rows[0]);
    expect(text).not.toContain(NEW);
    expect(text).not.toContain(m.email);
  });

  it("Confirm a link works only once, and a link nobody sent changes nothing", async () => {
    const w = await world();
    const m = await w.member();
    await w.request(m, NEW);
    const [token] = await w.tokens(m);
    expect((await w.confirm(token!)).ok).toBe(true);
    const audit = (await w.auditRows()).length;

    expect(await w.confirm(token!)).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(await w.confirm("not-a-real-token-0123456789")).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(await w.accountEmail(m.accountId)).toBe(NEW);
    expect(await w.auditRows()).toHaveLength(audit);
    expect(await w.outbox("email-changed")).toHaveLength(1);
  });

  it("Confirm a link works on day 6 and has expired after day 7, and then nothing changes", async () => {
    const w = await world();
    const early = await w.member();
    const late = await w.member();
    await w.request(early, NEW);
    await w.request(late, "late.address@example.test");
    const [t1] = await w.tokens(early);
    const [t2] = await w.tokens(late);

    w.clock.pinClock(new Date(NOW.getTime() + 6 * DAY));
    expect((await w.confirm(t1!)).ok).toBe(true);

    w.clock.pinClock(new Date(NOW.getTime() + 7 * DAY + 60_000));
    expect(await w.confirm(t2!)).toMatchObject({ ok: false, error: "expired" });
    expect(await w.accountEmail(late.accountId)).toBe(late.email);
    expect(await w.memberEmail(late.id)).toBe(late.email);
    expect((await w.signIn(late.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm asking for the link again queues a new one and the old link stops working", async () => {
    const w = await world();
    const m = await w.member();
    await w.request(m, NEW);
    const [first] = await w.tokens(m);

    const r = await w.ec.resendEmailChange(w.db, w.as(m), { memberId: m.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const all = await w.tokens(m);
    expect(all).toHaveLength(2);
    const second = all.find((t: string) => t !== first)!;

    expect(await w.confirm(first!)).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(await w.accountEmail(m.accountId)).toBe(m.email);
    expect((await w.confirm(second)).ok).toBe(true);
    expect(await w.accountEmail(m.accountId)).toBe(NEW);
  });

  it("Confirm cancelling drops the waiting change and its link stops working", async () => {
    const w = await world();
    const m = await w.member();
    await w.request(m, NEW);
    const [token] = await w.tokens(m);

    const r = await w.ec.cancelEmailChange(w.db, w.as(m), { memberId: m.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);
    expect(await w.confirm(token!)).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(await w.accountEmail(m.accountId)).toBe(m.email);
    expect(await w.memberEmail(m.id)).toBe(m.email);
  });

  it("Confirm another member can't resend or cancel someone else's waiting change, and a second request replaces the first", async () => {
    const w = await world();
    const m = await w.member();
    const other = await w.member();
    await w.request(m, NEW);
    for (const fn of [w.ec.resendEmailChange, w.ec.cancelEmailChange]) {
      expect(await fn(w.db, w.as(other), { memberId: m.id })).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toMatchObject({
      email: NEW,
    });

    const [first] = await w.tokens(m);
    expect((await w.request(m, "second.try@example.test")).ok).toBe(true);
    expect((await w.lib.getPendingEmailChange(w.db, m.id)).email).toBe(
      "second.try@example.test",
    );
    expect(await w.confirm(first!)).toMatchObject({
      ok: false,
      error: "expired",
    });
  });
});

describe("Refusals when a member sends the change", () => {
  it("Confirm a malformed address, their own address in any case, and the wrong password are each refused under their field, and queue nothing", async () => {
    const w = await world();
    const m = await w.member();
    const invalid = await w.request(m, "not-an-email");
    expect(invalid).toMatchObject({ ok: false, error: "invalid-input" });
    expect(invalid.fieldErrors.email).toEqual([MSG.invalid]);

    const same = await w.request(m, m.email.toUpperCase());
    expect(same).toMatchObject({ ok: false, error: "invalid-input" });
    expect(same.fieldErrors.email).toEqual([MSG.sameOwn]);

    const wrong = await w.request(m, NEW, "not-the-password");
    expect(wrong).toMatchObject({ ok: false, error: "invalid-input" });
    expect(wrong.fieldErrors.password).toEqual([MSG.password]);

    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);
  });

  it("Confirm an address another account uses, in any case, or another member's contact email is refused as taken", async () => {
    const w = await world();
    const m = await w.member();
    const other = await w.member();
    const invited = await w.noAccount();
    for (const email of [
      other.email,
      other.email.toUpperCase(),
      invited.email,
    ]) {
      const r = await w.request(m, email);
      expect(r, email).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors.email).toEqual([MSG.taken]);
    }
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
  });

  it("Confirm with Google sign-in connected the server refuses the change and nothing is queued", async () => {
    const w = await world();
    const m = await w.member();
    await w.connectGoogle(m);
    const r = await w.request(m, NEW);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(r.fieldErrors.email).toEqual([MSG.google]);
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.googleRows(m)).toHaveLength(1);
  });

  it("Confirm someone who isn't signed in is refused", async () => {
    const w = await world();
    const r = await w.ec.requestEmailChange(w.db, null, {
      email: NEW,
      password: PASSWORD,
    });
    expect(r).toMatchObject({ ok: false, error: "not-signed-in" });
  });
});

describe("An officer changes a member's sign-in email", () => {
  it("Confirm the link goes to the new address, the old address is told at once, and nothing switches until the link is opened", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    const r = await w.officerChange(officer, m.id, NEW);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    expect(
      await w.rowsFor("email-change-confirm", m.accountId, m.id, NEW),
    ).toHaveLength(1);
    const notice = await w.rowsFor(
      "email-change-notice",
      m.accountId,
      m.id,
      m.email,
    );
    expect(notice).toHaveLength(1);
    expect((await w.emailOf(notice[0])).footer).toBe(OLD_ADDRESS_FOOTER);
    const [link] = await w.rowsFor("email-change-confirm", m.id);
    const asked = await w.emailOf(link);
    expect(asked.text).toContain(
      `Pat ${officer.lastName} asked to change your ${await w.appName()} sign-in email to this address. Confirm it to start using it.`,
    );
    expect(asked.text).not.toContain("disconnects Google");
    expect(await w.outbox("email-changed")).toHaveLength(0);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toMatchObject({
      email: NEW,
      requestedByMemberId: officer.id,
    });
    expect(await w.accountEmail(m.accountId)).toBe(m.email);
    expect(await w.memberEmail(m.id)).toBe(m.email);
    expect((await w.signIn(m.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm opening an officer's link changes both emails and reports it was the officer's change", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    await w.officerChange(officer, m.id, NEW);
    const r = await w.confirm((await w.tokens(m))[0]!);
    expect(r).toMatchObject({
      ok: true,
      data: { email: NEW, byOfficer: true, googleDisconnected: false },
    });
    expect(await w.accountEmail(m.accountId)).toBe(NEW);
    expect(await w.memberEmail(m.id)).toBe(NEW);
    expect((await w.signIn(NEW, PASSWORD)).status).toBe(200);
  });

  it("Confirm with Google sign-in connected the officer can still send it, nothing is disconnected until the link is opened, and then Google is disconnected", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    await w.connectGoogle(m);
    expect((await w.officerChange(officer, m.id, NEW)).ok).toBe(true);
    expect(await w.googleRows(m)).toHaveLength(1);
    const [token] = await w.tokens(m);
    const [link] = await w.rowsFor("email-change-confirm", m.id);
    expect((await w.emailOf(link)).text).toContain(
      "Confirming disconnects Google sign-in, because a connected Google account must use your sign-in email. You can connect a Google account that uses this address afterwards.",
    );

    const r = await w.confirm(token!);
    expect(r).toMatchObject({
      ok: true,
      data: { email: NEW, byOfficer: true, googleDisconnected: true },
    });
    expect(await w.googleRows(m)).toHaveLength(0);
  });

  it("Confirm a member who connected Google after asking for the change has it disconnected when they open their own link", async () => {
    const w = await world();
    const m = await w.member();
    await w.request(m, NEW);
    await w.connectGoogle(m);
    const r = await w.confirm((await w.tokens(m))[0]!);
    expect(r).toMatchObject({
      ok: true,
      data: { byOfficer: false, googleDisconnected: true },
    });
    expect(await w.googleRows(m)).toHaveLength(0);
  });

  it("Confirm the officer's own address for the member and an address another account uses are refused with the matching messages", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    const other = await w.member();
    const same = await w.officerChange(officer, m.id, m.email.toUpperCase());
    expect(same).toMatchObject({ ok: false, error: "invalid-input" });
    expect(same.fieldErrors.email).toEqual([MSG.sameTheirs]);
    const taken = await w.officerChange(officer, m.id, other.email);
    expect(taken).toMatchObject({ ok: false, error: "invalid-input" });
    expect(taken.fieldErrors.email).toEqual([MSG.taken]);
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.outbox("email-change-notice")).toHaveLength(0);
  });

  it("Confirm without the permission the server refuses, even with Edit member details, and nothing is queued", async () => {
    const w = await world();
    const plain = await w.member();
    const editor = await w.grantOnly("edit-member-details");
    const m = await w.member();
    for (const actor of [plain, editor]) {
      expect(await w.officerChange(actor, m.id, NEW)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);
    expect(await w.memberEmail(m.id)).toBe(m.email);
  });

  it("Confirm with the force-password-reset switch off the action answers not found for an officer who has the permission", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    await w.switchOff();
    expect(await w.officerChange(officer, m.id, NEW)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);
  });

  it("Confirm an officer with the permission can resend and cancel a member's waiting change, and one without can't", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const editor = await w.grantOnly("edit-member-details");
    const m = await w.member();
    await w.officerChange(officer, m.id, NEW);

    expect(
      await w.ec.resendEmailChange(w.db, w.as(editor), { memberId: m.id }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(
      (await w.ec.resendEmailChange(w.db, w.as(officer), { memberId: m.id }))
        .ok,
    ).toBe(true);
    expect(await w.tokens(m)).toHaveLength(2);
    expect(
      await w.ec.cancelEmailChange(w.db, w.as(editor), { memberId: m.id }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(
      (await w.ec.cancelEmailChange(w.db, w.as(officer), { memberId: m.id }))
        .ok,
    ).toBe(true);
    expect(await w.lib.getPendingEmailChange(w.db, m.id)).toBe(null);

    await w.officerChange(officer, m.id, NEW);
    await w.switchOff();
    expect(
      await w.ec.cancelEmailChange(w.db, w.as(officer), { memberId: m.id }),
    ).toMatchObject({ ok: false });
  });

  it("Confirm a member without an account is still saved at once by an officer who may edit member details, with no link", async () => {
    const w = await world();
    const editor = await w.grantOnly("edit-member-details");
    const invited = await w.noAccount();
    const r = await w.officerChange(editor, invited.id, NEW);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.memberEmail(invited.id)).toBe(NEW);
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    expect(await w.outbox("email-change-notice")).toHaveLength(0);
  });
});

const verificationRows = async (w: Awaited<ReturnType<typeof world>>) =>
  (await w.db.select().from(w.s.verifications)) as any[];
/** A password reset link already sent to this account. */
const sentResetLink = (
  w: Awaited<ReturnType<typeof world>>,
  identifier: string,
  accountId: string,
) =>
  w.insert(w.s.verifications, {
    id: identifier,
    identifier: `reset-password:${identifier}`,
    value: accountId,
    expiresAt: new Date(NOW.getTime() + DAY),
  });
const sessionsOf = async (
  w: Awaited<ReturnType<typeof world>>,
  accountId: string,
) =>
  ((await w.db.select().from(w.s.sessions)) as any[]).filter(
    (r) => r.userId === accountId,
  );

describe("An officer's link depends on the officer", () => {
  for (const [what, lose] of [
    [
      "no longer has the permission to force a password reset",
      (w: any, officer: { id: string }) =>
        w.client.query("delete from grants where member_id = $1", [officer.id]),
    ],
    [
      "has been removed from the chapter",
      (w: any, officer: { id: string }) =>
        w.client.query("update members set removed_at = $2 where id = $1", [
          officer.id,
          NOW.toISOString(),
        ]),
    ],
  ] as const) {
    it(`Confirm an officer's link says it has expired, and changes nothing, once that officer ${what}`, async () => {
      const w = await world();
      const officer = await w.grantOnly(FORCE);
      const m = await w.member();
      expect((await w.officerChange(officer, m.id, NEW)).ok).toBe(true);
      const [token] = await w.tokens(m);
      await lose(w, officer);

      expect(await w.confirm(token!)).toMatchObject({
        ok: false,
        error: "expired",
      });
      expect(await w.accountEmail(m.accountId)).toBe(m.email);
      expect(await w.memberEmail(m.id)).toBe(m.email);
      expect((await w.signIn(m.email, PASSWORD)).status).toBe(200);
      expect(await w.outbox("email-changed")).toHaveLength(0);
    });
  }
});

describe("Confirming a new sign-in email ends what was sent or signed in before", () => {
  for (const who of ["their own", "an officer's"] as const) {
    const start = async (w: Awaited<ReturnType<typeof world>>) => {
      const officer = await w.grantOnly(FORCE);
      const m = await w.member();
      const sent =
        who === "their own"
          ? await w.request(m, NEW)
          : await w.officerChange(officer, m.id, NEW);
      expect(sent.ok, JSON.stringify(sent)).toBe(true);
      return { m, token: (await w.tokens(m))[0]! };
    };

    it(`Confirm opening the link for ${who} change stops password reset links already sent and signs the account out everywhere`, async () => {
      const w = await world();
      const { m, token } = await start(w);
      const other = await w.member();
      await sentResetLink(w, "sent-before-the-change", m.accountId);
      await sentResetLink(w, "someone-elses", other.accountId);
      for (const one of [m, m, other]) {
        expect((await w.signIn(one.email, PASSWORD)).status).toBe(200);
      }
      expect(await sessionsOf(w, m.accountId)).toHaveLength(2);

      expect((await w.confirm(token)).ok).toBe(true);

      const left = (await verificationRows(w)).map((r) => r.identifier);
      expect(left).not.toContain("reset-password:sent-before-the-change");
      expect(left).toContain("reset-password:someone-elses");
      expect(await sessionsOf(w, m.accountId)).toHaveLength(0);
      expect(await sessionsOf(w, other.accountId)).toHaveLength(1);
    });

    it(`Confirm the browser that opens the link for ${who} change stays signed in when it already was`, async () => {
      const w = await world();
      const { m, token } = await start(w);
      for (let i = 0; i < 2; i++) await w.signIn(m.email, PASSWORD);
      const [here] = await sessionsOf(w, m.accountId);

      const r = await w.ec.confirmEmailChange(w.db, token, {
        sessionId: here.id,
        device: null,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(
        (await sessionsOf(w, m.accountId)).map((row: any) => row.id),
      ).toEqual([here.id]);
    });
  }
});

describe("Trying passwords on Change email", () => {
  const TOO_MANY = "Too many tries. Try again in a few minutes.";
  const MINUTE = 60_000;
  const wrong = (w: Awaited<ReturnType<typeof world>>, m: { id: string }) =>
    w.request(m, NEW, "not-the-password");
  const wrongTimes = async (
    w: Awaited<ReturnType<typeof world>>,
    m: { id: string },
    times: number,
  ) => {
    for (let i = 0; i < times; i++) {
      expect((await wrong(w, m)).fieldErrors.password).toEqual([MSG.password]);
    }
  };
  const at = (w: Awaited<ReturnType<typeof world>>, later: number) =>
    w.clock.pinClock(new Date(NOW.getTime() + later));

  it("Confirm after 10 wrong passwords even the right one has to wait, and works 10 minutes after the first wrong one", async () => {
    const w = await world();
    const m = await w.member();
    const other = await w.member();
    await wrongTimes(w, m, 1);
    at(w, 5 * MINUTE);
    await wrongTimes(w, m, 9);

    for (const later of [5 * MINUTE, 9 * MINUTE]) {
      at(w, later);
      const held = await w.request(m, NEW);
      expect(held).toMatchObject({ ok: false, error: "invalid-input" });
      expect(held.fieldErrors.password).toEqual([TOO_MANY]);
    }
    expect(await w.outbox("email-change-confirm")).toHaveLength(0);
    // The wait is that member's alone.
    expect((await w.request(other, "theirs@example.test")).ok).toBe(true);

    at(w, 10 * MINUTE + 1000);
    const later = await w.request(m, NEW);
    expect(later.ok, JSON.stringify(later)).toBe(true);
  });

  it("Confirm refusals that aren't about the password don't count towards the wait", async () => {
    const w = await world();
    const m = await w.member();
    const other = await w.member();
    await wrongTimes(w, m, 9);
    for (const address of ["not-an-email", m.email, other.email]) {
      for (let i = 0; i < 2; i++) {
        expect((await w.request(m, address)).ok).toBe(false);
      }
    }
    const r = await w.request(m, NEW);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});

describe("Sending a waiting change's link again", () => {
  const removePermissions = (
    w: Awaited<ReturnType<typeof world>>,
    officer: { id: string },
  ) => w.client.query("delete from grants where member_id = $1", [officer.id]);
  const resend = async (
    w: Awaited<ReturnType<typeof world>>,
    by: { id: string },
    m: { id: string; accountId: string },
  ) => {
    const before = await w.tokens(m);
    const r = await w.ec.resendEmailChange(w.db, w.as(by), { memberId: m.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return (await w.tokens(m)).find((t: string) => !before.includes(t))!;
  };
  /** One officer asks for a change and another sends its link again. */
  const resentBySecond = async () => {
    const w = await world();
    const first = await w.grantOnly(FORCE);
    const second = await w.grantOnly(FORCE);
    const m = await w.member();
    expect((await w.officerChange(first, m.id, NEW)).ok).toBe(true);
    const token = await resend(w, second, m);
    expect(
      (await w.lib.getPendingEmailChange(w.db, m.id)).requestedByMemberId,
    ).toBe(second.id);
    return { w, first, second, m, token };
  };

  it("Confirm an officer who sends another officer's link again takes the change on, and it works when the first can no longer force a password reset", async () => {
    const { w, first, m, token } = await resentBySecond();
    await removePermissions(w, first);
    expect(await w.confirm(token)).toMatchObject({
      ok: true,
      data: { email: NEW, byOfficer: true },
    });
    expect(await w.accountEmail(m.accountId)).toBe(NEW);
  });

  it("Confirm the link an officer sent again stops working when that officer can no longer force a password reset", async () => {
    const { w, second, m, token } = await resentBySecond();
    await removePermissions(w, second);
    expect(await w.confirm(token)).toMatchObject({
      ok: false,
      error: "expired",
    });
    expect(await w.accountEmail(m.accountId)).toBe(m.email);
  });

  it("Confirm a change the member asked for stays theirs when an officer sends its link again", async () => {
    const w = await world();
    const officer = await w.grantOnly(FORCE);
    const m = await w.member();
    expect((await w.request(m, NEW)).ok).toBe(true);
    const token = await resend(w, officer, m);
    expect(
      (await w.lib.getPendingEmailChange(w.db, m.id)).requestedByMemberId,
    ).toBe(m.id);
    await removePermissions(w, officer);
    expect(await w.confirm(token)).toMatchObject({
      ok: true,
      data: { email: NEW, byOfficer: false },
    });
  });
});
