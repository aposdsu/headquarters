import type { AccountStatus } from "./status.ts";

// The admins' warning when Google ended HQ's access to one of its accounts, its
// saved sign-in can't be read, or it's connected as another Google account than
// the chapter's setting says; and when the key that protects the sign-ins is
// missing or wrong, so none works.
// Its wording is the designer's.

/** The Google connection screen, a Settings group. */
export const GOOGLE_PAGE = "/settings/chapter/google";

export type GoogleWarning = {
  lead: string;
  text: string;
  /** Nobody who sees it can fix it, so it has no "Reconnect". */
  noLink?: true;
};

const emails = (n: number) => (n === 1 ? "1 email is" : `${n} emails are`);
const changes = (n: number) => (n === 1 ? "1 change is" : `${n} changes are`);

type Status = Pick<AccountStatus, "state" | "waiting">;

/** Under an account whose saved token can't be read. */
export const UNREADABLE =
  "HQ's saved sign-in to this account doesn't work anymore.";
/** When no account can be used or connected, on the Google connection and System pages. */
export const NONE_WORKS = "HQ can't use any of its Google accounts right now.";
/** The line after it, for anyone but the system admin. */
export const ASK_SYSTEM_ADMIN =
  "A setting HQ needs is missing or wrong, and only the system admin can fix it. Ask them to open the System page, which tells them how.";

/** Whether an account that was connected can't be used, for whatever reason. */
export const cannotBeUsed = (state: AccountStatus["state"]) =>
  state !== "never" && state !== "connected";

const needsReconnecting = ({ state }: Status) => cannotBeUsed(state);

/** The warning for the accounts that need reconnecting, or null when none does. */
export function googleWarning(status: {
  sending: Status;
  calendar: Status;
  files: Status;
}): GoogleWarning | null {
  const { sending, calendar, files } = status;
  const bad = [sending, calendar, files].filter(needsReconnecting);
  if (bad.some((a) => a.state === "not-working")) {
    return {
      lead: "HQ can't send email.",
      text: "Calendar changes and uploads to shared files have stopped too. Ask the system admin to fix it. The System page tells them how.",
      noLink: true,
    };
  }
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
      : state === "unreadable"
        ? `Its saved sign-in to the ${account} account doesn't work anymore.`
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
      text: `${why("files", files)}${files.state !== "wrong-account" ? " Uploads to shared files are off." : ""}`,
    };
  }
  return null;
}
