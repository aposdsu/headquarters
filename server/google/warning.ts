import type { InvitationsDue } from "../invitations.ts";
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
  /** The link to the Google connection page, where it isn't "Reconnect". */
  link?: string;
};

const emails = (n: number) => (n === 1 ? "1 email is" : `${n} emails are`);
const changes = (n: number) => (n === 1 ? "1 change is" : `${n} changes are`);

/** What stops while an account can't be used; null when nothing is waiting on it. */
export function whatStops({
  account,
  waiting: n,
}: Pick<AccountStatus, "account" | "waiting">): string | null {
  if (account === "files") return "Uploads to shared files are off.";
  if (n === 0) return null;
  return account === "sending"
    ? `${emails(n)} waiting to go out.`
    : `${n} calendar ${changes(n).slice(`${n} `.length)} waiting.`;
}

type Status = Pick<
  AccountStatus,
  "state" | "waiting" | "stopped" | "cantSend"
> &
  Partial<Pick<AccountStatus, "address">>;

/** Under an account whose saved token can't be read. */
export const UNREADABLE =
  "HQ's saved sign-in to this account doesn't work anymore.";
/** Under the sending account when it lacks the permission to send. */
export const CANT_SEND =
  "HQ doesn't have permission to send email from this account.";
/** When no account can be used or connected, on the Google connection and System pages. */
export const NONE_WORKS = "HQ can't use any of its Google accounts right now.";
/** The line after it, for anyone but the system admin. */
export const ASK_SYSTEM_ADMIN =
  "A setting HQ needs is missing or wrong, and only the system admin can fix it. Ask them to open the System page, which tells them how.";

/**
 * Whether an account that was connected can't be used, for whatever reason but
 * a limit, which clears by itself.
 */
export const cannotBeUsed = (state: AccountStatus["state"]) =>
  state !== "never" && state !== "connected" && state !== "paused";

/**
 * The same, with a sending account that lacks the permission to send. No email
 * goes through then to end a limit, so this is said rather than the limit.
 */
export const cannotWork = ({
  state,
  cantSend,
}: Pick<AccountStatus, "state" | "cantSend">) =>
  cannotBeUsed(state) || cantSend === true;

/** Never connected, or without the address it has to be: nothing goes out. */
export const notSetUp = ({ state, address }: Status) =>
  state === "never" || address === null;

/** What to say about an account Google refuses, where reconnecting wouldn't help. */
function refusal(
  account: string,
  { state, stopped }: Status,
  held: string,
): Pick<GoogleWarning, "text" | "noLink"> | null {
  if (state !== "refused") return null;
  const [why, what] =
    stopped?.reason === "gmail-off"
      ? [
          `Google Workspace has Gmail turned off for the ${account} account.`,
          "turn it on",
        ]
      : stopped?.reason === "storage-full"
        ? ["The files account's Google storage is full.", "make room"]
        : stopped?.reason === "drive-full"
          ? [
              "The shared drive has as many files as Google allows.",
              "clear some out",
            ]
          : [
              `Google Workspace doesn't let HQ use the ${account} account.`,
              "allow it",
            ];
  const ask = `Ask whoever manages the chapter's Google Workspace to ${what}.`;
  return {
    text: [why, held, ask].filter(Boolean).join(" "),
    noLink: true,
  };
}

const howMany = (n: number) =>
  n === 1 ? "1 invitation is" : `${n} invitations are`;

/** What email waits for the sending account, and what's due on a coming day. */
function heldEmail(n: number, due: InvitationsDue | null): string {
  if (!due) return n ? `${emails(n)} waiting.` : "";
  const invitations = `${howMany(due.count)} due to go out on ${due.day}`;
  return n
    ? `${emails(n)} waiting, and ${invitations}.`
    : `${invitations}, and won't until this is fixed.`;
}

const why = (account: string, { state }: Status) =>
  state === "broken"
    ? `Google ended its access to the ${account} account.`
    : state === "unreadable"
      ? `Its saved sign-in to the ${account} account doesn't work anymore.`
      : `The ${account} account is connected as the wrong Google account.`;

