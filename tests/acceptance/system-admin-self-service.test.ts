// A system admin can't reset or remove their own login, however many system
// admins there are: the server refuses it, whatever the screen offers. Vitest
// on the server (PGlite). Where the screen leaves it out is in
// system-admin-passwords.spec.ts.
//
// The interface these tests build to is the one system-admins.test.ts uses:
//   server/system-admins.ts
//     removeSystemAdmin(db, by, { id }) -> ActionResult
//     resetSystemAdmin(db, by, { id })  -> ActionResult
//   `by` is the acting system admin's id.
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
  while (open.length) await open.pop()!.close();
});

async function world(howMany: number) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const mod = await load("@root/server/system-admins.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const ids: string[] = [];
  for (let i = 0; i < howMany; i++) {
    const id = `sa-${i}`;
    const now = new Date();
    await db.insert(s.systemAdmins).values({
      id,
      name: `sa-${i}@example.test`,
      email: `sa-${i}@example.test`,
      firstName: "Admin",
      lastName: `Number${"abcdefghij"[i]}`,
      emailVerified: true,
      twoFactorEnabled: true,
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
    await db.insert(s.systemAdminSignInMethods).values({
      id: `acct-${id}`,
      accountId: id,
      providerId: "credential",
      userId: id,
      password: "hash",
      createdAt: now,
      updatedAt: now,
    });
    ids.push(id);
  }
  return { ...mod, s, db, ids };
}

describe("A system admin's own login", () => {
  for (const howMany of [1, 2, 3]) {
    it(`Confirm resetting your own login is refused and changes nothing, with ${howMany} system admin${howMany === 1 ? "" : "s"}`, async () => {
      const w = await world(howMany);
      const me = w.ids[0];
      const result = await w.resetSystemAdmin(w.db, me, { id: me });
      expect(result.ok).toBe(false);
      const [row] = await w.db
        .select()
        .from(w.s.systemAdmins)
        .where(eq(w.s.systemAdmins.id, me));
      expect(row.twoFactorEnabled).toBe(true);
      expect(row.setupLinkHash).toBeNull();
      expect(
        await w.db
          .select()
          .from(w.s.systemAdminSessions)
          .where(eq(w.s.systemAdminSessions.userId, me)),
      ).toHaveLength(1);
      expect(
        await w.db
          .select()
          .from(w.s.systemAdminSignInMethods)
          .where(eq(w.s.systemAdminSignInMethods.userId, me)),
      ).toHaveLength(1);
      expect(await w.db.select().from(w.s.auditLog)).toHaveLength(0);
    });

    it(`Confirm removing your own login is refused and changes nothing, with ${howMany} system admin${howMany === 1 ? "" : "s"}`, async () => {
      const w = await world(howMany);
      const me = w.ids[0];
      const result = await w.removeSystemAdmin(w.db, me, { id: me });
      expect(result.ok).toBe(false);
      expect(await w.db.select().from(w.s.systemAdmins)).toHaveLength(howMany);
      expect(
        await w.db
          .select()
          .from(w.s.systemAdminSessions)
          .where(eq(w.s.systemAdminSessions.userId, me)),
      ).toHaveLength(1);
      expect(await w.db.select().from(w.s.auditLog)).toHaveLength(0);
    });
  }

  it("Confirm another system admin can still be reset or removed by someone else, so the refusal is only about your own login", async () => {
    const w = await world(3);
    const reset = await w.resetSystemAdmin(w.db, w.ids[0], { id: w.ids[1] });
    expect(reset.ok).toBe(true);
    const removed = await w.removeSystemAdmin(w.db, w.ids[0], { id: w.ids[2] });
    expect(removed.ok).toBe(true);
  });
});
