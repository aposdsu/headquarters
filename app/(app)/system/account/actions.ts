"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import type { ActionResult } from "@/server/actions/define";
import { requestOwnEmailChange } from "@/server/system-admin-email";
import {
  changeOwnSystemPassword,
  confirmedUntil,
  finishTwoStepAgain,
  makeNewBackupCodes,
  startTwoStepAgain,
  systemSealKey,
  type Acting,
  type ChangePasswordAnswer,
  type NewCodesAnswer,
  type StartAgainAnswer,
} from "@/server/system-admin-account";

// Your account's Server Actions: the signed-in system admin's own
// password, authenticator app and backup codes. Each checks the visit is a
// system admin's, with two-step sign-in done.

async function acting(db: Database): Promise<Acting | null> {
  const visit = await systemAdminVisit(await headers(), db);
  return visit.status === "ready" && visit.id && visit.sessionId
    ? { id: visit.id, sessionId: visit.sessionId }
    : null;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

export async function changePassword(input: {
  current: string;
  password: string;
}): Promise<ChangePasswordAnswer> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "signed-out" };
  const result = await changeOwnSystemPassword(db, by, {
    current: text(input?.current),
    password: text(input?.password),
  });
  if (result.ok) refresh();
  return result;
}

export async function startAgain(input: {
  password: string;
}): Promise<StartAgainAnswer> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "signed-out" };
  return startTwoStepAgain(
    db,
    by,
    { password: text(input?.password) },
    await systemSealKey(),
  );
}

export async function finishAgain(input: {
  code: string;
}): Promise<NewCodesAnswer> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "signed-out" };
  return finishTwoStepAgain(
    db,
    by,
    { code: text(input?.code) },
    await systemSealKey(),
  );
}

export async function newCodes(input: {
  password: string;
  code: string;
}): Promise<NewCodesAnswer> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "signed-out" };
  return makeNewBackupCodes(
    db,
    by,
    { password: text(input?.password), code: text(input?.code) },
    await systemSealKey(),
  );
}

export type ChangeEmailAnswer =
  ActionResult<{ email: string }> | { ok: false; error: "not-confirmed" };

/**
 * Asks for a new sign-in email: a link goes to it and a notice to the old one.
 * Needs Confirm your identity from this session in the last 15 minutes, since
 * anyone at an unlocked computer could otherwise move the login to an address
 * of their own.
 */
export async function changeEmail(input: {
  email: string;
}): Promise<ChangeEmailAnswer> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "not-signed-in" };
  if (!(await confirmedUntil(db, by))) {
    return { ok: false, error: "not-confirmed" };
  }
  const answer = await requestOwnEmailChange(db, by.id, {
    email: text(input?.email),
  });
  if (answer.ok) refresh();
  return answer;
}
