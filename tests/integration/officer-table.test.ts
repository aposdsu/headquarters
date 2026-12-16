import { afterAll, beforeAll, expect, it } from "vitest";
import { members } from "@/server/db/schema.ts";
import { loadOfficerTable } from "@/server/members/table.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

it("sends nothing about anyone's account to a viewer who doesn't run the roster", async () => {
  const [viewer] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(members).values({
    firstName: "Sam",
    lastName: "Rowe",
    email: "sam@example.test",
    emailBouncedAt: new Date(),
  });
  const access = await loadAccess(t.db, viewer!.id);
  const table = await loadOfficerTable(
    t.db,
    access,
    await profileViewer(t.db, access),
  );
  expect(table.members.length).toBeGreaterThan(0);
  for (const m of table.members) {
    expect(m.values["two-step"]).toBeNull();
    expect(m.values["email-bounces"]).toBeNull();
    expect(m.values["full-first-name"]).toBeNull();
    expect(m.bounced).toBe(false);
  }
});
