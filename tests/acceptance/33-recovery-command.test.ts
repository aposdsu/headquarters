// Acceptance tests for ticket #33: the recovery command. No screen, so these
// are Vitest integration tests (PGlite) plus one spawn of scripts/recover.ts.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// "Two-step sign-in must be set up at first sign-in" means the system admin
// account has twoFactorEnabled = false and no twoFactors row.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { recoverSystemAdmin, RecoveryError } = await load(
    "@root/server/recovery.ts",
  );
  const { verifyPassword } = await load("better-auth/crypto");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const recover = (o: { email?: string; reset?: boolean }) =>
    recoverSystemAdmin(db, o);
  const accountsRows = async () => db.select().from(s.accounts);
  const methodFor = async (id: string) =>
    (
      await db
        .select()
        .from(s.signInMethods)
        .where(eq(s.signInMethods.userId, id))
    ).find((m: { providerId: string }) => m.providerId === "credential");
  const audit = async () => db.select().from(s.auditLog);
  const snapshot = async () =>
    JSON.stringify([
      await db.select().from(s.accounts),
      await db.select().from(s.signInMethods),
      await db.select().from(s.twoFactors),
      await db.select().from(s.sessions),
      await db.select().from(s.auditLog),
    ]);
  return {
    s,
    db,
    recover,
    RecoveryError,
    verifyPassword,
    accountsRows,
    methodFor,
    audit,
    snapshot,
  };
}

/** Create the admin, then give it two-step sign-in and a session, as if in use. */
async function adminInUse(w: Awaited<ReturnType<typeof world>>) {
  const first = await w.recover({ email: "Admin@Example.test" });
  const now = new Date();
  await w.db.insert(w.s.twoFactors).values({
    id: "tf1",
    secret: "enc-secret",
    backupCodes: "enc-codes",
    userId: first.accountId,
  });
  await w.db
    .update(w.s.accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(w.s.accounts.id, first.accountId));
  await w.db.insert(w.s.sessions).values({
    id: "sess1",
    token: "tok1",
    userId: first.accountId,
    expiresAt: new Date(now.getTime() + 86_400_000),
    createdAt: now,
    updatedAt: now,
  });
  return first;
}

describe("#33 recovery command", () => {
  it("creates the system admin login when none exists, with a one-time password and two-step sign-in still to set up", async () => {
    const w = await world();
    const r = await w.recover({ email: "Admin@Example.test" });

    expect(r.created).toBe(true);
    expect(r.email).toBe("admin@example.test");
    expect(r.password.length).toBeGreaterThanOrEqual(12);

    const rows = await w.accountsRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: r.accountId,
      email: "admin@example.test",
      isSystemAdmin: true,
      twoFactorEnabled: false,
    });
    expect(await w.db.select().from(w.s.twoFactors)).toHaveLength(0);

    const method = await w.methodFor(r.accountId);
    expect(method).toBeTruthy();
    expect(
      await w.verifyPassword({ hash: method.password, password: r.password }),
    ).toBe(true);
    expect(
      await w.verifyPassword({ hash: method.password, password: "wrong" }),
    ).toBe(false);
  });

  it("refuses to create without an email, changing nothing", async () => {
    const w = await world();
    await expect(w.recover({})).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.accountsRows()).toHaveLength(0);
    expect(await w.audit()).toHaveLength(0);
  });

  it("refuses when a system admin login exists and reset is not asked for, changing nothing", async () => {
    const w = await world();
    await adminInUse(w);
    const before = await w.snapshot();
    await expect(
      w.recover({ email: "other@example.test" }),
    ).rejects.toBeInstanceOf(w.RecoveryError);
    await expect(w.recover({})).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.snapshot()).toBe(before);
  });

  it("with reset, gives a new password and sends two-step sign-in and sessions back to scratch", async () => {
    const w = await world();
    const first = await adminInUse(w);
    const r = await w.recover({ reset: true });

    expect(r.created).toBe(false);
    expect(r.accountId).toBe(first.accountId);
    expect(r.password).not.toBe(first.password);

    const method = await w.methodFor(first.accountId);
    expect(
      await w.verifyPassword({ hash: method.password, password: r.password }),
    ).toBe(true);
    expect(
      await w.verifyPassword({
        hash: method.password,
        password: first.password,
      }),
    ).toBe(false);

    const [account] = await w.accountsRows();
    expect(account.twoFactorEnabled).toBe(false);
    expect(account.isSystemAdmin).toBe(true);
    expect(await w.db.select().from(w.s.twoFactors)).toHaveLength(0);
    expect(await w.db.select().from(w.s.sessions)).toHaveLength(0);
  });

  it("refuses to reset when no system admin login exists, changing nothing", async () => {
    const w = await world();
    const before = await w.snapshot();
    await expect(
      w.recover({ reset: true, email: "admin@example.test" }),
    ).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.snapshot()).toBe(before);
  });

  it("writes one audit entry for a creation, saying the recovery command did it and when", async () => {
    const w = await world();
    const r = await w.recover({ email: "admin@example.test" });
    const rows = await w.audit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: null,
      action: "system-admin.create",
      recordType: "account",
      recordId: r.accountId,
      recordName: "System admin",
    });
    expect(rows[0].summary).toMatch(/recovery command/i);
    expect(rows[0].summary).not.toContain(r.password);
    expect(rows[0].summary).not.toContain("admin@example.test");
    expect(new Date(rows[0].at).getTime()).toBe(PINNED.getTime());
  });

  it("writes one more audit entry for a reset, without the password", async () => {
    const w = await world();
    await adminInUse(w);
    const r = await w.recover({ reset: true });
    const rows = (await w.audit()).filter(
      (a: { action: string }) => a.action === "system-admin.reset",
    );
    expect(await w.audit()).toHaveLength(2);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: null,
      recordType: "account",
      recordId: r.accountId,
      recordName: "System admin",
    });
    expect(rows[0].summary).toMatch(/recovery command/i);
    expect(rows[0].summary).not.toContain(r.password);
    expect(new Date(rows[0].at).getTime()).toBe(PINNED.getTime());
  });

  it("stops with a clear message naming DATABASE_URL, printing no password, when run without a database address", () => {
    const root = path.join(import.meta.dirname, "../..");
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const run = spawnSync(
      process.execPath,
      ["scripts/recover.ts", "--email", "admin@example.test"],
      { cwd: root, env, encoding: "utf8", timeout: 60_000 },
    );
    expect(run.status).not.toBe(0);
    expect(run.status).not.toBeNull();
    expect(run.stderr).toContain("DATABASE_URL");
    expect(run.stdout).not.toMatch(/password/i);
  });
});
