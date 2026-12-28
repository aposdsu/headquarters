import { and, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { invitations, terms } from "../db/schema.ts";
import {
  can,
  loadAccess,
  loadTermAccess,
  type Access,
} from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";

// Who may change someone else's sign-in, and when, beyond the permission the
// action itself needs.

const GIVES = "change-permissions";

/** Which of these people can change permissions in a term that hasn't ended. */
async function giversByTerm(db: Database, memberIds: readonly string[]) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const open = await db
    .select({ id: terms.id })
    .from(terms)
    .where(gte(terms.endsOn, today));
  const termIds = open.map((t) => t.id);
  const access = await loadTermAccess(db, termIds, memberIds);
  return new Set(
    memberIds.filter((id) => termIds.some((t) => can(access(t, id), GIVES))),
  );
}

/**
 * Which of these people a system admin invited to be an admin, who haven't
 * joined yet: accepting makes them one, so whoever their invitation reaches
 * can change permissions.
 */
async function adminsOnJoining(db: Database, memberIds: readonly string[]) {
  if (memberIds.length === 0) return new Set<string>();
  const rows = await db
    .select({ memberId: invitations.memberId })
    .from(invitations)
    .where(
      and(
        inArray(invitations.memberId, [...memberIds]),
        isNotNull(invitations.adminBySystemAdmin),
        isNull(invitations.acceptedAt),
      ),
    );
  return new Set(rows.map((r) => r.memberId));
}

/**
 * Whether someone can change permissions, as an admin or through a role, a
 * position or a grant, today or in a term still to come, or will once they
 * accept an invitation to be an admin. Only the system admin resets their
 * two-step sign-in, and only they change their sign-in email.
 */
export async function givesPermissions(
  db: Database,
  memberId: string,
): Promise<boolean> {
  if (can(await loadAccess(db, memberId), GIVES)) return true;
  if ((await adminsOnJoining(db, [memberId])).has(memberId)) return true;
  return (await giversByTerm(db, [memberId])).has(memberId);
}

/** The same for many people at once. */
export async function permissionGivers(
  db: Database,
  memberIds: readonly string[],
): Promise<Set<string>> {
  const today = await holdersOf(db, GIVES);
  const joining = await adminsOnJoining(db, memberIds);
  const byTerm = await giversByTerm(db, memberIds);
  return new Set(
    memberIds.filter(
      (id) => today.has(id) || joining.has(id) || byTerm.has(id),
    ),
  );
}

/**
 * Why an officer can't correct the email of someone with no account yet, or
 * null when they can. The account is made with that address, so for someone who
 * can change permissions it takes someone else who can.
 */
export async function firstEmailRefused(
  db: Database,
  officer: Access,
  member: { id: string; firstName: string },
): Promise<string | null> {
  return can(officer, GIVES) || !(await givesPermissions(db, member.id))
    ? null
    : onlyGivers(member.firstName);
}

export const onlyGivers = (firstName: string) =>
  `Only someone who can change permissions can change ${firstName}'s email, because ${firstName} will be able to change them. Ask an admin to do it.`;

/** How long a two-step reset and a new sign-in email are kept apart. */
const APART_MS = 24 * 60 * 60 * 1000;

/** The latest moment that no longer holds anything back. */
export const apartSince = () => new Date(now().getTime() - APART_MS);

/** When something done at `at` stops holding back the other, or null. */
async function heldUntil(db: Database, at: Date | null) {
  if (!at || at <= apartSince()) return null;
  const { timeZone } = await getChapterSettings(db);
  return formatChapterTime(
    new Date(at.getTime() + APART_MS),
    timeZone,
    "EEE, MMM d 'at' h:mm a",
  );
}

/** Why an officer can't change someone's sign-in email yet. */
export async function emailHeld(
  db: Database,
  firstName: string,
  twoStepResetAt: Date | null,
): Promise<string | null> {
  const until = await heldUntil(db, twoStepResetAt);
  return (
    until &&
    `${firstName}'s email can't change until ${until}, a day after ${firstName}'s two-step sign-in was reset. The wait stops someone pretending to be ${firstName} from changing both at once.`
  );
}

/** Why a member can't change their own yet. */
export async function ownEmailHeld(
  db: Database,
  twoStepResetAt: Date | null,
): Promise<string | null> {
  const until = await heldUntil(db, twoStepResetAt);
  return (
    until &&
    `Your email can't change until ${until}, a day after your two-step sign-in was reset. The wait stops someone who got into your account from changing both at once.`
  );
}

/** Why an officer can't reset someone's two-step sign-in yet. */
export async function twoStepResetHeld(
  db: Database,
  firstName: string,
  emailChangedByOfficerAt: Date | null,
): Promise<string | null> {
  const until = await heldUntil(db, emailChangedByOfficerAt);
  return (
    until &&
    `${firstName}'s two-step sign-in can't be reset until ${until}, a day after an officer changed ${firstName}'s sign-in email.`
  );
}
