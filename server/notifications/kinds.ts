// The kinds of notification a member chooses push and email for, with where
// each starts. Nothing here reads the database or the request, so the browser
// can import it. A new notification goes under a row here; a typo in its
// name then fails the type check instead of ignoring the member's choice.

export const CHANNELS = ["push", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

/** The table's group rows, in its order. */
export const SETTING_GROUPS = [
  { id: "events", label: "Events" },
  { id: "progress", label: "Progress" },
  { id: "tasks", label: "Tasks and forms" },
  { id: "money", label: "Money" },
  { id: "messages", label: "Messages" },
  { id: "news", label: "Chapter news" },
  { id: "officers", label: "For officers" },
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number]["id"];

type Row = {
  id: string;
  group: SettingGroup;
  label: string;
  /** The row's second line. */
  detail?: string;
  push: boolean;
  email: boolean;
  /** Only email: the Push column shows a dash and the choice can't be saved. */
  emailOnly?: true;
  /** What happened, as a notification's `kind` says it. */
  happenings: readonly string[];
  /**
   * In "You won't get emails about … anymore." Placeholder copy except
   * "meeting minutes", "new messages" and "reported messages", not yet worded
   * by the designer.
   */
  about: string;
  /** The row shows only while this feature is on. */
  feature?:
    | "events"
    | "google-calendars"
    | "minutes"
    | "requirements"
    | "subscribed-calendars"
    | "blog"
    | "dues"
    | "start-a-term"
    | "messages";
  /** The row shows only to someone holding this permission. */
  permission?:
    | "suggest-events"
    | "edit-all-calendars"
    | "approve-form-answers"
    | "manage-shared-files"
    | "close-events"
    | "manage-calendars"
    | "publish-blog-posts"
    | "manage-dues-and-fees"
    | "change-chapter-settings"
    | "change-term-dates";
  /** The row shows only to admins and the executive board: who they are, not a permission. */
  boardOnly?: true;
};

const ROWS = [
  {
    id: "event-changed",
    group: "events",
    label: "An event you signed up for is moved or changed",
    push: true,
    email: true,
    happenings: ["event-moved"],
    about: "events being moved or changed",
    feature: "events",
  },
  {
    id: "event-cancelled",
    group: "events",
    label: "An event you signed up for is cancelled",
    push: true,
    email: true,
    happenings: ["event-cancelled"],
    about: "events being cancelled",
    feature: "events",
  },
  {
    id: "event-deleted",
    group: "events",
    label: "An event you signed up for is deleted",
    push: true,
    email: true,
    happenings: ["event-deleted"],
    about: "events being deleted",
    feature: "events",
  },
  {
    id: "sign-up",
    group: "events",
    label: "Your sign-up is confirmed, or a spot opens for you",
    push: true,
    email: false,
    happenings: [
      "sign-up-confirmed",
      "spot-opened",
      "spot-gone",
      "driver-stopped",
      "taken-off-list",
    ],
    about: "your sign-ups and open spots",
    feature: "events",
  },
  {
    id: "event-reminder",
    group: "events",
    label: "An event you signed up for is coming up",
    push: true,
    email: true,
    happenings: ["event-reminder"],
    about: "events coming up",
    feature: "events",
  },
  {
    id: "suggestion-answered",
    group: "events",
    label: "An event you suggested is approved or declined",
    push: true,
    email: true,
    happenings: ["suggestion-approved", "suggestion-declined"],
    about: "your suggested events",
    feature: "events",
    permission: "suggest-events",
  },
  {
    id: "weekly-events",
    group: "events",
    label: "This week's events",
    detail:
      "Every Sunday at 6:00 PM, your events in the coming week and others you can sign up for.",
    push: false,
    email: true,
    emailOnly: true,
    // Never a notification in HQ, only the Sunday email.
    happenings: ["weekly-events"],
    about: "this week's events",
    feature: "events",
  },
  {
    id: "credit",
    group: "progress",
    label: "Attendance or credit changes",
    detail: "Approved, rejected, added or removed",
    push: false,
    email: false,
    happenings: [
      "attendance-approved",
      "attendance-rejected",
      "attendance-excused",
      "credit-added",
      "credit-removed",
    ],
    about: "attendance or credit changes",
    feature: "requirements",
  },
  {
    id: "behind",
    group: "progress",
    label: "You're falling behind on a requirement",
    push: true,
    email: true,
    happenings: ["falling-behind"],
    about: "falling behind on a requirement",
    feature: "requirements",
  },
  {
    id: "task-added",
    group: "tasks",
    label: "A task is added for you",
    push: true,
    email: false,
    happenings: ["task-added"],
    about: "new tasks",
  },
  {
    id: "task-due",
    group: "tasks",
    label: "A task is coming due or is overdue",
    push: true,
    email: true,
    happenings: ["task-due", "task-overdue"],
    about: "tasks coming due or overdue",
  },
  {
    id: "form-answered",
    group: "tasks",
    label: "A form you sent is approved or sent back",
    detail: "Or reopened after it was approved",
    push: true,
    email: false,
    happenings: ["form-approved", "form-sent-back", "form-reopened"],
    about: "your forms being approved or sent back",
  },
  {
    id: "dues",
    group: "money",
    label: "Dues are coming due, or a late fee is added",
    push: true,
    email: true,
    happenings: ["dues", "late-fee"],
    about: "dues and late fees",
  },
  {
    id: "store-order",
    group: "money",
    label: "A store order is marked paid",
    push: false,
    email: true,
    happenings: ["store-order-paid"],
    about: "store orders being marked paid",
  },
  {
    id: "announcement",
    group: "news",
    label: "An announcement is posted",
    detail: "One with an Urgent banner always comes as push.",
    push: false,
    email: false,
    happenings: ["announcement"],
    about: "announcements",
  },
  {
    id: "blog-post",
    group: "news",
    label: "A blog post is published",
    push: false,
    email: false,
    happenings: ["blog-post-published"],
    // Placeholder copy, not yet worded by the designer.
    about: "new blog posts",
    feature: "blog",
  },
  {
    id: "own-blog-post",
    group: "news",
    label: "Your blog post is published or sent back",
    push: true,
    email: true,
    happenings: ["own-blog-post-published", "own-blog-post-sent-back"],
    // Placeholder copy, not yet worded by the designer.
    about: "your blog posts being published or sent back",
    feature: "blog",
  },
  {
    id: "minutes",
    group: "news",
    label: "Meeting minutes are posted or updated",
    push: false,
    email: false,
    happenings: ["minutes-posted", "minutes-updated"],
    about: "meeting minutes",
    feature: "minutes",
  },
  {
    id: "file-added",
    group: "news",
    label: "A file is added to shared files",
    push: false,
    email: false,
    happenings: ["file-added"],
    about: "new shared files",
  },
  {
    id: "file-broken",
    group: "news",
    label: "A file you shared stopped opening",
    push: true,
    email: true,
    happenings: ["file-stopped-opening"],
    about: "shared files that stop opening",
    permission: "manage-shared-files",
  },
  {
    id: "message",
    group: "messages",
    label: "Someone messages you",
    detail:
      "The email comes at most once a day, in the morning, if you haven't opened it by then.",
    push: true,
    email: false,
    // Never a notification in HQ: Messages has its own list and count.
    happenings: ["message-unread"],
    about: "new messages",
    feature: "messages",
  },
  {
    id: "message-reported",
    group: "officers",
    label: "A member reports a message",
    push: true,
    email: true,
    happenings: ["message-reported"],
    about: "reported messages",
    feature: "messages",
    boardOnly: true,
  },
  {
    id: "event-to-close",
    group: "officers",
    label: "An event is waiting for you to close it",
    push: true,
    email: false,
    happenings: ["event-to-close"],
    about: "events waiting to be closed",
    feature: "events",
    // Also shown to anyone who organises or chairs an event.
    permission: "close-events",
  },
  {
    id: "form-to-approve",
    group: "officers",
    label: "A form is waiting for your approval",
    push: true,
    email: false,
    happenings: ["form-to-approve"],
    about: "forms waiting for your approval",
    permission: "approve-form-answers",
  },
  {
    id: "blog-post-to-approve",
    group: "officers",
    label: "A blog post is waiting for your approval",
    push: true,
    email: false,
    happenings: ["blog-post-to-approve"],
    // Placeholder copy, not yet worded by the designer.
    about: "blog posts waiting for your approval",
    feature: "blog",
    permission: "publish-blog-posts",
  },
  {
    id: "calendar-unreadable",
    group: "officers",
    label: "A subscribed calendar can't be read",
    push: true,
    email: false,
    happenings: ["calendar-unreadable"],
    about: "subscribed calendars that can't be read",
    feature: "subscribed-calendars",
    permission: "manage-calendars",
  },
  {
    id: "google-calendars-missing",
    group: "officers",
    label: "A chapter calendar goes missing in Google",
    push: true,
    email: false,
    happenings: ["google-calendars-missing"],
    about: "chapter calendars missing from Google",
    feature: "google-calendars",
    permission: "manage-calendars",
  },
  {
    id: "event-suggested",
    group: "officers",
    label: "An event is suggested",
    push: true,
    email: false,
    happenings: ["event-suggested"],
    about: "suggested events",
    feature: "events",
    permission: "edit-all-calendars",
  },
  {
    id: "event-to-approve",
    group: "officers",
    label: "A closed event is waiting for your approval",
    push: true,
    email: false,
    happenings: ["event-to-approve"],
    // Placeholder copy, not yet worded by the designer.
    about: "closed events waiting for your approval",
    feature: "events",
    // Also shown to anyone who organises an event.
    permission: "close-events",
  },
  {
    id: "new-term",
    group: "officers",
    label: "A new term needs you",
    detail:
      "To review before it starts, started without a review, or missing after the last one",
    push: true,
    email: true,
    happenings: ["term-review-due", "term-started-unreviewed", "no-next-term"],
    about: "new terms that need you",
    feature: "start-a-term",
    permission: "change-chapter-settings",
  },
  {
    id: "requirements-start-due",
    group: "officers",
    // Placeholder copy, not yet worded by the designer.
    label: "A term needs the day its requirements start",
    push: true,
    email: true,
    happenings: ["requirements-start-due"],
    // Placeholder copy, not yet worded by the designer.
    about: "choosing the day requirements start",
    feature: "requirements",
    permission: "change-term-dates",
  },
  {
    id: "paid-more-than-owed",
    group: "officers",
    label: "A member has paid more than they owe",
    push: true,
    email: true,
    happenings: ["paid-more-than-owed"],
    about: "members who have paid more than they owe",
    feature: "dues",
    permission: "manage-dues-and-fees",
  },
] as const satisfies readonly Row[];

export type SettingKind = (typeof ROWS)[number]["id"];
/** What happened, such as "spot-opened": a notification's `kind`. */
export type NotificationKind =
  (typeof ROWS)[number]["happenings"][number] | (typeof IN_HQ_ONLY)[number];

/** What's only ever told in HQ, never pushed or emailed, so it has no row. */
const IN_HQ_ONLY = ["report-looked-at", "sending-changed"] as const;
export const isInHqOnly = (kind: string) =>
  (IN_HQ_ONLY as readonly string[]).includes(kind);

export const SETTING_KINDS: readonly (Row & { id: SettingKind })[] = ROWS;
export const SETTING_IDS = ROWS.map((r) => r.id) as [
  SettingKind,
  ...SettingKind[],
];

/** The row a notification's kind comes under. */
export function settingFor(
  kind: string,
): (Row & { id: SettingKind }) | undefined {
  return SETTING_KINDS.find((r) => r.happenings.includes(kind));
}

export type Choice = Record<Channel, boolean>;
export type Choices = Record<SettingKind, Choice>;
