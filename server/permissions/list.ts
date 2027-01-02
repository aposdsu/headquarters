// HQ's fixed list of permissions, in its headings and order. Adding one is a code change, so a typo in a
// permission name fails the type check instead of silently refusing.
//
// defaultHolders are who the setup checklist grants it to:
// - "executive-board": the executive board's starter role, granted to the
//   group the chapter marks as its executive board;
// - "chair": the starter "Chair" role, which an admin grants to each chair
//   position (HQ never decides from a position's name which ones are chairs);
// - "event-organiser": the starter "Event organiser" role;
// - "treasurer": the position the chapter names as its treasurer at setup.
// Admins have every permission, so a permission with no default holders
// starts with admins only.

export type DefaultHolder =
  "executive-board" | "chair" | "event-organiser" | "treasurer";

type Entry = {
  readonly name: string;
  readonly label: string;
  readonly heading: string;
  readonly defaultHolders: readonly DefaultHolder[];
};

export const PERMISSIONS = [
  // Members
  p("invite-and-import-members", "Invite and import members", "Members"),
  p("edit-member-details", "Edit member details", "Members"),
  // Adding members by hand, and the full first name and every profile field
  // on any profile.
  p("manage-the-roster", "Manage the roster", "Members"),
  p("change-a-members-status", "Change a member's status", "Members", [
    "executive-board",
  ]),
  p("remove-members", "Remove members", "Members"),
  p("delete-an-account", "Delete an account", "Members", ["executive-board"]),
  p("force-a-password-reset", "Force a password reset", "Members"),
  p("download-csvs", "Download CSVs", "Members", ["executive-board"]),
  p("edit-the-family-tree", "Edit the family tree", "Members", [
    "executive-board",
  ]),
  p("manage-families", "Manage families", "Members", ["executive-board"]),
  // Events
  // Every calendar's events and who edits each calendar, without being listed
  // as one of its editors.
  p("edit-all-calendars", "Edit all calendars", "Events", [
    "executive-board",
    "event-organiser",
  ]),
  p("suggest-events", "Suggest events (needs approval)", "Events"),
  p("close-events", "Close events", "Events"),
  p("share-calendars", "Share calendars", "Events"),
  p("manage-calendars", "Manage calendars", "Events", ["executive-board"]),
  // Requirements and tasks
  p("set-requirements", "Set requirements", "Requirements and tasks", [
    "executive-board",
  ]),
  p("add-credit-by-hand", "Add credit by hand", "Requirements and tasks"),
  p("create-tasks", "Create tasks", "Requirements and tasks", [
    "executive-board",
    "chair",
  ]),
  p("approve-form-answers", "Approve form answers", "Requirements and tasks", [
    "executive-board",
  ]),
  // Money
  p("manage-dues-and-fees", "Manage dues and fees", "Money", ["treasurer"]),
  p("manage-the-ledger", "Manage the ledger", "Money", ["treasurer"]),
  p("manage-the-store", "Manage the store", "Money", ["treasurer"]),
  // Telling people things
  p("post-announcements", "Post announcements", "Telling people things", [
    "executive-board",
    "chair",
  ]),
  p("publish-blog-posts", "Publish blog posts", "Telling people things", [
    "executive-board",
  ]),
  p("email-a-group", "Email a group", "Telling people things"),
  p("manage-shared-files", "Manage shared files", "Telling people things", [
    "executive-board",
  ]),
  // Making the chapter's chats and choosing who can do what in them. It never
  // lets anyone read a chat they aren't in.
  p("manage-chapter-chats", "Manage chapter chats", "Telling people things", [
    "executive-board",
  ]),
  // Chapter
  p("view-reports", "View reports", "Chapter", ["executive-board"]),
  p("manage-groups-and-positions", "Manage groups and positions", "Chapter"),
  p("change-permissions", "Change permissions", "Chapter"),
  // Giving and taking away any role, the admin role included, but never to
  // oneself.
  p("assign-roles", "Assign roles", "Chapter", ["executive-board"]),
  p("see-the-audit-log", "See the audit log", "Chapter"),
  p("change-chapter-settings", "Change chapter settings", "Chapter"),
  p("change-term-dates", "Change term dates", "Chapter"),
  p("change-the-menu", "Change the menu", "Chapter"),
] as const satisfies readonly Entry[];

function p<const N extends string>(
  name: N,
  label: string,
  heading: string,
  defaultHolders: readonly DefaultHolder[] = [],
) {
  return { name, label, heading, defaultHolders };
}

export type Permission = (typeof PERMISSIONS)[number]["name"];

const names: ReadonlySet<string> = new Set(PERMISSIONS.map((e) => e.name));

/** True for a name in the fixed list, such as a value read back from the database. */
export function isPermission(name: string): name is Permission {
  return names.has(name);
}

/** The permissions the setup checklist gives a default holder. */
export function defaultPermissions(holder: DefaultHolder): Permission[] {
  return PERMISSIONS.filter((e) =>
    (e.defaultHolders as readonly DefaultHolder[]).includes(holder),
  ).map((e) => e.name);
}
