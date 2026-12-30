// What goes first when a lot is waiting. Each list names kinds of outbox row,
// and the kinds of email they send where those differ. A list and not an
// import of each kind: the files that name them need this one.

/**
 * Asks a service that refused HQ whether it still does. Before the work that
 * waits on the answer: after it, only work that was refused itself would be
 * left to go, and would stop the rest again.
 */
const ASKING = ["ask-again"];

/** The moment held invitations are due: it comes before the invitations. */
const OPENING = ["invitations-open"];

/** Someone is at a screen waiting for it, or has to know at once. */
const AT_ONCE = [
  "password-reset-email",
  "password-changed-email",
  "two-step-code-email",
  "two-step-reset-email",
  "system-admin-sign-in-email",
  "system-admin-link-email",
  "google-sign-in-email",
  "google-calendar-email",
  "email-change-confirm",
  "email-change-notice",
  "email-changed",
  // Someone was signed out or lost Messages, and is still connected to it.
  "messages-follow",
  "messages-access",
  // The messages service needs the app's address before it hears of anyone.
  "messages-settings",
];

/** Invitations sent by hand, and what replaces one. */
const INVITING = ["invite-email", "invitation-moved"];

/** An import's invitations: many, but ahead of every other email. */
const MANY_INVITATIONS = ["invite-email-batch"];

/** Emails that can go to the whole chapter, one row each or many in a row. */
const TO_MANY = [
  "notification-email",
  "group-email",
  "weekly-events",
  "event-cancelled-email",
  "event-changed-notice",
];

export const PRIORITY_KINDS = [
  ...ASKING,
  ...OPENING,
  ...AT_ONCE,
  ...INVITING,
  ...MANY_INVITATIONS,
  ...TO_MANY,
];

// Anything named in no list, such as a push or a calendar change, is quick,
// so it goes before the emails that take minutes.
function rank(kind: string): number {
  if (ASKING.includes(kind) || OPENING.includes(kind)) return 0;
  if (AT_ONCE.includes(kind) || INVITING.includes(kind)) return 1;
  if (MANY_INVITATIONS.includes(kind)) return 3;
  return TO_MANY.includes(kind) ? 4 : 2;
}

/** Pending rows in the order they go, keeping the order given within each. */
export function inOrder<
  T extends { kind: string; leftToSweep: boolean; wasRefused?: boolean },
>(rows: readonly T[]): T[] {
  // Only the daily sweep has any left to it, and it has one try at them. Work
  // that was refused itself comes after all the rest (outbox.ts), but for what
  // someone is waiting for: a code would stop working before its turn.
  const place = (row: T) =>
    row.wasRefused && !AT_ONCE.includes(row.kind)
      ? 100
      : rank(row.kind) - (row.leftToSweep ? 10 : 0);
  return [...rows].sort((a, b) => place(a) - place(b));
}

export type Turn = "at-once" | "invitation" | "rest";

/** How soon an email of this kind gets its turn to be sent. */
export function turnFor(emailKind: string): Turn {
  if (AT_ONCE.includes(emailKind)) return "at-once";
  return INVITING.includes(emailKind) ? "invitation" : "rest";
}
