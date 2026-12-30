"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import type { ActionResult } from "@/server/actions/define";
import {
  confirmedUntil,
  confirmItsYou,
  systemSealKey,
  type Acting,
  type CodeKind,
} from "@/server/system-admin-account";
import {
  addSystemAdmin,
  removeSystemAdmin,
  renewSetupLink,
  resetSystemAdmin,
  type SetupLink,
} from "@/server/system-admins";

// The System admins page's Server Actions. Each checks the visit is a system
// admin's, with two-step sign-in done, and names them as who made the change.
// Adding someone, resetting, removing or making a new setup link each also
// needs Confirm your identity from this session in the last 15 minutes: anyone at
// an unlocked computer could otherwise lock the others out, or add a login of
// their own that passes it with their own code.

/** An action's answer, or Confirm your identity first. */
export type OtherSystemAdminResult<T> =
  ActionResult<T> | { ok: false; error: "not-confirmed" };

export type ShownLink = { email: string; link: string; until: string };

async function acting(db: Database): Promise<Acting | null> {
  const visit = await systemAdminVisit(await headers(), db);
  return visit.status === "ready" && visit.id && visit.sessionId
    ? { id: visit.id, sessionId: visit.sessionId }
    : null;
}

async function asSystemAdmin<T, R>(
  work: (db: Database, by: Acting) => Promise<ActionResult<T>>,
  answer: (data: T, timeZone: string) => R,
): Promise<OtherSystemAdminResult<R>> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "not-signed-in" };
  if (!(await confirmedUntil(db, by))) {
    return { ok: false, error: "not-confirmed" };
  }
  // Read first: once the change is saved, a link that failed to show would be
  // lost until someone pressed Reset.
  const { timeZone } = await getChapterSettings(db);
  const result = await work(db, by);
  if (!result.ok) return result;
  refresh();
  return { ok: true, data: answer(result.data, timeZone) };
}

/** The link, with when it stops working in the chapter's time. */
const shown = (made: SetupLink, timeZone: string): ShownLink => ({
  email: made.email,
  link: made.link,
  until: formatChapterTime(made.expiresAt, timeZone, "MMM d 'at' h:mm a"),
});

export const add = async (input: { email: string }) =>
  asSystemAdmin((db, by) => addSystemAdmin(db, by.id, input), shown);

export const reset = async (input: { id: string }) =>
  asSystemAdmin((db, by) => resetSystemAdmin(db, by.id, input), shown);

export const newLink = async (input: { id: string }) =>
  asSystemAdmin((db, by) => renewSetupLink(db, by.id, input), shown);

export const remove = async (input: { id: string }) =>
  asSystemAdmin(
    (db, by) => removeSystemAdmin(db, by.id, input),
    (removed) => ({ name: removed.name }),
  );

export type ConfirmResult =
  | { ok: true; until: string }
  | { ok: false; error: "wrong" | "too-many" | "signed-out" };

/** Confirm your identity: a code from their authenticator app, or a backup code. */
export async function confirm(input: {
  code: string;
  kind: CodeKind;
}): Promise<ConfirmResult> {
  const db = getDb();
  const by = await acting(db);
  if (!by) return { ok: false, error: "signed-out" };
  const kind: CodeKind = input?.kind === "backup" ? "backup" : "app";
  const answer = await confirmItsYou(
    db,
    by,
    { code: String(input?.code ?? ""), kind },
    await systemSealKey(),
  );
  return answer.ok ? { ok: true, until: answer.until.toISOString() } : answer;
}
