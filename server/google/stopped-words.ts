import { TZDate } from "@date-fns/tz";
import { addDays, addHours, setHours, startOfDay } from "date-fns";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { EmailLimit } from "../email/limit.ts";
import { isLimit } from "../stopped.ts";
import type { AccountStatus } from "./status.ts";

// What the Google connection and System pages say about an account Google
// refuses, or that is at a limit. The wording is the designer's.

export type StoppedWords = {
  label: "Not working" | "Paused";
  /** What stopped, why and since when. */
  line: string;
  /** Who can fix it, and how. */
  help?: string;
  /** Asking Google again now can show it's fixed. */
  canTry: boolean;
};

/** "Mar 14 at 9:20 AM" */
export const sinceWhen = (since: Date, timeZone: string) =>
  formatChapterTime(since, timeZone, "MMM d 'at' h:mm a");

/** "3:15 PM", with its day when that's more than 12 hours away; null once it has passed. */
export function nextTryAt(nextTry: Date, timeZone: string): string | null {
  if (nextTry <= now()) return null;
  return formatChapterTime(
    nextTry,
    timeZone,
    nextTry > addHours(now(), 12) ? "EEE, MMM d 'at' h:mm a" : "h:mm a",
  );
}

/** Why Gmail takes no more email, which is one of two limits. */
export const whyEmailsPause = ({ kind }: EmailLimit) =>
  kind === "project"
    ? "The daily limit set for HQ in Google Cloud is reached."
    : "Gmail isn't taking more email from HQ for now. That can last several hours.";

/** The daily sweep, which tries everything again. */
function nextSweep(timeZone: string): Date {
  const at = new TZDate(now(), timeZone);
  const today = setHours(startOfDay(at), 6);
  return today > at ? today : setHours(addDays(startOfDay(at), 1), 6);
}

const ASK = "Whoever manages the chapter's Google Workspace can";
const NO_USE = "Reconnecting won't help.";

export function stoppedWords(
  { reason, since, emails }: NonNullable<AccountStatus["stopped"]>,
  { timeZone, systemAdmin }: { timeZone: string; systemAdmin: boolean },
): StoppedWords | null {
  const refused = `HQ has been refused since ${sinceWhen(since, timeZone)}.`;
  const notWorking = (why: string, can: string, canTry = true) => ({
    label: "Not working" as const,
    line: `${why} ${refused}`,
    help: `${ASK} ${can} ${NO_USE}`,
    canTry,
  });
  if (isLimit(reason)) {
    if (!emails) {
      return {
        label: "Paused",
        line: `Google's limit for calendar changes was reached on ${sinceWhen(since, timeZone)}. It clears by itself, but Google doesn't say when. HQ tries again by ${formatChapterTime(nextSweep(timeZone), timeZone, "EEE, MMM d 'at' h:mm a")}.`,
        canTry: false,
      };
    }
    const at = nextTryAt(emails.nextTry, timeZone);
    return {
      label: "Paused",
      line: `${whyEmailsPause(emails)} ${at ? `HQ tries again at ${at}, and sends the rest once one goes through.` : "HQ is trying again now."}`,
      ...(emails.kind === "project" && {
        help: systemAdmin
          ? "You can raise it in Google Cloud."
          : "The system admin can raise it there.",
      }),
      canTry: false,
    };
  }
  switch (reason) {
    case "gmail-off":
      return notWorking(
        "Google Workspace has Gmail turned off for this account.",
        "turn it on.",
      );
    case "not-allowed":
      return notWorking(
        "Google Workspace doesn't let HQ use this account.",
        "allow it.",
      );
    // The next upload is the try.
    case "storage-full":
      return notWorking(
        "The files account's Google storage is full.",
        "make room.",
        false,
      );
    case "drive-full":
      return notWorking(
        "The shared drive HQ uploads to has as many files as Google allows.",
        "clear some out, and empty its trash.",
        false,
      );
    // HQ's own sign-in details stop every account, so one flash says it. A
    // refused sign-in reads as disconnected.
    default:
      return null;
  }
}
