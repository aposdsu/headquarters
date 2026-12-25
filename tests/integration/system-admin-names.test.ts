import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { auditLog, systemAdmins } from "@/server/db/schema.ts";
import {
  addSystemAdmin,
  saveSystemAdminName,
  setUpFromLink,
} from "@/server/system-admins.ts";
import { createTestDb } from "../support/db.ts";

// A system admin's own name: given with the setup link, saved from their
// account, and recorded as who made each change from then on.

let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  t = await createTestDb();
});
afterAll(() => t.close());

async function admin(
  id: string,
  name?: { firstName: string; lastName: string },
) {
  await t.db.insert(systemAdmins).values({
    id,
    name: `${id}@example.test`,
    email: `${id}@example.test`,
    twoFactorEnabled: true,
    ...name,
  });
}

const entries = (action: string) =>
  t.db.select().from(auditLog).where(eq(auditLog.action, action));

it("saves the name, records it under the new name, and records nothing when it's the same", async () => {
  await admin("renamed");
  const saved = await saveSystemAdminName(t.db, "renamed", {
    firstName: " Morgan ",
    lastName: "Ellis",
  });
  expect(saved).toEqual({ ok: true, data: { name: "Morgan Ellis" } });
  const [row] = await t.db
    .select()
    .from(systemAdmins)
    .where(eq(systemAdmins.id, "renamed"));
  expect([row?.firstName, row?.lastName]).toEqual(["Morgan", "Ellis"]);
  expect(
    (await entries("system-admins.set-name")).map((e) => e.actorName),
  ).toEqual(["Morgan Ellis"]);

  await saveSystemAdminName(t.db, "renamed", {
    firstName: "Morgan",
    lastName: "Ellis",
  });
  expect(await entries("system-admins.set-name")).toHaveLength(1);
});

it("refuses a blank name, field by field", async () => {
  await admin("blank");
  const refused = await saveSystemAdminName(t.db, "blank", {
    firstName: "  ",
    lastName: "",
  });
  expect(refused).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      firstName: ["Enter your first name."],
      lastName: ["Enter your last name."],
    },
  });
});

it("names a system admin's changes by their name once they have one, by email before", async () => {
  await admin("unnamed");
  await addSystemAdmin(t.db, "unnamed", { email: "first@example.test" });
  await admin("named", { firstName: "Sam", lastName: "Okafor" });
  await addSystemAdmin(t.db, "named", { email: "second@example.test" });
  const names = (await entries("system-admins.add")).map((e) => e.actorName);
  expect(names).toEqual(
    expect.arrayContaining(["unnamed@example.test", "Sam Okafor"]),
  );
});

it("sets the name and password from a setup link, and refuses a blank name without using the link", async () => {
  const token = "names-setup-token";
  await t.db.insert(systemAdmins).values({
    id: "new",
    name: "new@example.test",
    email: "new@example.test",
    setupLinkHash: createHash("sha256").update(token).digest("hex"),
    setupLinkExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const refused = await setUpFromLink(t.db, token, {
    firstName: "",
    lastName: "Ross",
    password: "a-long-made-up-password",
  });
  expect(refused).toEqual({
    ok: false,
    error: "name",
    fieldErrors: { firstName: ["Enter your first name."] },
  });
  expect(
    await setUpFromLink(t.db, token, {
      firstName: "Jamie",
      lastName: "Ross",
      password: "short",
    }),
  ).toEqual({ ok: false, error: "password" });

  expect(
    await setUpFromLink(t.db, token, {
      firstName: "Jamie",
      lastName: "Ross",
      password: "a-long-made-up-password",
    }),
  ).toEqual({ ok: true, email: "new@example.test" });
  const [row] = await t.db
    .select()
    .from(systemAdmins)
    .where(eq(systemAdmins.id, "new"));
  expect([row?.firstName, row?.lastName, row?.setupLinkHash]).toEqual([
    "Jamie",
    "Ross",
    null,
  ]);
});
