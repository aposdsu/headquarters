import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import {
  accounts,
  members,
  outbox,
  sessions,
  verifications,
} from "@/server/db/schema.ts";
import {
  RESET_EMAIL_KIND,
  resetEmail,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import type { Email } from "@/server/email/send.ts";
import { createTestDb } from "../support/db.ts";

// Forgot password through Better Auth's own endpoints, as the browser
// calls them, so its rate limits apply.

const BASE = "http://localhost:3000";
let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;
let ip = 0;

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  t = await createTestDb();
  auth = createAuth(t.db);
});
afterAll(() => t.close());

/** POSTs as a browser would, each test from its own address. */
function post(path: string, body: unknown, from = `203.0.113.${++ip}`) {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": from,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function member(email: string) {
  const { id } = await createAccount(t.db, {
    email,
    password: "the-first-password",
    name: "Jordan Lee",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Jordan", lastName: "Lee", email, accountId: id });
  return id;
}

const queued = async (accountId: string) =>
  (await t.db.select().from(outbox).where(eq(outbox.kind, RESET_EMAIL_KIND)))
    .map((row) => ({ ...row, payload: row.payload as Record<string, string> }))
    .filter((row) => row.payload.accountId === accountId);

const ask = (email: string, from?: string) =>
  post(
    "/request-password-reset",
    { email, redirectTo: "/reset-password" },
    from,
  );

describe("asking for a reset link", () => {
  it("queues one email holding Better Auth's link, which works for an hour", async () => {
    const id = await member("reset-1@example.test");
    const res = await ask("reset-1@example.test");
    expect(res.status).toBe(200);
    const [row] = await queued(id);
    expect(row.payload.url).toMatch(
      new RegExp(
        `^${BASE}/api/auth/reset-password/[^/?]+\\?callbackURL=%2Freset-password$`,
      ),
    );
    const [verification] = await t.db
      .select()
      .from(verifications)
      .where(eq(verifications.value, id));
    const minutes = (verification.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it("answers the same for an address with no account, and queues nothing", async () => {
    await member("reset-2@example.test");
    const known = await ask("reset-2@example.test");
    const before = (await t.db.select().from(outbox)).length;
    const unknown = await ask("nobody-2@example.test");
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(await t.db.select().from(outbox)).toHaveLength(before);
  });

  it("answers the same for the system admin login, whose password only the recovery command sets, and queues nothing", async () => {
    const { id } = await createAccount(t.db, {
      email: "system-login@example.test",
      password: "the-first-password",
      name: "System admin",
    });
    await t.db
      .update(accounts)
      .set({ isSystemAdmin: true })
      .where(eq(accounts.id, id));
    const unknown = await ask("nobody-3@example.test");
    const system = await ask("system-login@example.test");
    expect(system.status).toBe(unknown.status);
    expect(await system.json()).toEqual(await unknown.json());
    expect(await queued(id)).toEqual([]);
  });

  it("refuses a sixth try for one account within 15 minutes, wherever it's from, and answers the same with no account", async () => {
    const id = await member("limit@example.test");
    for (const email of ["limit@example.test", "no-limit@example.test"]) {
      const statuses = [];
      for (let i = 0; i < 6; i++) statuses.push((await ask(email)).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    }
    expect(await queued(id)).toHaveLength(5);
  });
});

describe("the reset email", () => {
  it("has the reset link and the account footer", () => {
    const email = resetEmail({
      app: "APO App",
      firstName: "Jordan",
      address: "jordan@example.test",
      url: "https://app.test/api/auth/reset-password/abc?callbackURL=%2Freset-password",
    });
    expect(email.subject).toBe("Set a new password for APO App");
    expect(email.to).toEqual({ address: "jordan@example.test" });
    expect(email.text).toContain("Hi Jordan,");
    expect(email.text).toContain(
      "Someone asked to reset the password you use for APO App. Set a new one here:",
    );
    expect(email.html).toContain(
      'href="https://app.test/api/auth/reset-password/abc?callbackURL=%2Freset-password"',
    );
    expect(email.html).toContain(">Set a new password</a>");
    expect(email.text).toContain(
      "It works for 1 hour. If you didn't ask, ignore this email: your password stays the same.",
    );
    expect(email.footer).toBe(
      "This email is about your APO App account, so it always comes.",
    );
    expect(email.unsubscribe).toBeUndefined();
  });

  it("goes to the account's address, then the link is forgotten", async () => {
    const id = await member("reset-3@example.test");
    await ask("reset-3@example.test");
    const [row] = await queued(id);
    const sent: Email[] = [];
    const handler = sendPasswordResetEmail(async ({ emails }) => {
      sent.push(...emails);
    });
    const step = async (_: string, fn: () => Promise<void>) => fn();
    await handler({ payload: row.payload, step, db: t.db });
    expect(sent.map((e) => e.to.address)).toEqual(["reset-3@example.test"]);
    expect(sent[0].text).toContain(row.payload.url);

    const [after] = await queued(id);
    expect(after.payload).toEqual({
      requestId: row.payload.requestId,
      accountId: id,
    });
    // A retry after that sends nothing more.
    await handler({ payload: after.payload, step, db: t.db });
    expect(sent).toHaveLength(1);
  });
});

describe("setting a new password", () => {
  it("works once, and signs out every session", async () => {
    const id = await member("reset-4@example.test");
    const signIn = await post("/sign-in/email", {
      email: "reset-4@example.test",
      password: "the-first-password",
    });
    expect(signIn.status).toBe(200);
    await ask("reset-4@example.test");
    const [row] = await queued(id);
    const token = /reset-password\/([^?]+)/.exec(row.payload.url)![1];

    const set = await post("/reset-password", {
      token,
      newPassword: "the-second-password",
    });
    expect(set.status).toBe(200);
    expect(
      await t.db.select().from(sessions).where(eq(sessions.userId, id)),
    ).toEqual([]);
    expect(
      await t.db
        .select()
        .from(verifications)
        .where(like(verifications.identifier, `reset-password:${token}`)),
    ).toEqual([]);

    const again = await post("/reset-password", {
      token,
      newPassword: "the-third-password",
    });
    expect(again.status).toBe(400);
    expect((await again.json()).code).toBe("INVALID_TOKEN");
    const signInAgain = await post("/sign-in/email", {
      email: "reset-4@example.test",
      password: "the-second-password",
    });
    expect(signInAgain.status).toBe(200);
  });
});
