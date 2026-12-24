// Acceptance tests for accounts and sessions with Better Auth. There is no
// screen, so these are Vitest integration tests (PGlite); the end-to-end
// sign-in helper is the Playwright spec accounts-and-sessions.spec.ts. Project modules are loaded with load() so a
// missing module fails only the test that needs it.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";

beforeAll(() => {
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = ORIGIN;
});

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const open: Opened[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function setup() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const { createAuth } = await load("@root/server/auth.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const auth: any = createAuth(t.db);
  const create = (email: string, password = PASSWORD, name = "Test Person") =>
    createAccount(t.db, { email, password, name }) as Promise<{ id: string }>;
  return { ...t, auth, create };
}

let nextIp = 10;
function freshIp(): string {
  return `203.0.113.${nextIp++}`;
}

function post(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  auth: any,
  path: string,
  body: unknown,
  ip: string,
): Promise<Response> {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    }),
  );
}

function signIn(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  auth: any,
  email: string,
  password: string,
  ip = freshIp(),
) {
  return post(auth, "sign-in/email", { email, password }, ip);
}

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

describe("Sign in", () => {
  it("Confirm an account created on the server signs in with the right password and gets a session cookie", async () => {
    const { auth, create } = await setup();
    const { id } = await create("avery@example.test");
    expect(id).toBeTruthy();

    const res = await signIn(auth, "avery@example.test", PASSWORD);
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie().join("\n");
    expect(cookies).toMatch(/session_token=[^;\s]+/);
    expect(cookies).toMatch(/httponly/i);

    // The cookie it got really is a session for that account.
    const session = await auth.handler(
      new Request(`${ORIGIN}/api/auth/get-session`, {
        headers: { cookie: cookieHeader(res), origin: ORIGIN },
      }),
    );
    expect(session.status).toBe(200);
    expect((await session.json()).user.email).toBe("avery@example.test");
  });
});

describe("Wrong password", () => {
  it("Confirm a wrong password and an unknown email get the same refusal, so nobody can tell which emails have accounts", async () => {
    const { auth, create } = await setup();
    await create("known@example.test");

    const wrong = await signIn(auth, "known@example.test", "not-the-password");
    const unknown = await signIn(
      auth,
      "nobody@example.test",
      "not-the-password",
    );

    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(wrong.status).toBeLessThan(500);
    expect(wrong.headers.getSetCookie().join("")).not.toMatch(/session_token/);
    expect(unknown.status).toBe(wrong.status);
    expect(await unknown.text()).toBe(await wrong.text());
  });
});

