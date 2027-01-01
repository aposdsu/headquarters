/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for forcing a member's password reset, server side: the
// action, what it does to the member's sessions and old password, the email
// with its link, the audit entry, who may do it and the feature switch. Vitest +
// PGlite. The screens are in force-password-reset.spec.ts,
// force-password-reset.alone.spec.ts and
// force-password-reset.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/members.ts   forcePasswordReset(db, actor, { memberId: uuid }),
//                       action name "members.force-password-reset", permission
//                       "force-a-password-reset", behind the feature switch
//                       "force-password-reset". Success is { ok: true }. In one
//                       transaction it deletes the member's sessions, marks the
//                       account so its old password stops working, queues the
//                       reset link email in the outbox (the row's payload holds
//                       the account id and the officer, and no link or token)
//                       and writes one audit entry recording the actor and the
//                       member's name.
//   server/jobs/handlers.ts  a handler for the queued row's kind.
//   server/email/password-reset.ts  sendPasswordResetEmail(send) is that
//                       handler: it makes the link as the email goes and hands
//                       send({ emails }) the email. The link opens
//                       /reset-password?reset=officer&token=...
//   Better Auth's POST /api/auth/sign-in/email answers 403 with the code
//     PASSWORD_RESET_REQUIRED for the OLD password of a marked account; a wrong
//     password still gets the same answer as for an unknown email; the new
//     password set from the emailed link signs in again.
//   feature "force-password-reset" in server/features/list.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";
const PERMISSION = "force-a-password-reset";
const ACTION = "members.force-password-reset";

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  // The e2e run sets APP_SWITCHES=on, which overrides the switch table.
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
  const { forcePasswordReset } = await load("@root/server/actions/members.ts");
  // Grants count only in the term that includes today, so today is pinned
  // inside the term made below.
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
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
  /** A member with a sign-in and a password. */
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

  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": freshIp(),
        },
        body: JSON.stringify(body),
      }),
    ) as Promise<Response>;
  const signIn = (email: string, password: string) =>
    post("sign-in/email", { email, password });
  const cookieHeader = (res: Response, skipCache = true) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => !(skipCache && /session_data/.test(c)))
      .join("; ");
  /** Whether this cookie is a session now, asking the database, not the cookie cache. */
  const hasSession = async (cookie: string) => {
    const res: Response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/get-session`, {
        headers: { cookie, origin: ORIGIN },
      }),
    );
    const body = await res.json().catch(() => null);
    return res.status === 200 && !!body?.user;
  };

  const sessionCount = async (accountId: string) =>
    (await db.select().from(s.sessions)).filter(
      (r: any) => r.userId === accountId,
    ).length;
  const outboxRows = async () =>
    (await db.select().from(s.outbox)) as {
      id: string;
      kind: string;
      payload: unknown;
    }[];
  /** The outbox rows that name this account, newest last. */
  const outboxFor = async (accountId: string) =>
    (await outboxRows()).filter((r) =>
      JSON.stringify(r.payload).includes(accountId),
    );
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  /** Runs the queued row's handler, and returns the emails it would send. */
  const sendReset = async (row: { payload: unknown }) => {
    const { sendPasswordResetEmail } = await load(
      "@root/server/email/password-reset.ts",
    );
    // A link's end is checked against the real time, so it's made at it too.
    (await load("@root/server/clock.ts")).unpinClock();
    const sent: any[] = [];
    await sendPasswordResetEmail(async ({ emails }: { emails: any[] }) => {
      sent.push(...emails);
    })({
      db,
      payload: row.payload,
      step: (_: string, run: () => unknown) => run(),
    });
    return sent;
  };
  const linkIn = (email: { text: string }) =>
    /https?:\/\/\S+/.exec(email.text)?.[0] ?? "";
  const openLink = (url: string) =>
    auth.handler(
      new Request(url, { headers: { origin: ORIGIN } }),
    ) as Promise<Response>;
  const force = (actorId: string | null, memberId: string) =>
    forcePasswordReset(db, actorId ? { memberId: actorId } : null, {
      memberId,
    });

  return {
    ...t,
    s,
    insert,
    member,
    grantOnly,
    post,
    signIn,
    cookieHeader,
    hasSession,
    sessionCount,
    outboxRows,
    outboxFor,
    auditRows,
    force,
    sendReset,
    linkIn,
    openLink,
  };
}

describe("Forcing a password reset", () => {
  it("Confirm an officer with the permission forces a reset: the member's sessions are deleted, other members' sessions stay, and the action succeeds", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    const bystander = await w.member();
    const a = await w.signIn(target.email, PASSWORD);
    const b = await w.signIn(target.email, PASSWORD);
    const c = await w.signIn(bystander.email, PASSWORD);
    expect(a.status).toBe(200);
    expect(await w.sessionCount(target.accountId)).toBe(2);
    expect(await w.hasSession(w.cookieHeader(a))).toBe(true);

    const r = await w.force(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    expect(await w.sessionCount(target.accountId)).toBe(0);
    expect(await w.hasSession(w.cookieHeader(a))).toBe(false);
    expect(await w.hasSession(w.cookieHeader(b))).toBe(false);
    expect(await w.sessionCount(bystander.accountId)).toBe(1);
    expect(await w.hasSession(w.cookieHeader(c))).toBe(true);
  });

  it("Confirm a reset link email is queued in the outbox for the member's account, in a kind the background handlers carry out, once per forced reset", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    expect(await w.outboxFor(target.accountId)).toHaveLength(0);

    const r = await w.force(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const rows = await w.outboxFor(target.accountId);
    expect(rows).toHaveLength(1);
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(Object.keys(handlers)).toContain(rows[0]!.kind);
    // The link is made when the email goes, so none waits in the queue.
    const text = JSON.stringify(rows[0]!.payload);
    expect(text).not.toMatch(/https?:|reset-password:|token|"url"/i);
  });

  it("Confirm the email after a forced reset has its own subject, names the officer in full, says the old password no longer works and that the link works for 24 hours, and never says to ignore it", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    await w.insert(w.s.chapterSettings, { name: "name", value: "APO" });
    const target = await w.member("Okafor");
    expect((await w.force(officer.id, target.id)).ok).toBe(true);

    const [row] = await w.outboxFor(target.accountId);
    const emails = await w.sendReset(row!);
    expect(emails).toHaveLength(1);
    const [email] = emails;
    expect(email.to.address).toBe(target.email);
    expect(email.subject).toBe("Your APO App password was reset");
    const link = w.linkIn(email);
    expect(link).toContain("reset-password/");
    expect(email.text).toContain("Hi Pat,");
    expect(email.text).toContain(
      `Pat ${officer.lastName} reset your APO App password, so your old one no longer works. Set a new one here:`,
    );
    expect(email.text).toContain("It works for 24 hours.");
    expect(email.action.label).toBe("Set a new password");
    expect(email.action.url).toBe(link);
    expect(email.html).toContain("so your old one no longer works");
    for (const body of [email.text, email.html]) {
      expect(body).not.toMatch(/ignore this email|stays the same|for 1 hour/);
    }

    // The link lands on the page that says an officer reset it.
    const res = await w.openLink(link);
    const landed = new URL(res.headers.get("location")!, ORIGIN);
    expect(landed.pathname).toBe("/reset-password");
    expect(landed.searchParams.get("reset")).toBe("officer");
    expect(landed.searchParams.get("token")).toBeTruthy();
  });

  it("Confirm the member's old password stops working with a 403 PASSWORD_RESET_REQUIRED, a wrong password still gets the ordinary refusal, and nothing signs in", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    const other = await w.member();
    expect((await w.signIn(target.email, PASSWORD)).status).toBe(200);
    expect((await w.force(officer.id, target.id)).ok).toBe(true);

    const old = await w.signIn(target.email, PASSWORD);
    expect(old.status).toBe(403);
    expect((await old.json()).code).toBe("PASSWORD_RESET_REQUIRED");
    expect(old.headers.getSetCookie().join("")).not.toMatch(/session_token/);
    expect(await w.sessionCount(target.accountId)).toBe(0);

    // A wrong password isn't told it needs a reset: it's the same answer as
    // for an email nobody has.
    const wrong = await w.signIn(target.email, "not-the-password");
    const unknown = await w.signIn("nobody@example.test", "not-the-password");
    expect(wrong.status).toBe(unknown.status);
    expect(wrong.status).not.toBe(403);
    expect(await wrong.text()).toBe(await unknown.text());

    // Other members are unaffected.
    expect((await w.signIn(other.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm setting a new password from the emailed link lets the member sign in with it, and the old password no longer says a reset is needed", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    expect((await w.force(officer.id, target.id)).ok).toBe(true);

    const [row] = await w.outboxFor(target.accountId);
    const [email] = await w.sendReset(row!);
    const url = w.linkIn(email);
    // The link is in Better Auth's form, /api/auth/reset-password/<token>?callbackURL=...
    const token = new URL(url).pathname.split("/").pop()!;
    expect(token.length).toBeGreaterThan(8);

    const set = await w.post("reset-password", {
      newPassword: NEW_PASSWORD,
      token,
    });
    expect(set.status).toBe(200);

    const fresh = await w.signIn(target.email, NEW_PASSWORD);
    expect(fresh.status).toBe(200);
    expect(fresh.headers.getSetCookie().join("\n")).toMatch(
      /session_token=[^;\s]+/,
    );
    const old = await w.signIn(target.email, PASSWORD);
    expect(old.status).toBeGreaterThanOrEqual(400);
    expect((await old.json()).code).not.toBe("PASSWORD_RESET_REQUIRED");
  });

  it("Confirm one audit entry records who forced the reset and the member's name, and no password or link", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    const before = (await w.auditRows()).length;

    expect((await w.force(officer.id, target.id)).ok).toBe(true);

    const fresh = (await w.auditRows()).slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      actorMemberId: officer.id,
      action: ACTION,
    });
    expect(`${fresh[0].recordName} ${fresh[0].summary}`).toContain(
      "Pat Okafor",
    );
    const text = JSON.stringify(fresh[0]);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toMatch(/reset-password|token=/);
  });
});

describe("Who may force a reset", () => {
  it("Confirm a member without the permission is refused on the server, and nothing changes: sessions stay, the password works, no email, no audit entry", async () => {
    const w = await world();
    const plain = await w.member();
    const rosterOnly = await w.grantOnly("manage-the-roster");
    const target = await w.member();
    const login = await w.signIn(target.email, PASSWORD);
    const audit = (await w.auditRows()).length;

    for (const actor of [plain, rosterOnly]) {
      expect(await w.force(actor.id, target.id)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.force(null, target.id)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });

    expect(await w.sessionCount(target.accountId)).toBe(1);
    expect(await w.hasSession(w.cookieHeader(login))).toBe(true);
    expect(await w.outboxFor(target.accountId)).toHaveLength(0);
    expect(await w.auditRows()).toHaveLength(audit);
    expect((await w.signIn(target.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm a member who doesn't exist answers not found, and input that isn't a member id is refused as invalid", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const audit = (await w.auditRows()).length;
    expect(
      await w.force(officer.id, "00000000-0000-4000-8000-000000000000"),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.force(officer.id, "not-an-id")).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await w.auditRows()).toHaveLength(audit);
  });
});

describe("The feature switch", () => {
  it("Confirm with the force-password-reset switch off the action answers not found for an officer who has the permission, and changes nothing", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    await w.signIn(target.email, PASSWORD);
    await w.client.query(
      "update feature_switch set state = 'off' where name = 'force-password-reset'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const audit = (await w.auditRows()).length;

    expect(await w.force(officer.id, target.id)).toMatchObject({
      ok: false,
      error: "not-found",
    });

    expect(await w.sessionCount(target.accountId)).toBe(1);
    expect(await w.outboxFor(target.accountId)).toHaveLength(0);
    expect(await w.auditRows()).toHaveLength(audit);
    expect((await w.signIn(target.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm the force-password-reset switch is in the fixed list of feature switches and covers the member's Set a new password page", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const entry = FEATURES.find((f: any) => f.name === "force-password-reset");
    expect(entry, "a switch named force-password-reset").toBeTruthy();
    expect(entry.paths).toEqual(["/reset-required"]);
  });
});
