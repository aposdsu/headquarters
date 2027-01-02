import type { Feature } from "./features/list.ts";

/**
 * The log's Type column and filter: each type is the record types it covers,
 * and the actions that make an entry that type whatever its record (making
 * someone an admin changes a member, but it's an admin change). A type that
 * belongs to a feature is offered only to someone it's on for.
 */
export type AuditType = {
  value: string;
  label: string;
  recordTypes: readonly string[];
  /** Action name prefixes, which win over the record type. */
  actions?: readonly string[];
  feature?: Feature;
};

export const AUDIT_TYPES: readonly AuditType[] = [
  {
    value: "setting",
    label: "Setting",
    recordTypes: [
      "chapter-settings",
      "upload-settings",
      "alert-settings",
      "two-step-settings",
      "message-settings",
      "late-fees",
    ],
  },
  { value: "admin", label: "Admin", recordTypes: [], actions: ["admins."] },
  { value: "member", label: "Member", recordTypes: ["member"] },
  { value: "event", label: "Event", recordTypes: ["event"], feature: "events" },
  { value: "task", label: "Task", recordTypes: ["task"], feature: "tasks" },
  {
    value: "report",
    label: "Report",
    recordTypes: ["report"],
    feature: "reports",
  },
  {
    value: "stored_file",
    label: "Stored file",
    recordTypes: ["stored_file", "unrecorded_file"],
  },
  {
    value: "system-admin",
    label: "System admin",
    recordTypes: ["system-admin"],
  },
  {
    value: "announcement",
    label: "Announcement",
    recordTypes: ["announcement"],
    feature: "announcements",
  },
  { value: "term", label: "Term", recordTypes: ["term"] },
  {
    value: "shared-file",
    label: "Shared file",
    recordTypes: ["shared-file"],
    feature: "shared-files",
  },
  {
    value: "shared-file-folder",
    label: "Folder",
    recordTypes: ["shared-file-folder"],
    feature: "shared-files",
  },
  {
    value: "position",
    label: "Position",
    recordTypes: ["position"],
    feature: "groups-and-positions",
  },
  {
    value: "chat",
    label: "Chapter chat",
    recordTypes: ["chat"],
    feature: "messages",
  },
  {
    value: "message-report",
    label: "Message report",
    recordTypes: ["message-report"],
    feature: "messages",
  },
  {
    value: "profile-field",
    label: "Profile field",
    recordTypes: ["profile-field"],
  },
  {
    value: "store-order",
    label: "Store order",
    recordTypes: ["store-order"],
    feature: "store",
  },
  {
    value: "store-item",
    label: "Store item",
    recordTypes: ["store-item"],
    feature: "store",
  },
  {
    value: "requirement",
    label: "Requirement",
    recordTypes: ["requirement"],
    feature: "requirements",
  },
  {
    value: "payment",
    label: "Payment",
    recordTypes: ["payment"],
    feature: "dues",
  },
  {
    value: "ledger-entry",
    label: "Ledger entry",
    recordTypes: ["ledger-entry"],
    feature: "ledger",
  },
  {
    value: "grant",
    label: "Grant",
    recordTypes: ["grant"],
    feature: "roles-and-grants",
  },
  { value: "fee", label: "Fee", recordTypes: ["fee"], feature: "dues" },
  {
    value: "event_guest",
    label: "Guest",
    recordTypes: ["event_guest"],
    feature: "guests",
  },
  {
    value: "role",
    label: "Role",
    recordTypes: ["role"],
    feature: "roles-and-grants",
  },
  {
    value: "notification",
    label: "Notification",
    recordTypes: ["notification"],
  },
  {
    value: "import",
    label: "Import",
    recordTypes: ["import"],
    feature: "apoonline-import",
  },
  {
    value: "group",
    label: "Group",
    recordTypes: ["group"],
    feature: "groups-and-positions",
  },
  {
    value: "feature-switch",
    label: "Feature switch",
    recordTypes: ["feature-switch"],
  },
  {
    value: "event_file",
    label: "Event file",
    recordTypes: ["event_file"],
    feature: "events",
  },
  {
    value: "drive-file",
    label: "Google Drive file",
    recordTypes: ["drive-file"],
    feature: "shared-files",
  },
  {
    value: "credit",
    label: "Credit",
    recordTypes: ["credit"],
    feature: "requirements",
  },
  {
    value: "calendar",
    label: "Calendar",
    recordTypes: ["calendar"],
    feature: "events",
  },
  {
    value: "saved-filter",
    label: "Saved filter",
    recordTypes: ["saved-filter"],
    feature: "member-filters",
  },
  { value: "menu-page", label: "Menu page", recordTypes: ["menu-page"] },
  { value: "menu-link", label: "Menu link", recordTypes: ["menu-link"] },
  {
    value: "member-preference",
    label: "Preference",
    recordTypes: ["member-preference"],
  },
  {
    value: "group-email",
    label: "Group email",
    recordTypes: ["group-email"],
    feature: "group-email",
  },
  {
    value: "graduation-order",
    label: "Graduation order",
    recordTypes: ["graduation-order"],
  },
  {
    value: "family",
    label: "Family",
    recordTypes: ["family"],
    feature: "family-tree",
  },
  {
    value: "event-link",
    label: "Event link",
    recordTypes: ["event-link"],
    feature: "linked-events",
  },
  { value: "dues", label: "Dues", recordTypes: ["dues"], feature: "dues" },
  {
    value: "budget",
    label: "Budget",
    recordTypes: ["budget"],
    feature: "ledger",
  },
  {
    value: "blog_post",
    label: "Blog post",
    recordTypes: ["blog_post"],
    feature: "blog",
  },
  {
    value: "blog_category",
    label: "Blog category",
    recordTypes: ["blog_category"],
    feature: "blog",
  },
  {
    value: "account-type",
    label: "Account type",
    recordTypes: ["account-type"],
  },
  {
    value: "service-account",
    label: "Service account",
    recordTypes: ["service-account"],
  },
  { value: "bug report", label: "Bug report", recordTypes: ["bug report"] },
  {
    value: "event_draft",
    label: "Event draft",
    recordTypes: ["event_draft"],
    feature: "events",
  },
];

