import { afterEach, beforeEach, expect, it } from "vitest";
import { createBudget } from "@/server/actions/budgets.ts";
import { inviteMember } from "@/server/actions/invitations.ts";
import { featureSwitches, members } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let me: { memberId: string };

beforeEach(async () => {
  t = await createTestDb();
  await t.db.insert(featureSwitches).values([
    { name: "ledger", state: "everyone" },
    { name: "invitations", state: "everyone" },
  ]);
  clearSwitchCache();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Maya", lastName: "Chen" })
    .returning();
  me = { memberId: member.id };
});
afterEach(async () => {
  clearSwitchCache();
  await t.close();
});

it("says how long a budget's name can be", async () => {
  expect(
    await createBudget(t.db, me, {
      termId: crypto.randomUUID(),
      groupId: crypto.randomUUID(),
      name: "x".repeat(101),
      cents: 5000,
    }),
  ).toMatchObject({
    error: "invalid-input",
    fieldErrors: { name: ["Keep the name to 100 characters or fewer."] },
  });
});

it("says an email address is wrong when it's too long to be one", async () => {
  const refused = await inviteMember(t.db, me, {
    firstName: "Jordan",
    lastName: "Lee",
    email: `${"x".repeat(260)}@example.test`,
    accountTypeId: crypto.randomUUID(),
  });
  if (refused.ok || refused.error !== "invalid-input") throw new Error("ok");
  expect(new Set(refused.fieldErrors.email)).toEqual(
    new Set(["Enter an email address, like name@example.com."]),
  );
});