const sentences = (...all: (string | undefined)[]) =>
  all.filter(Boolean).join(" ");

/**
 * The warning for the accounts that need reconnecting, or null when none does.
 * `due` is the invitations held for a coming day, which aren't late yet.
 */
export function googleWarning(
  status: { sending: Status; calendar: Status; files: Status },
  due: InvitationsDue | null = null,
): GoogleWarning | null {
  const { sending, calendar, files } = status;
  const bad = [sending, calendar, files].filter(cannotWork);
  const unset = aboutSetUp(sending, due);
  const alsoDue =
    cannotWork(sending) && due ? heldEmail(0, due) : (unset?.text ?? "");
  if (bad.some((a) => a.state === "not-working")) {
    return {
      lead: "HQ can't send email.",
      text: sentences(
        "Calendar changes and uploads to shared files have stopped too. Ask the system admin to fix it. The System page tells them how.",
        alsoDue,
      ),
      noLink: true,
    };
  }
  if (bad.length > 1) {
    const lead = "HQ lost its Google connection.";
    if (bad.some((b) => b.state === "refused")) {
      const text = `${bad.length} of HQ's accounts aren't working.`;
      return { lead, text: sentences(text, alsoDue), link: "See why" };
    }
    if (!cannotWork(files)) {
      const text =
        "Email and calendar changes are waiting until it's reconnected.";
      return { lead, text: sentences(text, alsoDue) };
    }
    const all = bad.length === 3;
    const text = bad.every((a) => a.state === "broken")
      ? `Google ended its access to ${all ? "all 3" : "2"} of HQ's accounts.`
      : `${all ? "All 3" : "2"} of HQ's accounts need reconnecting.`;
    return { lead, text: sentences(text, alsoDue) };
  }
  if (cannotWork(sending)) {
    const lead = "HQ can't send email.";
    const held = heldEmail(sending.waiting, due);
    const refused = refusal("sending", sending, held);
    if (refused) return { lead, ...refused };
    const text = cannotBeUsed(sending.state)
      ? sentences(why("sending", sending), held)
      : sentences(
          "It doesn't have permission to send from the sending account.",
          held,
          "Reconnect it, and tick every box on Google's page.",
        );
    return { lead, text };
  }
  const calendarWarning = cannotWork(calendar) ? aboutCalendar(calendar) : null;
  if (unset) {
    return {
      lead: unset.lead,
      text: sentences(unset.text, calendarWarning?.text),
      link: "Connect it",
    };
  }
  if (calendarWarning) return calendarWarning;
  if (cannotWork(files)) {
    const refused = refusal("files", files, "");
    if (refused) return { lead: "HQ can't upload files.", ...refused };
    return {
      lead: "HQ can't upload files.",
      text: `${why("files", files)}${files.state !== "wrong-account" ? " Uploads to shared files are off." : ""}`,
    };
  }
  return null;
}

/**
 * A sending account that isn't set up, once something needs it: a new chapter
 * isn't asked to before.
 */
function aboutSetUp(
  sending: Status,
  due: InvitationsDue | null,
): GoogleWarning | null {
  if (!notSetUp(sending)) return null;
  if (sending.waiting > 0) {
    return {
      lead: "HQ can't send email.",
      text: `The sending account isn't connected. ${heldEmail(sending.waiting, due)}`,
    };
  }
  return (
    due && {
      lead: "HQ can't send email yet.",
      text: `${howMany(due.count)} due to go out on ${due.day}. ${due.count === 1 ? "It" : "They"} won't until the sending account is connected.`,
    }
  );
}

function aboutCalendar(calendar: Status): GoogleWarning {
  const n = calendar.waiting;
  const held = n ? `${changes(n)} waiting.` : "";
  const lead = "HQ can't update calendars.";
  const refused = refusal("calendar", calendar, held);
  if (refused) return { lead, ...refused };
  return { lead, text: sentences(why("calendar", calendar), held) };
}
