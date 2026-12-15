import type { AccountStatus } from "./status.ts";

// The admins' warning when Google ended HQ's access to one of its accounts
// (DESIGN.md › Google connection). Its wording is the design's.

/** The Google connection screen, a Settings group (DESIGN.md › Google connection). */
export const GOOGLE_PAGE = "/settings/chapter/google";

export type GoogleWarning = { lead: string; text: string };

const emails = (n: number) => (n === 1 ? "1 email is" : `${n} emails are`);
const changes = (n: number) => (n === 1 ? "1 change is" : `${n} changes are`);

/** The warning for the broken accounts, or null when neither is broken. */
export function googleWarning(status: {
  sending: Pick<AccountStatus, "state" | "waiting">;
  calendar: Pick<AccountStatus, "state" | "waiting">;
}): GoogleWarning | null {
  const sending = status.sending.state === "broken";
  const calendar = status.calendar.state === "broken";
  if (sending && calendar) {
    return {
      lead: "HQ lost its Google connection.",
      text: "Email and calendar changes are waiting until it's reconnected.",
    };
  }
  if (sending) {
    const n = status.sending.waiting;
    return {
      lead: "HQ can't send email.",
      text: `Google ended its access to the sending account.${n ? ` ${emails(n)} waiting.` : ""}`,
    };
  }
  if (calendar) {
    const n = status.calendar.waiting;
    return {
      lead: "HQ can't update calendars.",
      text: `Google ended its access to the calendar account.${n ? ` ${changes(n)} waiting.` : ""}`,
    };
  }
  return null;
}
