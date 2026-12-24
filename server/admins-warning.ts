import type { Database } from "./db/index.ts";
import { loadGoogleStatus } from "./google/status.ts";
import {
  cannotWork,
  googleWarning,
  notSetUp,
  type GoogleWarning,
} from "./google/warning.ts";
import { invitationsDue } from "./invitations.ts";
import {
  loadPushStatus,
  type PushStatus,
} from "./notifications/push-refusals.ts";
import { stopsOf } from "./stopped.ts";

// The admins' warning on every page, for what someone has to fix. One shows at
// a time: a Google account's first, then late reminders, then push. The wording
// is the designer's.

type Env = Record<string, string | undefined>;

/** While QStash refuses HQ's token. */
const JOBS_WARNING: GoogleWarning = {
  lead: "Reminders may go out late.",
  text: "Reminders and waiting lists wait until someone saves something in HQ, or until 6:00 AM. Ask the system admin to fix it. The System page tells them how.",
  noLink: true,
};

/** While a push service refuses HQ's key, the key can't work, or no device has it. */
export function pushWarning({
  keysWrong,
  refused,
  devices,
  otherKey,
  reached,
}: PushStatus): GoogleWarning | null {
  // Once a device uses HQ's key, a change of key was meant.
  const changed = devices === 0 && otherKey > 0;
  if (!keysWrong && refused.length === 0 && !changed) return null;
  return {
    lead:
      reached > 0
        ? "Some devices don't get push notifications."
        : "Push notifications have stopped.",
    text: "They still show in HQ. Ask the system admin to fix it. The System page tells them how.",
    noLink: true,
  };
}

export async function adminsWarning(
  db: Database,
  { push, env = process.env }: { push: boolean; env?: Env },
): Promise<GoogleWarning | null> {
  const status = await loadGoogleStatus(db, env);
  const google = googleWarning(
    status,
    // Asked only when they couldn't go out as things are.
    cannotWork(status.sending) || notSetUp(status.sending)
      ? await invitationsDue(db)
      : null,
  );
  if (google) return google;
  if ((await stopsOf(db, ["jobs"])).length > 0) return JOBS_WARNING;
  return push ? pushWarning(await loadPushStatus(db, env)) : null;
}
