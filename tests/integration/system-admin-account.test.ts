import {
  hashPassword,
  symmetricDecrypt,
  symmetricEncrypt,
} from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  auditLog,
  outbox,
  systemAdmins,
  systemAdminSessions,
  systemAdminSignInMethods,
  systemAdminTwoFactors,
  systemAdminVerifications,
} from "@/server/db/schema.ts";
import {
  changeOwnSystemPassword,
  confirmedUntil,
  confirmItsYou,
  finishTwoStepAgain,
  makeNewBackupCodes,
  startTwoStepAgain,
} from "@/server/system-admin-account.ts";
import { totpCode } from "@/server/totp.ts";
import { createTestDb } from "../support/db.ts";

// A system admin's own sign-in and Confirm it's you, on the server.

const KEY = "integration-test-secret-0123456789abcdef";
const SECRET = "a-made-up-authenticator-secret-32";
const PASSWORD = "a-long-made-up-password";
const CODES = ["aaaaa-11111", "bbbbb-22222"];

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  const at = new Date();
  await t.db.insert(systemAdmins).values({
    id: "me",
    name: "morgan@example.test",
    email: "morgan@example.test",
    firstName: "Morgan",
    lastName: "Ellis",
    twoFactorEnabled: true,
    createdAt: at,
    updatedAt: at,
  });
  for (const id of ["here", "there"]) {
    await t.db.insert(systemAdminSessions).values({
      id,
      token: `token-${id}`,
      userId: "me",
      expiresAt: new Date(at.getTime() + 86_400_000),
      createdAt: at,
      updatedAt: at,
    });
  }
  await t.db.insert(systemAdminSignInMethods).values({
    id: "credential",
    accountId: "me",
    providerId: "credential",
    userId: "me",
    password: await hashPassword(PASSWORD),
    createdAt: at,
    updatedAt: at,
  });
  await t.db.insert(systemAdminTwoFactors).values({
    id: "two-step",
    userId: "me",
    secret: await symmetricEncrypt({ key: KEY, data: SECRET }),
    backupCodes: await symmetricEncrypt({
      key: KEY,
      data: JSON.stringify(CODES),
    }),
  });
});
afterEach(() => t.close());

const here = { id: "me", sessionId: "here" };
const there = { id: "me", sessionId: "there" };
const twoStep = async () =>
  (
    await t.db
      .select()
      .from(systemAdminTwoFactors)
      .where(eq(systemAdminTwoFactors.userId, "me"))
  )[0]!;

