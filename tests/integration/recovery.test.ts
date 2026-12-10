import { afterEach, expect, test } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { verifications } from "@/server/db/schema.ts";
import { recoverSystemAdmin, RecoveryError } from "@/server/recovery.ts";
import { createTestDb } from "../support/db.ts";

let close: () => Promise<void>;
afterEach(() => close());

test("the system admin login can't reuse a chapter account's email", async () => {
  const t = await createTestDb();
  close = t.close;
  await createAccount(t.db, {
    email: "pat@example.test",
    password: "a-long-password",
    name: "Pat",
  });
  await expect(
    recoverSystemAdmin(t.db, { email: "PAT@example.test" }),
  ).rejects.toThrow(RecoveryError);
  await expect(
    recoverSystemAdmin(t.db, { email: "not an email" }),
  ).rejects.toThrow(RecoveryError);
});

test("a reset refuses an email instead of ignoring it", async () => {
  const t = await createTestDb();
  close = t.close;
  await recoverSystemAdmin(t.db, { email: "admin@example.test" });
  await expect(
    recoverSystemAdmin(t.db, { reset: true, email: "new@example.test" }),
  ).rejects.toThrow(RecoveryError);
});

test("a reset cancels the system admin's password reset links", async () => {
  const t = await createTestDb();
  close = t.close;
  const { accountId } = await recoverSystemAdmin(t.db, {
    email: "admin@example.test",
  });
  const link = {
    identifier: "reset-password:abc",
    value: accountId,
    expiresAt: new Date(Date.now() + 3_600_000),
  };
  const other = { ...link, id: "other", identifier: "something-else" };
  await t.db.insert(verifications).values([{ ...link, id: "link" }, other]);

  await recoverSystemAdmin(t.db, { reset: true });

  const left = await t.db.select().from(verifications);
  expect(left.map((v) => v.id)).toEqual(["other"]);
});
