import type { InvitationsDue } from "../invitations.ts";
import type { AccountStatus } from "./status.ts";

// The admins' warning when HQ can't use one of its Google accounts: Google ended
// its access, refuses it, or it isn't set up though something needs it. Nobody
// who sees it can fix it, so it says who can.
// Its wording is the designer's.

export type GoogleWarning = { lead: string; text: string };

/** Who fixes it, for everyone but the system admin. */
export const ASK_THE_SYSTEM_ADMIN =
  "Ask the system admin to fix it. The System page tells them how.";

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

type Status = Pick<AccountStatus, "state" | "waiting" | "stopped" | "cantSend">;

/** Under the sending account when it lacks the permission to send. */
export const CANT_SEND =
  "The app doesn't have permission to send email from this account.";
/** When no account can be used, on the System page. */
export const NONE_WORKS =
  "The app can't use any of its Google accounts right now.";
/** The line after it, for anyone but the system admin. */
export const ASK_SYSTEM_ADMIN =
  "A setting the app needs is missing or wrong, and only the system admin can fix it. Ask them to open the System page, which tells them how.";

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

/** Its variable is missing or malformed: nothing goes out. */
export const notSetUp = ({ state }: Pick<AccountStatus, "state">) =>
  state === "never";

/** What to say about an account Google refuses, where new access wouldn't help. */
function refusal(
  account: string,
  { state, stopped }: Status,
  held: string,
): string | null {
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
              `Google Workspace doesn't let the app use the ${account} account.`,
              "allow it",
            ];
  const ask = `Ask whoever manages the chapter's Google Workspace to ${what}.`;
  return sentences(why, held, ask);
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

const ended = (account: string) =>
  `Google ended its access to the ${account} account.`;

const sentences = (...all: (string | undefined)[]) =>
  all.filter(Boolean).join(" ");

/**
 * The warning for the accounts HQ can't use, or null when it can use them all.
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
  // Changes to calendars pile up without a word otherwise.
  const calendarNotSetUp =
    notSetUp(calendar) && calendar.waiting > 0
      ? `The calendar account isn't set up. ${heldChanges(calendar.waiting)}`
      : "";
  if (bad.some((a) => a.state === "not-working")) {
    return {
      lead: "The app can't send email.",
      text: sentences(
        "Calendar changes and uploads to shared files have stopped too.",
        ASK_THE_SYSTEM_ADMIN,
        alsoDue,
      ),
    };
  }
  if (bad.length > 1) {
    const all = bad.length === 3;
    const accounts = `${all ? "All 3" : "2"} of its Google accounts`;
    const text = !bad.every((a) => a.state === "broken")
      ? `${accounts} aren't working.`
      : cannotWork(files)
        ? `Google ended its access to ${accounts.replace("All", "all")}.`
        : "Email and calendar changes are waiting until it's fixed.";
    return {
      lead: "The app lost its Google connection.",
      text: sentences(text, alsoDue, calendarNotSetUp, ASK_THE_SYSTEM_ADMIN),
    };
  }
  if (cannotWork(sending)) {
    const held = heldEmail(sending.waiting, due);
    const refused = refusal("sending", sending, held);
    return {
      lead: "The app can't send email.",
      text: refused
        ? sentences(refused, calendarNotSetUp)
        : sentences(
            cannotBeUsed(sending.state)
              ? ended("sending")
              : "It doesn't have permission to send from the sending account.",
            held,
            calendarNotSetUp,
            ASK_THE_SYSTEM_ADMIN,
          ),
    };
  }
  const calendarText = cannotWork(calendar)
    ? (refusal("calendar", calendar, heldChanges(calendar.waiting)) ??
      sentences(ended("calendar"), heldChanges(calendar.waiting)))
    : calendarNotSetUp;
  const askAboutCalendar = calendar.state !== "refused";
  if (unset) {
    return {
      lead: unset.lead,
      text: sentences(unset.text, calendarText, ASK_THE_SYSTEM_ADMIN),
    };
  }
  if (calendarText) {
    return {
      lead: "The app can't update calendars.",
      text: sentences(
        calendarText,
        cannotWork(files) ? "Uploads to shared files are off." : "",
        askAboutCalendar ? ASK_THE_SYSTEM_ADMIN : "",
      ),
    };
  }
  if (cannotWork(files)) {
    return {
      lead: "The app can't upload files.",
      text:
        refusal("files", files, "") ??
        sentences(
          ended("files"),
          "Uploads to shared files are off.",
          ASK_THE_SYSTEM_ADMIN,
        ),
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
      lead: "The app can't send email.",
      text: `The sending account isn't set up. ${heldEmail(sending.waiting, due)}`,
    };
  }
  return (
    due && {
      lead: "The app can't send email yet.",
      text: `${howMany(due.count)} due to go out on ${due.day}. ${due.count === 1 ? "It" : "They"} won't until the sending account is set up.`,
    }
  );
}

const heldChanges = (n: number) => (n ? `${changes(n)} waiting.` : "");
