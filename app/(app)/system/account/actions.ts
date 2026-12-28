"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import {
  changeOwnSystemPassword,
  finishTwoStepAgain,
  makeNewBackupCodes,
  startTwoStepAgain,
  systemSealKey,
  type Acting,
  type ChangePasswordAnswer,
  type NewCodesAnswer,
  type StartAgainAnswer,
} from "@/server/system-admin-account";

// Settings › Your account's Server Actions: the signed-in system admin's own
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
