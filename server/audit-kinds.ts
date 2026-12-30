// The audit log's "Kind of change" filter: each kind is the actions whose
// names start with one of its prefixes. An action outside every kind still
// shows under "All changes".

export const KINDS = [
  {
    value: "signups",
    label: "Sign-ups and attendance",
    prefixes: ["signups.", "attendance."],
  },
  { value: "credit", label: "Credit", prefixes: ["credit."] },
  { value: "events", label: "Events", prefixes: ["events."] },
  {
    value: "members",
    label: "Members and profiles",
    prefixes: ["members.", "account-types."],
  },
  {
    value: "permissions",
    label: "Permissions and positions",
    prefixes: [
      "groups.",
      "permissions.",
      "positions.",
      "roles.",
      "grants.",
      "setup.",
      "transitions.",
    ],
  },
  { value: "money", label: "Money", prefixes: ["money.", "payments."] },
  {
    value: "settings",
    label: "Settings",
    prefixes: [
      "chapter-settings.",
      // Nothing writes these now; past entries keep their kind.
      "graduation.",
      "menu.",
      "terms.",
      "requirements.",
      "google-",
      "feature-switches.",
      "notification-settings.",
      "privacy.",
    ],
  },
  {
    value: "security",
    label: "Sign-in and security",
    prefixes: ["sign-in.", "accounts."],
  },
  {
    value: "messages",
    label: "Messages",
    prefixes: [
      "chapter-chats.",
      "message-reports.",
      "message-settings.",
      "messages.",
    ],
    // Offered only to someone the feature is on for.
    feature: "messages",
  },
] as const;

export type Kind = (typeof KINDS)[number]["value"];

/** The "Dates" filter's choices; "custom" uses the From and To dates. */
export const DATE_CHOICES = [
  { value: "any", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "term", label: "This term" },
  { value: "custom", label: "Choose dates…" },
] as const;

export type DateChoice = (typeof DATE_CHOICES)[number]["value"];

export function isDateChoice(value: string): value is DateChoice {
  return DATE_CHOICES.some((d) => d.value === value);
}

/**
 * Who can make a change: a member, the system admin login, a developer
 * running a command against the database, or HQ itself (a timed rule such as
 * the daily sweep). Every audit entry records one.
 */
export const ACTOR_KINDS = [
  "member",
  "system-admin",
  "developer",
  "hq",
] as const;

export type ActorKind = (typeof ACTOR_KINDS)[number];

/** The person filter's value for the system admin's changes. */
export const SYSTEM_ADMIN = "system-admin";

/** The person filter's value for changes HQ made itself. */
export const HQ = "hq";
export const DEVELOPER = "developer";

/**
 * A sentence never names who made the change, since the log shows that beside
 * it. Older command entries start with "A developer ", so it's taken off.
 */
export function withoutActor(summary: string): string {
  const what = summary.replace(/^A developer /, "");
  return what.charAt(0).toUpperCase() + what.slice(1);
}
