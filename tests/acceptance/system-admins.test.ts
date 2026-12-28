// Adding, resetting and removing system admins, and who is emailed as one, on
// the server (PGlite). The page is in system-admins.spec.ts.
//
// The interface these tests build to:
//   server/system-admins.ts
//     addSystemAdmin(db, by, { email })    -> ActionResult<{ id, email, link, expiresAt }>
//     removeSystemAdmin(db, by, { id })    -> ActionResult<{ id, email }>
//     resetSystemAdmin(db, by, { id })     -> ActionResult<{ id, email, link, expiresAt }>
//     systemAdminAddresses(db)             -> string[]
//   `by` is the acting system admin's id.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const APP_URL = "https://hq.example.test";
const LAST_ADMIN_WORDS =
  "There has to be at least one system admin who can sign in.";

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const open: Opened[] = [];
let savedUrl: string | undefined;
beforeEach(() => {
  savedUrl = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = APP_URL;
});
afterEach(async () => {
  if (savedUrl === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedUrl;
  while (open.length) await open.pop()!.close();
});

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const mod = await load("@root/server/system-admins.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  /** A system admin whose two-step sign-in is set up (or not), with a session. */
  async function admin(email: string, setUp = true) {
    const id = `sa-${email}`;
    const now = new Date();
    await db.insert(s.systemAdmins).values({
      id,
      name: email,
      email,
      emailVerified: true,
      twoFactorEnabled: setUp,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(s.systemAdminSessions).values({
      id: `sess-${id}`,
      token: `tok-${id}`,
      userId: id,
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }
  const rows = () => db.select().from(s.systemAdmins);
  const sessionsOf = (id: string) =>
    db
      .select()
      .from(s.systemAdminSessions)
      .where(eq(s.systemAdminSessions.userId, id));
  return { ...mod, s, db, admin, rows, sessionsOf };
}

describe("Removing a system admin", () => {
  it("Confirm two removals at the same moment let exactly one through, and the other gets the last-admin refusal", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const b = await w.admin("b@example.test");
    const c = await w.admin("c@example.test", false);
    const results = await Promise.all([
      w.removeSystemAdmin(w.db, c, { id: a }),
      w.removeSystemAdmin(w.db, c, { id: b }),
    ]);
    expect(results.filter((r: { ok: boolean }) => r.ok)).toHaveLength(1);
    const refused = results.find((r: { ok: boolean }) => !r.ok);
    expect(refused).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "": [LAST_ADMIN_WORDS] },
    });
    expect(await w.rows()).toHaveLength(2);
  });

  it("Confirm the last system admin can't be removed, nor the last one who has two-step sign-in set up", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    // Removing your own login is refused outright, before the last-admin check.
    const refusedSelf = await w.removeSystemAdmin(w.db, a, { id: a });
    expect(refusedSelf).toMatchObject({ ok: false, error: "forbidden" });
    const notSetUp = await w.admin("new@example.test", false);
    const refused = await w.removeSystemAdmin(w.db, notSetUp, { id: a });
    expect(refused).toMatchObject({
      ok: false,
      fieldErrors: { "": [LAST_ADMIN_WORDS] },
    });
    expect(await w.rows()).toHaveLength(2);
  });

  it("Confirm removing a system admin deletes them and ends every session of theirs, and writes an audit entry naming who did it", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const b = await w.admin("b@example.test");
    const done = await w.removeSystemAdmin(w.db, a, { id: b });
    expect(done).toMatchObject({
      ok: true,
      data: { id: b, email: "b@example.test" },
    });
    expect((await w.rows()).map((r: { id: string }) => r.id)).toEqual([a]);
    expect(await w.sessionsOf(b)).toHaveLength(0);
    expect(await w.sessionsOf(a)).toHaveLength(1);
    const [entry] = await w.db.select().from(w.s.auditLog);
    expect(entry).toMatchObject({
      actorKind: "system-admin",
      actorName: "a@example.test",
      action: "system-admins.remove",
      recordType: "system-admin",
      recordId: b,
      recordName: "b@example.test",
    });
  });
});

