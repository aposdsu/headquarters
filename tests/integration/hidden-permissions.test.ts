// A permission whose feature is off for everyone is on no form, so saving a
// role can't be what takes it away. Vitest + PGlite.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRole, updateRole } from "../../server/actions/roles.ts";
import {
  admins,
  featureSwitches,
  members,
  rolePermissions,
} from "../../server/db/schema.ts";
import { clearSwitchCache } from "../../server/features/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  // The switches these tests set are the ones that count.
  vi.stubEnv("APP_SWITCHES", "");
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

it("keeps a role's hidden permission when a form that doesn't know it is saved, and takes it away once it shows", async () => {
  const { db } = t;
  await db.insert(featureSwitches).values([
    { name: "roles-and-grants", state: "everyone" },
    { name: "messages", state: "off" },
  ]);
  const [admin] = await db
    .insert(members)
    .values({
      firstName: "Test",
      lastName: "Admin",
      email: "admin@example.test",
    })
    .returning();
  await db.insert(admins).values({ memberId: admin!.id });
  const actor = { memberId: admin!.id };
  const made = await createRole(db, actor, {
    name: "Board",
    permissions: ["email-a-group", "view-reports", "manage-chapter-chats"],
  });
  if (!made.ok) throw new Error(made.error);

  const save = async () => {
    const saved = await updateRole(db, actor, {
      roleId: made.data.id,
      name: "Board",
      permissions: ["email-a-group"],
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    const held = await db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, made.data.id));
    return held.map((h) => h.permission).sort();
  };
  // Only the hidden one stays: the other was on the form and unchecked.
  expect(await save()).toEqual(["email-a-group", "manage-chapter-chats"]);

  await db
    .update(featureSwitches)
    .set({ state: "some" })
    .where(eq(featureSwitches.name, "messages"));
  clearSwitchCache();
  expect(await save()).toEqual(["email-a-group"]);
});
