import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { recordAudit } from "@/server/audit-record.ts";
import { auditLog, members } from "@/server/db/schema.ts";
import { requestOf, sentSomethingElse } from "@/server/first-try.ts";
import { createTestDb } from "../support/db.ts";

const ACTION = "things.create";
const ID = "3f0d2f3e-6a0b-4d52-9a53-0a5f2c1f7b11";
const A = "0b8e4a52-6f0e-4a53-8d8a-111111111111";
const B = "c7d91f36-2f7c-4b1e-9d2f-222222222222";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.close());

it("compares a third try with the record made again, not the one that was deleted", async () => {
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  const actor = { memberId: member.id };
  const entry = {
    action: ACTION,
    summary: "Made a thing",
    recordType: "thing",
    recordId: ID,
    recordName: "Thing",
  };
  const first = requestOf(ACTION, { id: ID, ...{ name: "First" } })!;
  const again = requestOf(ACTION, { id: ID, ...{ name: "Again" } })!;
  await recordAudit(t.db, actor, entry, new Date("2027-02-10"), first);
  await recordAudit(t.db, actor, entry, new Date("2027-02-11"), again);

  const differs = (request: typeof first) =>
    sentSomethingElse(t.db, ACTION, member.id, request);
  expect(await differs(again)).toBe(false);
  expect(await differs(first)).toBe(true);
  const entries = await t.db
    .select({ hash: auditLog.requestHash })
    .from(auditLog)
    .where(eq(auditLog.action, ACTION))
    .orderBy(asc(auditLog.at));
  expect(entries).toEqual([{ hash: null }, { hash: again.hash }]);
});

it("doesn't call the order people were ticked in a change, but does for any other list", () => {
  const hash = (sent: object) => requestOf(ACTION, { id: ID, ...sent })!.hash;
  expect(hash({ audience: { memberIds: [A, B] } })).toBe(
    hash({ audience: { memberIds: [B, A] } }),
  );
  expect(hash({ memberIds: [A, B] })).not.toBe(hash({ memberIds: [A] }));
  expect(hash({ sizes: ["S", "M"] })).not.toBe(hash({ sizes: ["M", "S"] }));
});