describe("Adding and resetting a system admin", () => {
  it("Confirm adding makes a system admin with two-step still to set up and a setup link that works for seven days", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const before = Date.now();
    const made = await w.addSystemAdmin(w.db, a, { email: "New@Example.test" });
    expect(made.ok).toBe(true);
    expect(made.data.link.startsWith(`${APP_URL}/system/set-up/`)).toBe(true);
    const days = (made.data.expiresAt.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    const row = (await w.rows()).find(
      (r: { id: string }) => r.id === made.data.id,
    );
    expect(row).toMatchObject({
      email: "new@example.test",
      twoFactorEnabled: false,
      addedBySystemAdminId: a,
    });
    const [entry] = await w.db.select().from(w.s.auditLog);
    expect(entry).toMatchObject({
      actorKind: "system-admin",
      actorName: "a@example.test",
      action: "system-admins.add",
      recordId: made.data.id,
      recordName: "new@example.test",
    });
    expect(JSON.stringify(entry)).not.toContain(made.data.link);
  });

  it("Confirm an email that already has a system admin, in any letter case, is refused on the email field", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const again = await w.addSystemAdmin(w.db, a, { email: "A@EXAMPLE.test" });
    expect(again).toMatchObject({ ok: false, error: "invalid-input" });
    expect(again.fieldErrors.email).toBeTruthy();
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm resetting clears their password, two-step sign-in and every session, and gives a new setup link", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const b = await w.admin("b@example.test");
    const now = new Date();
    await w.db.insert(w.s.systemAdminSignInMethods).values({
      id: "m-b",
      accountId: b,
      providerId: "credential",
      userId: b,
      password: "hash",
      createdAt: now,
      updatedAt: now,
    });
    await w.db.insert(w.s.systemAdminTwoFactors).values({
      id: "tf-b",
      secret: "s",
      backupCodes: "c",
      userId: b,
    });
    const first = await w.resetSystemAdmin(w.db, a, { id: b });
    const second = await w.resetSystemAdmin(w.db, a, { id: b });
    expect(first.ok && second.ok).toBe(true);
    expect(second.data.link).not.toBe(first.data.link);
    expect(await w.db.select().from(w.s.systemAdminSignInMethods)).toHaveLength(
      0,
    );
    expect(await w.db.select().from(w.s.systemAdminTwoFactors)).toHaveLength(0);
    expect(await w.sessionsOf(b)).toHaveLength(0);
    expect(await w.sessionsOf(a)).toHaveLength(1);
    const row = (await w.rows()).find((r: { id: string }) => r.id === b);
    expect(row.twoFactorEnabled).toBe(false);
  });

  it("Confirm resetting a system admin from the System admins page writes an audit entry naming who did it and to whom, without the link", async () => {
    const w = await world();
    const a = await w.admin("a@example.test");
    const b = await w.admin("b@example.test");
    const done = await w.resetSystemAdmin(w.db, a, { id: b });
    expect(done.ok).toBe(true);
    const entries = await w.db.select().from(w.s.auditLog);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "system-admin",
      actorName: "a@example.test",
      action: "system-admins.reset",
      recordType: "system-admin",
      recordId: b,
      recordName: "b@example.test",
    });
    expect(JSON.stringify(entries[0])).not.toContain(done.data.link);
  });
});

describe("Who is emailed as a system admin", () => {
  it("Confirm every system admin's address is in the list, set up or not, and no member's is", async () => {
    const w = await world();
    await w.admin("a@example.test");
    await w.admin("b@example.test", false);
    await w.db.insert(w.s.accounts).values({
      id: "m1",
      name: "Pat",
      email: "pat@example.test",
      emailVerified: true,
    });
    expect((await w.systemAdminAddresses(w.db)).sort()).toEqual([
      "a@example.test",
      "b@example.test",
    ]);
  });
});
