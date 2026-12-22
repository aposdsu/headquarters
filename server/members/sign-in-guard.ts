import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { can, loadAccess } from "../permissions/check.ts";

// What officers can't do to someone else's sign-in, whatever permission they
// hold, so that helping a member never becomes a way into their account.

/**
 * Whether someone can give out permissions, as an admin or through a role, a
 * position or a grant. Whoever gets into their account gets every permission,
 * so only the system admin resets their two-step sign-in, and no officer
 * changes their sign-in email.
 */
export async function givesPermissions(
  db: Database,
  memberId: string,
): Promise<boolean> {
  return can(await loadAccess(db, memberId), "change-permissions");
}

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

// Placeholder copy, not yet worded by the designer.

/** Why a sign-in email can't change yet; `whose` is "Your" or "Jordan's". */
export async function emailHeld(
  db: Database,
  whose: string,
  twoStepResetAt: Date | null,
): Promise<string | null> {
  const until = await heldUntil(db, twoStepResetAt);
  return (
    until &&
    `${whose} two-step sign-in was reset in the last 24 hours. If the email changed too, someone else could take over the account, so it can't change until ${until}.`
  );
}

/** Why an officer can't reset two-step sign-in yet. */
export async function twoStepResetHeld(
  db: Database,
  whose: string,
  emailChangedByOfficerAt: Date | null,
): Promise<string | null> {
  const until = await heldUntil(db, emailChangedByOfficerAt);
  return (
    until &&
    `An officer changed ${whose} sign-in email in the last 24 hours. If two-step sign-in was reset too, someone else could take over the account, so it can't be reset until ${until}.`
  );
}
