// What a notification is, shared by the server and the notifications page.
// Nothing here reads the database or the request, so the browser can import it.

/** The kinds the Filter panel offers, in its order. */
export const NOTIFICATION_CATEGORIES = [
  "events",
  "attendance",
  "tasks",
  "money",
  "announcements",
  "blog",
  "members",
  "system",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  events: "Events and sign-ups",
  attendance: "Attendance and credit",
  tasks: "Tasks",
  money: "Money",
  announcements: "Announcements",
  blog: "Blog",
  members: "Members and access",
  system: "System",
};

/** Buttons a row can carry, for a notification that asks for a decision. */
export const NOTIFICATION_ACTIONS = [
  "accept-spot",
  "decline-spot",
  "mark-done",
] as const;
export type NotificationAction = (typeof NOTIFICATION_ACTIONS)[number];

export const ACTION_LABELS: Record<NotificationAction, string> = {
  "accept-spot": "Accept spot",
  "decline-spot": "Decline",
  "mark-done": "Mark as done",
};

/** The line that replaces a row's buttons once one was used. */
export const ACTION_DONE_TEXT: Record<NotificationAction, string> = {
  "accept-spot": "You accepted the spot.",
  "decline-spot": "You declined the spot.",
  "mark-done": "Marked as done.",
};

/** The icons a notification can show, as Lucide names. */
export const NOTIFICATION_ICONS = [
  "ban",
  "bell",
  "calendar-check",
  "calendar-clock",
  "calendar-plus",
  "calendar-range",
  "calendar-x",
  "car",
  "check-check",
  "circle-alert",
  "circle-check",
  "clipboard-list",
  "clock",
  "file-text",
  "flag",
  "folder",
  "inbox",
  "list-checks",
  "map-pin",
  "megaphone",
  "newspaper",
  "rotate-ccw",
  "shield",
  "shopping-bag",
  "trash-2",
  "wallet",
] as const;
export type NotificationIcon = (typeof NOTIFICATION_ICONS)[number];

/** A piece of a notification's sentence; the subject (an event, a person) is bold. */
export type TextPart = { text: string; bold?: boolean };

export const BANNER_TONES = ["urgent", "warning", "notice"] as const;
export type BannerTone = (typeof BANNER_TONES)[number];

export const PRIORITIES = ["standard", "important"] as const;

export type AnnouncementStyle = {
  /** The banner's tone, or null when the announcement has no banner. */
  tone: BannerTone | null;
  priority: (typeof PRIORITIES)[number];
  /** It also shows as a pop-up. */
  popup: boolean;
  /** It's for the executive board only. */
  execBoard: boolean;
};

/** One notification as the list shows it. Dates are ISO strings so they cross to the browser. */
export type NotificationItem = {
  id: string;
  /** Where it sorts: createdAt then id, used as the list's cursor. */
  cursor: string;
  category: NotificationCategory;
  /** What happened, such as "spot-opened"; Notification settings opens at it. */
  kind: string;
  /** A Lucide name from NOTIFICATION_ICONS; the page falls back to a bell for any other. */
  icon: string;
  parts: TextPart[];
  href: string | null;
  createdAt: string;
  /** Not opened yet when the list was read. */
  isNew: boolean;
  actions: NotificationAction[];
  /** The button the member used, if any. */
  actionDone: NotificationAction | null;
  announcement: AnnouncementStyle | null;
};

/** The list's filters; each narrows the list. */
export type NotificationFilters = {
  /** None means every kind. */
  categories: NotificationCategory[];
  /** Only rows with a button the member hasn't used. */
  needsAction: boolean;
  /** Only Important announcements and ones with a banner or pop-up. */
  important: boolean;
  /** yyyy-mm-dd in the chapter's time zone, inclusive. */
  from: string;
  to: string;
};

export const NO_FILTERS: NotificationFilters = {
  categories: [],
  needsAction: false,
  important: false,
  from: "",
  to: "",
};

/** How many filters are on, for the Filter button's counter. */
export function filterCount(f: NotificationFilters): number {
  return (
    (f.categories.length > 0 ? 1 : 0) +
    (f.needsAction ? 1 : 0) +
    (f.important ? 1 : 0) +
    (f.from ? 1 : 0) +
    (f.to ? 1 : 0)
  );
}

/** The sentence as plain text, as push and email show it. */
export function plainText(parts: readonly TextPart[]): string {
  return parts.map((p) => p.text).join("");
}

/** The list keeps this many months. */
export const KEEP_MONTHS = 12;

/** Where a notification that is unknown, or isn't the member's, sends them: the proxy answers it with HQ's not found page. */
export const NOTIFICATION_GONE = "/notifications/gone";

/** The step a push's job has done for a device, whether it got there or was refused for good. */
export const pushStep = (deviceId: string) => `push:${deviceId}`;

/** Done inside that step when the push service refused the device for good. */
export const refusedStep = (deviceId: string) => `refused:${deviceId}`;

/** Done when a push finds no device left to try: removed since, or refused before. */
export const NO_DEVICE_STEP = "no-device";

/** Whether a push whose job has done these steps had no device to try, or one that refused it for good. */
export const missedOne = (done: readonly string[]) =>
  done.some(
    (step) => step === NO_DEVICE_STEP || step.startsWith(refusedStep("")),
  );

/** Whether a push whose job has done these steps got to any device. */
export const reachedOne = (done: readonly string[]) =>
  done.some(
    (step) =>
      step.startsWith(pushStep("")) &&
      !done.includes(refusedStep(step.slice(pushStep("").length))),
  );