it("confirms with the authenticator app's code, for this session only and 15 minutes", async () => {
  const answer = await confirmItsYou(
    t.db,
    here,
    { code: totpCode(SECRET), kind: "app" },
    KEY,
  );
  expect(answer.ok).toBe(true);
  const until = await confirmedUntil(t.db, here);
  expect(until!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
  expect(until!.getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
  expect(await confirmedUntil(t.db, there)).toBeNull();
});

it("confirms with a backup code once, and the code stops working", async () => {
  const first = await confirmItsYou(
    t.db,
    here,
    { code: CODES[0]!, kind: "backup" },
    KEY,
  );
  expect(first.ok).toBe(true);
  const again = await confirmItsYou(
    t.db,
    there,
    { code: CODES[0]!, kind: "backup" },
    KEY,
  );
  expect(again).toEqual({ ok: false, error: "wrong" });
  const left = JSON.parse(
    await symmetricDecrypt({ key: KEY, data: (await twoStep()).backupCodes }),
  );
  expect(left).toEqual([CODES[1]]);
});

it("never takes the password as a code", async () => {
  const answer = await confirmItsYou(
    t.db,
    here,
    { code: PASSWORD, kind: "backup" },
    KEY,
  );
  expect(answer.ok).toBe(false);
});

it("locks every code for 15 minutes after 10 wrong ones in a row, as the sign-in does", async () => {
  for (let i = 0; i < 9; i++) {
    const answer = await confirmItsYou(
      t.db,
      here,
      { code: "000000", kind: "app" },
      KEY,
    );
    expect(answer).toEqual({ ok: false, error: "wrong" });
  }
  expect(
    await confirmItsYou(t.db, here, { code: "000000", kind: "app" }, KEY),
  ).toEqual({ ok: false, error: "too-many" });
  expect((await twoStep()).lockedUntil).not.toBeNull();
  expect(
    await confirmItsYou(
      t.db,
      here,
      { code: totpCode(SECRET), kind: "app" },
      KEY,
    ),
  ).toEqual({ ok: false, error: "too-many" });
  expect(await confirmedUntil(t.db, here)).toBeNull();
});

it("a right code clears the count of wrong ones", async () => {
  await confirmItsYou(t.db, here, { code: "000000", kind: "app" }, KEY);
  await confirmItsYou(t.db, here, { code: totpCode(SECRET), kind: "app" }, KEY);
  expect((await twoStep()).failedVerificationCount).toBe(0);
});

it("changes the password, ends every other session, and emails and records it", async () => {
  const wrong = await changeOwnSystemPassword(t.db, here, {
    current: "not-it",
    password: "a-new-long-password",
  });
  expect(wrong).toEqual({ ok: false, error: "wrong-password" });
  const changed = await changeOwnSystemPassword(t.db, here, {
    current: PASSWORD,
    password: "a-new-long-password",
  });
  expect(changed).toEqual({ ok: true });
  const sessions = await t.db
    .select({ id: systemAdminSessions.id })
    .from(systemAdminSessions);
  expect(sessions).toEqual([{ id: "here" }]);
  const [email] = await t.db.select().from(outbox);
  expect(email!.kind).toBe("system-admin-sign-in-email");
  const [entry] = await t.db.select().from(auditLog);
  expect(entry!.action).toBe("system-admins.change-password");
});

it("refuses every password after 10 wrong ones, the right one too", async () => {
  for (let i = 0; i < 10; i++) {
    await changeOwnSystemPassword(t.db, here, {
      current: "not-it",
      password: "a-new-long-password",
    });
  }
  expect(
    await changeOwnSystemPassword(t.db, here, {
      current: PASSWORD,
      password: "a-new-long-password",
    }),
  ).toEqual({ ok: false, error: "too-many" });
});

it("sets two-step sign-in up again only once the new app's code is checked, with new backup codes", async () => {
  const started = await startTwoStepAgain(
    t.db,
    here,
    { password: PASSWORD },
    KEY,
  );
  if (!started.ok) throw new Error(started.error);
  // The old app still works until the new one is checked.
  expect(
    await symmetricDecrypt({ key: KEY, data: (await twoStep()).secret }),
  ).toBe(SECRET);
  expect(await finishTwoStepAgain(t.db, here, { code: "000000" }, KEY)).toEqual(
    { ok: false, error: "wrong-code" },
  );
  const [pending] = await t.db.select().from(systemAdminVerifications);
  const { secret: sealed } = JSON.parse(pending!.value) as { secret: string };
  const fresh = await symmetricDecrypt({ key: KEY, data: sealed });
  const done = await finishTwoStepAgain(
    t.db,
    here,
    { code: totpCode(fresh) },
    KEY,
  );
  if (!done.ok) throw new Error(done.error);
  expect(done.codes).toHaveLength(10);
  expect(
    await symmetricDecrypt({ key: KEY, data: (await twoStep()).secret }),
  ).toBe(fresh);
});

it("makes new backup codes after the password and a code, and the old ones stop working", async () => {
  expect(
    await makeNewBackupCodes(
      t.db,
      here,
      { password: PASSWORD, code: "000000" },
      KEY,
    ),
  ).toEqual({ ok: false, error: "wrong-code" });
  const made = await makeNewBackupCodes(
    t.db,
    here,
    { password: PASSWORD, code: totpCode(SECRET) },
    KEY,
  );
  if (!made.ok) throw new Error(made.error);
  const saved = JSON.parse(
    await symmetricDecrypt({ key: KEY, data: (await twoStep()).backupCodes }),
  );
  expect(saved).toEqual(made.codes);
  expect(saved).not.toContain(CODES[0]);
});