const TYPE_OF_RECORD = new Map(
  AUDIT_TYPES.flatMap((t) => t.recordTypes.map((r) => [r, t] as const)),
);

/** The type an entry is filed under, or null for a record type none covers. */
export function typeOf(entry: {
  action: string;
  recordType: string;
}): AuditType | null {
  return (
    AUDIT_TYPES.find((t) =>
      t.actions?.some((p) => entry.action.startsWith(p)),
    ) ??
    TYPE_OF_RECORD.get(entry.recordType) ??
    null
  );
}

/** An entry's Type label, in sentence case when no type names it. */
export function typeLabel(entry: {
  action: string;
  recordType: string;
}): string {
  const known = typeOf(entry);
  if (known) return known.label;
  const words = entry.recordType.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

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

/**
 * What the maker of a change was then. A member is an admin or a member;
 * anyone else's role is their kind.
 */
export const ACTOR_ROLES = [
  "admin",
  "member",
  "system-admin",
  "developer",
  "hq",
] as const;

export type ActorRole = (typeof ACTOR_ROLES)[number];

export const ROLE_LABELS: Record<ActorRole, string> = {
  admin: "Admin",
  member: "Member",
  "system-admin": "System admin",
  developer: "Developer",
  hq: "App",
};

/**
 * An action in one verb, as the log's Action column shows it. A short, closed
 * set, so the column can be filtered and sorted.
 */
export const AUDIT_VERBS = [
  "added",
  "changed",
  "deleted",
  "removed",
  "reset",
  "approved",
  "downloaded",
  "sent",
] as const;

export type AuditVerb = (typeof AUDIT_VERBS)[number];

export const VERB_LABELS: Record<AuditVerb, string> = {
  added: "Added",
  changed: "Changed",
  deleted: "Deleted",
  removed: "Removed",
  reset: "Reset",
  approved: "Approved",
  downloaded: "Downloaded",
  sent: "Sent",
};

// An action's verb from the first word of its last part ("groups.add-member"
// is "add"). Anything not named here changes something.
const VERB_OF_WORD: Record<string, AuditVerb> = {
  add: "added",
  create: "added",
  new: "added",
  invite: "added",
  upload: "added",
  post: "added",
  onboard: "added",
  delete: "deleted",
  discard: "deleted",
  remove: "removed",
  unlink: "removed",
  unshare: "removed",
  disconnect: "removed",
  leave: "removed",
  reset: "reset",
  approve: "approved",
  accept: "approved",
  download: "downloaded",
};

// Actions whose last word says something else.
const VERB_OF_ACTION: Record<string, AuditVerb> = {
  "members.finish-deletion": "deleted",
  "members.add-first": "added",
  "system-admin.create": "added",
  "group-email.send": "sent",
};

/** The one verb an action is filed under. */
export function verbOf(action: string): AuditVerb {
  const own = VERB_OF_ACTION[action];
  if (own) return own;
  const word = (action.split(".").at(-1) ?? "").split("-")[0] ?? "";
  return VERB_OF_WORD[word] ?? "changed";
}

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

/** The log's columns that sort, by their id. */
export const AUDIT_SORTS = [
  "time",
  "person",
  "action",
  "record",
  "type",
] as const;
export type AuditSort = (typeof AUDIT_SORTS)[number];

/** Which way each column sorts first: time newest first, words A to Z. */
export const FIRST_DIRECTION: Record<AuditSort, "asc" | "desc"> = {
  time: "desc",
  person: "asc",
  action: "asc",
  record: "asc",
  type: "asc",
};

export const AUDIT_GROUPS = ["none", "day", "person", "record"] as const;
export type AuditGroup = (typeof AUDIT_GROUPS)[number];

/** Every column of the log, by id, in its order. */
export const AUDIT_COLUMNS = [
  "time",
  "person",
  "role",
  "action",
  "type",
  "record",
  "field",
  "before",
  "after",
] as const;
export type AuditColumn = (typeof AUDIT_COLUMNS)[number];

/** The columns shown until someone chooses; Time and Action always show. */
export const AUDIT_FIRST_COLUMNS: readonly AuditColumn[] = [
  "time",
  "person",
  "action",
  "record",
  "field",
  "before",
  "after",
];
