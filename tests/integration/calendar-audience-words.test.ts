import { afterEach, beforeEach, expect, it } from "vitest";
import { audienceWords } from "@/app/(app)/(shell)/settings/chapter/calendars/who-can-see.ts";
import type { AudienceRow } from "@/server/audience.ts";
import { groups, positions } from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

// A deleted group or position keeps its row in a calendar's audience and
// reaches nobody, so the words mustn't name it, or say everyone.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.close());

const only = (row: Partial<AudienceRow>): AudienceRow => ({
  accountTypeId: null,
  groupId: null,
  positionId: null,
  memberId: null,
  ...row,
});

it("leaves out deleted choices, and says when nobody is left", async () => {
  const deletedAt = new Date("2027-02-01T00:00:00Z");
  const [live, gone] = await t.db
    .insert(groups)
    .values([
      { name: "Social committee" },
      { name: "Old committee", deletedAt },
    ])
    .returning();
  const [position] = await t.db
    .insert(positions)
    .values({ name: "Old chair", groupId: live.id, deletedAt })
    .returning();
  const some = [
    only({ groupId: live.id }),
    only({ groupId: gone.id }),
    only({ positionId: position.id }),
  ];
  const none = some.slice(1);
  const words = await audienceWords(t.db, [
    { audience: some },
    { audience: none },
  ]);
  expect(words({ audience: some })).toBe("Social committee");
  expect(words({ audience: none })).toBe("Nobody chosen");
  expect(words({ audience: "everyone" })).toBe("Everyone in the chapter");
});
