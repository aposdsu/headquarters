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
import { getRole } from "../../server/roles.ts";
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

/** An admin and a role that starts with these permissions. */
async function withRole(permissions: string[]) {
  const { db } = t;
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
  const made = await createRole(db, actor, { name: "Board", permissions });
  if (!made.ok) throw new Error(made.error);
  const roleId = made.data.id;
  /** Saves the role's form with these ticked, and says what it holds then. */
  const save = async (ticked: string[]) => {
    const saved = await updateRole(db, actor, {
      roleId,
      name: "Board",
      permissions: ticked,
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    const held = await db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    return held.map((h) => h.permission).sort();
  };
  return { roleId, save };
}

it("keeps a role's hidden permission when a form that doesn't know it is saved, and takes it away once it shows", async () => {
  const { db } = t;
  await db.insert(featureSwitches).values([
    { name: "roles-and-grants", state: "everyone" },
    { name: "messages", state: "off" },
  ]);
  const { save } = await withRole([
    "email-a-group",
    "view-reports",
    "manage-chapter-chats",
  ]);
  // Only the hidden one stays: the other was on the form and unchecked.
  expect(await save(["email-a-group"])).toEqual([
    "email-a-group",
    "manage-chapter-chats",
  ]);

  await db
    .update(featureSwitches)
    .set({ state: "some" })
    .where(eq(featureSwitches.name, "messages"));
  clearSwitchCache();
  expect(await save(["email-a-group"])).toEqual(["email-a-group"]);
});

it("saves a role that still holds a permission HQ no longer has, which isn't counted and stays for a version that knows it", async () => {
  const { db } = t;
  await db
    .insert(featureSwitches)
    .values({ name: "roles-and-grants", state: "everyone" });
  const { roleId, save } = await withRole(["email-a-group", "view-reports"]);
  await db
    .insert(rolePermissions)
    .values({ roleId, permission: "manage-hqs-google-connection" });

  const { permissions } = (await getRole(db, roleId))!;
  expect([...permissions].sort()).toEqual(["email-a-group", "view-reports"]);
  // The form sends back what it was given.
  expect(await save(permissions)).toEqual([
    "email-a-group",
    "manage-hqs-google-connection",
    "view-reports",
  ]);
});
