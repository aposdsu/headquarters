import { InvalidInput } from "./actions/define.ts";
import type { Database } from "./db/index.ts";
import {
  LONGEST_SECONDS,
  takeTries,
  takeTry,
  triesLeft,
  type Limit,
} from "./rate-limit.ts";

// How many emails about members' accounts officers can set off in a day: each
// officer's own limit, and one for all of them together. A change that's
// refused isn't counted, since the count is taken in the change's transaction.

const WORK = {
  /** Two emails at once for each, and another once the link is opened. */
  "sign-in-emails": {
    each: 100,
    all: 200,
    eachReached:
      "You've reached today's limit for changing sign-in emails. Try again tomorrow, or ask another officer.",
    allReached:
      "Officers have reached today's limit for changing sign-in emails. Try again tomorrow.",
  },
  /** One email for each, and another once the new password is set. */
  "password-resets": {
    each: 50,
    all: 100,
    eachReached:
      "You've reached today's limit for resetting passwords. Try again tomorrow, or ask another officer.",
    allReached:
      "Officers have reached today's limit for resetting passwords. Members can still set a new one with Forgot password.",
  },
} as const;
type OfficerWork = keyof typeof WORK;

const allKey = (work: OfficerWork) => `officers-today|${work}`;

/** The one for all officers first, so it's the one named when both are reached. */
const limits = (work: OfficerWork, officerId: string): Limit[] => [
  { key: allKey(work), max: WORK[work].all, seconds: LONGEST_SECONDS },
  {
    key: `officer-today|${work}|${officerId}`,
    max: WORK[work].each,
    seconds: LONGEST_SECONDS,
  },
];

/** The field a refusal for the day's limit is under. */
export const TODAY = "today";

/** Counts `times` of it for an officer, or refuses the whole change. */
export async function countOfficerWork(
  tx: Database,
  work: OfficerWork,
  officerId: string,
  times = 1,
): Promise<void> {
  if (times === 0) return;
  const refused = await takeTries(tx, limits(work, officerId), times);
  if (!refused) return;
  const { allReached, eachReached } = WORK[work];
  throw new InvalidInput(
    TODAY,
    refused.key === allKey(work) ? allReached : eachReached,
  );
}

/**
 * Counts sending one invitation again to the address it went to, whichever
 * officer does. A corrected address is a new one, so it isn't counted here.
 */
export async function countResend(
  tx: Database,
  invitationId: string,
): Promise<void> {
  const key = `invitation-resend|${invitationId}`;
  if (await takeTry(tx, key, { max: 5, seconds: LONGEST_SECONDS })) return;
  throw new InvalidInput(
    TODAY,
    "Today's limit for resending this invitation is reached. Try again tomorrow.",
  );
}

/** How many more of it an officer can do today. */
export const officerWorkLeft = (
  db: Database,
  work: OfficerWork,
  officerId: string,
) => triesLeft(db, limits(work, officerId));
