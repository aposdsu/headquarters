// Acceptance tests for Sign in with Google, the server side (Vitest, PGlite).
// The screens are in google-sign-in.spec.ts and
// google-sign-in.switches-off.spec.ts.
//
// The interface these tests build to:
//   server/features/list.ts            a `google-sign-in` entry (name, label, what it covers)
//   server/google/sign-in.ts           SIGN_IN_PROVIDER ("google"), SIGN_IN_SCOPES
//   server/actions/google-sign-in.ts   disconnectGoogleSignIn(db, actor, {}): refuses
//        (invalid-input) while the member has no password, so Google is never
//        their only way in; not-found while `google-sign-in` is off.
// A member connected through Google is a Better Auth `account` row (provider
// "google") with its tokens encrypted by Better Auth. Their password is the
// `account` row with provider "credential".
import { symmetricEncrypt } from "better-auth/crypto";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const SECRET = "test-secret-for-google-sign-in-0123456789abcdef0123456789";
const REFRESH = "fake-refresh-token-sign-in";
const ACCESS = "fake-access-token-sign-in";

const open: Opened[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function world(options: { switchState?: "off" } = {}) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  if (options.switchState)
    await db
      .insert(s.featureSwitches)
      .values({ name: "google-sign-in", state: options.switchState });

  /** A member, with a password or without one. */
  const makeMember = async (n: number, options: { password: boolean }) => {
    const email = `alex${n}@example.test`;
    let userId = `user-${n}`;
    if (options.password) {
      userId = (
        await createAccount(db, {
          email,
          password: "a-long-made-up-password",
          name: `Alex ${n}`,
        })
      ).id;
    } else {
      await db
        .insert(s.accounts)
        .values({ id: userId, name: `Alex ${n}`, email });
    }
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: "Alex",
        lastName: `Kim${n}`,
        email,
        accountId: userId,
      })
      .returning();
    return { memberId: m.id as string, userId, email };
  };

  /** A connection as Better Auth would have stored it, tokens encrypted. */
  const connect = async (
    userId: string,
    providerId: "google" | "google-calendar",
    address: string,
  ) => {
    await db.insert(s.signInMethods).values({
      id: `account-${providerId}-${userId}`,
      accountId: providerId === "google" ? `sub-${address}` : address,
      providerId,
      userId,
      accessToken: await symmetricEncrypt({ key: SECRET, data: ACCESS }),
      refreshToken: await symmetricEncrypt({ key: SECRET, data: REFRESH }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: "openid,email,profile",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  };

  const rows = async (providerId: string) =>
    (
      await t.client.query(
        `select * from account where provider_id = '${providerId}'`,
      )
    ).rows;

  /** Every table's rows as text, to look for anything HQ kept. */
  const everything = async () => {
    const tables = (
      await t.client.query(
        `select tablename from pg_tables where schemaname = 'public'`,
      )
    ).rows.map((r) => String(r.tablename));
    let text = "";
    for (const name of tables) {
      const found = await t.client.query(
        `select t::text as x from "${name}" t`,
      );
      text += found.rows.map((r) => r.x).join("\n") + "\n";
    }
    return text;
  };

  return { ...t, s, makeMember, connect, rows, everything };
}

const disconnectAction = async () =>
  (await load("@root/server/actions/google-sign-in.ts")).disconnectGoogleSignIn;

describe("The google-sign-in feature switch", () => {
  it("Confirm the fixed list names google-sign-in, with a label and what it covers", async () => {
    const list = await load("@root/server/features/list.ts");
    const entry = list.FEATURES.find(
      (f: { name: string }) => f.name === "google-sign-in",
    );
    expect(
      entry,
      "a google-sign-in entry in server/features/list.ts",
    ).toBeTruthy();
    expect(entry.label.length).toBeGreaterThan(0);
    expect(entry.covers.length).toBeGreaterThan(0);
    expect(Array.isArray(entry.paths)).toBe(true);
    expect(list.isFeature("google-sign-in")).toBe(true);
  });
});

describe("Asking Google for access", () => {
  it("Confirm HQ asks only for openid, email and profile, as the google provider", async () => {
    const sign = await load("@root/server/google/sign-in.ts");
    expect(sign.SIGN_IN_PROVIDER).toBe("google");
    expect([...sign.SIGN_IN_SCOPES].sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
  });
});

describe("Disconnecting Google sign-in", () => {
  it("Confirm a member with a password disconnects, deleting the connection and every token HQ kept", async () => {
    const w = await world();
    const m = await w.makeMember(1, { password: true });
    await w.connect(m.userId, "google", m.email);
    const disconnect = await disconnectAction();

    expect(await disconnect(w.db, { memberId: m.memberId }, {})).toMatchObject({
      ok: true,
    });

    expect(await w.rows("google")).toHaveLength(0);
    // Their password stays.
    expect(await w.rows("credential")).toHaveLength(1);
    const kept = await w.everything();
    for (const token of [ACCESS, REFRESH])
      expect(kept, `${token} is still kept`).not.toContain(token);
  });

  it("Confirm a member with no password is refused, and the connection stays", async () => {
    const w = await world();
    const m = await w.makeMember(1, { password: false });
    await w.connect(m.userId, "google", m.email);
    const disconnect = await disconnectAction();

    const result = await disconnect(w.db, { memberId: m.memberId }, {});
    expect(result.ok).toBe(false);
    expect(["invalid-input", "forbidden"]).toContain(result.error);
    expect(await w.rows("google")).toHaveLength(1);
    expect((await w.client.query(`select 1 from audit_log`)).rows).toHaveLength(
      0,
    );
  });

  it("Confirm disconnecting leaves the member's Google Calendar connected", async () => {
    const w = await world();
    const m = await w.makeMember(1, { password: true });
    await w.connect(m.userId, "google", m.email);
    await w.connect(m.userId, "google-calendar", "calendar@example.com");
    const disconnect = await disconnectAction();

    expect(await disconnect(w.db, { memberId: m.memberId }, {})).toMatchObject({
      ok: true,
    });
    expect(await w.rows("google")).toHaveLength(0);
    const calendar = await w.rows("google-calendar");
    expect(calendar).toHaveLength(1);
    expect(calendar[0].account_id).toBe("calendar@example.com");
  });

  it("Confirm disconnecting touches only the member's own connection", async () => {
    const w = await world();
    const a = await w.makeMember(1, { password: true });
    const b = await w.makeMember(2, { password: true });
    await w.connect(a.userId, "google", a.email);
    await w.connect(b.userId, "google", b.email);
    const disconnect = await disconnectAction();

    await disconnect(w.db, { memberId: a.memberId }, {});
    const left = await w.rows("google");
    expect(left.map((r) => r.user_id)).toEqual([b.userId]);
  });

  it("Confirm someone not signed in is refused", async () => {
    const w = await world();
    const disconnect = await disconnectAction();
    expect(await disconnect(w.db, null, {})).toEqual({
      ok: false,
      error: "not-signed-in",
    });
  });
});

describe("The google-sign-in switch is off", () => {
  it("Confirm disconnecting answers not found and changes nothing", async () => {
    const w = await world({ switchState: "off" });
    const m = await w.makeMember(1, { password: true });
    await w.connect(m.userId, "google", m.email);
    const disconnect = await disconnectAction();

    expect(await disconnect(w.db, { memberId: m.memberId }, {})).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.rows("google")).toHaveLength(1);
  });
});
