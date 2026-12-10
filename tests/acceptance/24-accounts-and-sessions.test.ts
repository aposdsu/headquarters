// Acceptance tests for ticket #24: accounts and sessions with Better Auth.
// The ticket has no screen, so criteria 1-4 and 6 are Vitest integration tests
// (PGlite); criterion 5 (the end-to-end sign-in helper) is the Playwright spec
// 24-accounts-and-sessions.spec.ts. Project modules are loaded with load() so a
// missing module fails only the test that needs it.
import { afterEach, beforeAll, describe, expect, it } from "vitest";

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

describe("Sign in (criterion 1)", () => {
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

describe("Wrong password (criterion 2)", () => {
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

describe("Rate limit (criterion 3)", () => {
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

describe("Session from the signed cookie (criterion 4)", () => {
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

describe("Invite-only (criterion 6)", () => {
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