describe("Rate limit", () => {
  it("Confirm too many sign-in attempts from one address are refused, and the counts are kept in the database", async () => {
    const { auth, client, create } = await setup();
    await create("limit@example.test");
    const ip = freshIp();

    // Don't hard-code Better Auth's limit: keep sending until it refuses.
    const statuses: number[] = [];
    for (let i = 0; i < 20 && !statuses.includes(429); i++) {
      statuses.push(
        (await signIn(auth, "limit@example.test", "wrong-" + i, ip)).status,
      );
    }
    expect(statuses, "a 429 arrives before 20 attempts").toContain(429);
    expect(statuses.length, "the first attempt is not refused").toBeGreaterThan(
      1,
    );

    // Another address is unaffected.
    const other = await signIn(auth, "limit@example.test", PASSWORD, freshIp());
    expect(other.status).toBe(200);

    // The counts live in a table in the database, not in memory.
    const tables = await client.query(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_name ilike '%rate%'`,
    );
    expect(tables.rows.length, "a rate limit table exists").toBeGreaterThan(0);
    const name = String(tables.rows[0].table_name);
    const rows = await client.query(`select count(*)::int as n from "${name}"`);
    expect(rows.rows[0].n).toBeGreaterThan(0);
  });

  it("Confirm the rate limit is switched on and stored in the database outside production too", async () => {
    const { auth } = await setup();
    expect(auth.options.rateLimit?.enabled).toBe(true);
    expect(auth.options.rateLimit?.storage).toBe("database");
  });
});

describe("Session from the signed cookie", () => {
  it("Confirm the session cookie cache is set to 5 minutes", async () => {
    const { auth } = await setup();
    expect(auth.options.session?.cookieCache?.enabled).toBe(true);
    expect(auth.options.session?.cookieCache?.maxAge).toBe(300);
  });

  it("Confirm the signed-in account is read from the cookie without a database query within 5 minutes of the last check", async () => {
    const { auth, client, create } = await setup();
    const { id } = await create("cache@example.test", PASSWORD, "Cache Person");
    const res = await signIn(auth, "cache@example.test", PASSWORD);
    expect(res.status).toBe(200);
    const headers = new Headers({ cookie: cookieHeader(res) });

    const { getSignedInAccount } = await load("@root/server/session.ts");

    // Count every query that reaches the database from here on.
    let queries = 0;
    const target = client as unknown as Record<string, unknown>;
    for (const method of ["query", "exec", "transaction"]) {
      const original = target[method] as (...a: unknown[]) => unknown;
      target[method] = (...args: unknown[]) => {
        queries++;
        return original.apply(client, args);
      };
    }

    const account = await getSignedInAccount(headers, auth);
    expect(account).toEqual({
      id,
      email: "cache@example.test",
      name: "Cache Person",
    });
    expect(queries, "database queries while reading the session").toBe(0);
  });

  it("Confirm someone with no session cookie is not signed in", async () => {
    const { auth } = await setup();
    const { getSignedInAccount } = await load("@root/server/session.ts");
    expect(await getSignedInAccount(new Headers(), auth)).toBeNull();
  });
});

describe("Invite-only", () => {
  it("Confirm Better Auth's sign-up endpoint refuses anyone and creates no account", async () => {
    const { auth, client } = await setup();
    const res = await post(
      auth,
      "sign-up/email",
      { email: "walkin@example.test", password: PASSWORD, name: "Walk In" },
      freshIp(),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.getSetCookie().join("")).not.toMatch(/session_token/);

    const rows = await client.query(
      `select count(*)::int as n from "user" where email = 'walkin@example.test'`,
    );
    expect(rows.rows[0].n).toBe(0);

    // And signing in as that address does not work.
    const signedIn = await signIn(auth, "walkin@example.test", PASSWORD);
    expect(signedIn.status).toBeGreaterThanOrEqual(400);
  });
});

// ---- the emails about passwords --------------------------------------------

describe("Emails about passwords", () => {
  const KIND = "password-changed-email";
  const NEXT = "another-long-made-up-password";
  // Thursday 4:12 PM in the chapter's zone.
  const AT = new Date("2027-03-18T23:12:00Z");

  let switches: string | undefined;
  beforeEach(() => {
    switches = process.env.APP_SWITCHES;
    process.env.APP_SWITCHES = "on";
  });
  afterEach(async () => {
    if (switches === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = switches;
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  });

  async function world() {
    (await load("@root/server/clock.ts")).pinClock(AT);
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const w = await setup();
    const db = w.db;
    const s = await load("@root/server/db/schema.ts");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const insert = async (table: unknown, values: any) =>
      (await db.insert(table).values(values).returning())[0];
    await db.insert(s.chapterSettings).values([
      { name: "name", value: "APO" },
      { name: "timeZone", value: "America/Los_Angeles" },
    ]);
    await insert(s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    const type = await insert(s.accountTypes, { name: "Active" });
    const officer = await insert(s.members, {
      firstName: "Alex",
      lastName: "Kim",
      email: "alex.kim@example.test",
    });
    await insert(s.admins, { memberId: officer.id });
    const as = { memberId: officer.id as string };

    const rows = async (kind: string) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((await db.select().from(s.outbox)) as any[]).filter(
        (r) => r.kind === kind,
      );

    /** Sends what's queued, and answers the emails about passwords. */
    const sent = async () => {
      const { processOutbox } = await load("@root/server/jobs/outbox.ts");
      const { handlers } = await load("@root/server/jobs/handlers.ts");
      const { sendPasswordChangedEmail } = await load(
        "@root/server/email/password-changed.ts",
      );
      expect(Object.keys(handlers)).toContain(KIND);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const emails: any[] = [];
      await processOutbox(db, {
        ...Object.fromEntries(
          Object.keys(handlers).map((kind) => [kind, async () => {}]),
        ),
        [KIND]: sendPasswordChangedEmail(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          async (mail: any) => void emails.push(...mail.emails),
        ),
      });
      return emails;
    };

    /** Signs in and answers the cookies, or null when refused. */
    const cookies = async (email: string, password: string) => {
      const res = await signIn(w.auth, email, password);
      return res.status === 200
        ? res.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .join("; ")
        : null;
    };
    const changePassword = (
      cookie: string,
      currentPassword = PASSWORD,
      newPassword = NEXT,
    ) =>
      w.auth.handler(
        new Request(`${ORIGIN}/api/auth/change-password`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            "x-forwarded-for": freshIp(),
            cookie,
          },
          body: JSON.stringify({
            currentPassword,
            newPassword,
            revokeOtherSessions: true,
          }),
        }),
      ) as Promise<Response>;

    return {
      ...w,
      s,
      insert,
      type,
      as,
      rows,
      sent,
      cookies,
      changePassword,
    };
  }

  /** Invites Jordan, and accepts the newest link through the app's own action. */
  async function joined(
    w: Awaited<ReturnType<typeof world>>,
    { resent }: { resent: boolean },
  ) {
    const invitations = await load("@root/server/actions/invitations.ts");
    const { acceptInvitation } = await load(
      "@root/server/actions/onboarding.ts",
    );
    const email = "jordan.lee@example.test";
    const invited = await invitations.inviteMember(w.db, w.as, {
      firstName: "Jordan",
      lastName: "Lee",
      email,
      accountTypeId: w.type.id,
    });
    expect(invited.ok, JSON.stringify(invited)).toBe(true);
    const links = async () =>
      (await w.rows("invite-email")).map(
        (r) => r.payload as { invitationId: string; token: string },
      );
    const [first] = await links();
    let { token } = first!;
    if (resent) {
      // The first email goes out, or sending it again would change nothing.
      const { processOutbox } = await load("@root/server/jobs/outbox.ts");
      const { sendInvitationEmail } = await load(
        "@root/server/email/invite.ts",
      );
      await processOutbox(w.db, {
        "invite-email": sendInvitationEmail(async () => {}),
      });
      const again = await invitations.resendInvitation(w.db, w.as, {
        invitationId: first!.invitationId,
      });
      expect(again.ok, JSON.stringify(again)).toBe(true);
      // A sent email's row no longer holds its token.
      token = (await links()).find(
        (l) => l.token && l.token !== first!.token,
      )!.token;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const member = ((await w.db.select().from(w.s.members)) as any[]).find(
      (m) => m.email === email,
    );
    const accepted = await acceptInvitation(
      w.db,
      { memberId: member.id },
      { token, password: PASSWORD },
    );
    expect(accepted.ok, JSON.stringify(accepted)).toBe(true);
    return { id: member.id as string, email };
  }

  it.each([
    ["the invitation", false],
    ["an invitation whose link was sent again", true],
  ])(
    "Confirm accepting %s queues no email about a password, and changing it later sends just Password changed",
    async (_, resent) => {
      const w = await world();
      const m = await joined(w, { resent });
      expect(await w.rows(KIND)).toEqual([]);

      const cookie = await w.cookies(m.email, PASSWORD);
      expect((await w.changePassword(cookie!)).status).toBe(200);

      expect(await w.rows(KIND)).toHaveLength(1);
      const emails = await w.sent();
      expect(emails).toHaveLength(1);
      expect(emails[0]).toMatchObject({
        to: { address: m.email },
        subject: "Your APO App password was changed",
      });
      expect(emails[0].text).toContain("Hi Jordan,");
      expect(emails[0].text).toContain(
        "Your password was changed on Thu, Mar 18 at 4:12 PM. If that wasn't you, reset it now:",
      );
      expect(emails[0].text).not.toContain("A password was set");
    },
  );

  it("Confirm removing a member and bringing them back keeps their password and sends no email about it", async () => {
    const w = await world();
    const members = await load("@root/server/actions/members.ts");
    const email = "jordan.lee@example.test";
    const { id: accountId } = await w.create(email);
    const m = await w.insert(w.s.members, {
      firstName: "Jordan",
      lastName: "Lee",
      email,
      accountId,
    });

    const removed = await members.removeMember(w.db, w.as, { memberId: m.id });
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    expect(await w.rows(KIND)).toEqual([]);
    const back = await members.restoreMember(w.db, w.as, { memberId: m.id });
    expect(back.ok, JSON.stringify(back)).toBe(true);

    expect(await w.rows(KIND)).toEqual([]);
    expect(await w.cookies(email, PASSWORD)).not.toBeNull();
  });

  it("Confirm a member whose Google sign-in a new email disconnected, with no password, is told at the new address when they set one", async () => {
    const w = await world();
    const members = await load("@root/server/actions/members.ts");
    const { confirmEmailChange } = await load(
      "@root/server/actions/email-change.ts",
    );
    const old = "jordan.lee@example.test";
    const next = "jordan.new@example.test";
    const { id: accountId } = await w.create(old);
    const m = await w.insert(w.s.members, {
      firstName: "Jordan",
      lastName: "Lee",
      email: old,
      accountId,
    });
    // They have only ever signed in with Google.
    await w.client.query(
      `delete from account where user_id = '${accountId}' and provider_id = 'credential'`,
    );
    await w.insert(w.s.signInMethods, {
      id: `google-${accountId}`,
      accountId: "google-subject",
      providerId: "google",
      userId: accountId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const asked = await members.changeMemberEmail(w.db, w.as, {
      memberId: m.id,
      email: next,
    });
    expect(asked.ok, JSON.stringify(asked)).toBe(true);
    const [link] = await w.rows("email-change-confirm");
    const token = String(link.payload.url).split("/confirm-email/")[1];

    const confirmed = await confirmEmailChange(w.db, token);
    expect(confirmed).toMatchObject({
      ok: true,
      data: { googleDisconnected: true },
    });
    expect(await w.rows(KIND)).toEqual([]);
    const set = await post(
      w.auth,
      "reset-password",
      { token: confirmed.data.setPasswordToken, newPassword: NEXT },
      freshIp(),
    );
    expect(set.status).toBe(200);

    expect(await w.rows(KIND)).toHaveLength(1);
    const emails = await w.sent();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: { address: next },
      subject: "A password was set for your APO App account",
    });
    expect(emails[0].text).toContain("Hi Jordan,");
    expect(emails[0].text).toContain(
      "A password was set for your APO App account on Thu, Mar 18 at 4:12 PM. You can sign in with it and your email. If that wasn't you, reset it now:",
    );
    expect(await w.cookies(next, NEXT)).not.toBeNull();
  });

  it("Confirm after 10 password changes in a day the next is refused until tomorrow, leaving the member signed in with their latest password", async () => {
    const w = await world();
    const clock = await load("@root/server/clock.ts");
    const email = "jordan.lee@example.test";
    const { id: accountId } = await w.create(email);
    await w.insert(w.s.members, {
      firstName: "Jordan",
      lastName: "Lee",
      email,
      accountId,
    });
    let cookie = (await w.cookies(email, PASSWORD))!;
    let current = PASSWORD;
    const change = async (newPassword: string) => {
      const res = await w.changePassword(cookie, current, newPassword);
      if (res.status === 200) {
        // The other sessions end, and this device gets a new one.
        cookie = res.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; ");
        current = newPassword;
      }
      return res;
    };

    for (let i = 1; i <= 10; i++)
      expect((await change(`password-number-${i}`)).status, `${i}`).toBe(200);
    const refused = await change("password-number-11");

    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "TOO_MANY_TODAY" });
    expect(await w.rows(KIND)).toHaveLength(10);
    const session = await w.auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(session?.user.id).toBe(accountId);
    expect(await w.cookies(email, "password-number-10")).not.toBeNull();
    expect(await w.cookies(email, "password-number-11")).toBeNull();

    clock.pinClock(new Date(AT.getTime() + 25 * 60 * 60 * 1000));
    expect((await change("password-number-11")).status).toBe(200);
    expect(await w.rows(KIND)).toHaveLength(11);
  });
});
