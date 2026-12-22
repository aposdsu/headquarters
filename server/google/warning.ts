import type { AccountStatus } from "./status.ts";

// The admins' warning when Google ended HQ's access to one of its accounts, or
// one is connected as another Google account than the chapter's setting says.
// Its wording is the designer's.

/** The Google connection screen, a Settings group. */
export const GOOGLE_PAGE = "/settings/chapter/google";

export type GoogleWarning = { lead: string; text: string };

const emails = (n: number) => (n === 1 ? "1 email is" : `${n} emails are`);
const changes = (n: number) => (n === 1 ? "1 change is" : `${n} changes are`);

type Status = Pick<AccountStatus, "state" | "waiting">;

const needsReconnecting = ({ state }: Status) =>
  state === "broken" || state === "wrong-account";

/** The warning for the accounts that need reconnecting, or null when none does. */
export function googleWarning(status: {
  sending: Status;
  calendar: Status;
  files: Status;
}): GoogleWarning | null {
  const { sending, calendar, files } = status;
  const bad = [sending, calendar, files].filter(needsReconnecting);
  if (bad.length > 1) {
    const lead = "HQ lost its Google connection.";
    if (!needsReconnecting(files)) {
      return {
        lead,
        text: "Email and calendar changes are waiting until it's reconnected.",
      };
    }
    const all = bad.length === 3;
    return {
      lead,
      text: bad.every((a) => a.state === "broken")
        ? `Google ended its access to ${all ? "all 3" : "2"} of HQ's accounts.`
        : `${all ? "All 3" : "2"} of HQ's accounts need reconnecting.`,
    };
  }
  const why = (account: string, { state }: Status) =>
    state === "broken"
      ? `Google ended its access to the ${account} account.`
      : `The ${account} account is connected as the wrong Google account.`;
  if (needsReconnecting(sending)) {
    const n = sending.waiting;
    return {
      lead: "HQ can't send email.",
      text: `${why("sending", sending)}${n ? ` ${emails(n)} waiting.` : ""}`,
    };
  }
  if (needsReconnecting(calendar)) {
    const n = calendar.waiting;
    return {
      lead: "HQ can't update calendars.",
      text: `${why("calendar", calendar)}${n ? ` ${changes(n)} waiting.` : ""}`,
    };
  }
  if (needsReconnecting(files)) {
    return {
      lead: "HQ can't upload files.",
      text: `${why("files", files)}${files.state === "broken" ? " Uploads to shared files are off." : ""}`,
    };
  }
  return null;
}
