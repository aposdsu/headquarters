import { cache } from "react";
import { z } from "zod";
import { APP_NAME_ERRORS, APP_NAME_MAX } from "../lib/app-name.ts";
import {
  DOMAIN,
  DOMAIN_ERROR,
  normalizeDomain,
} from "../lib/workspace-domain.ts";
import type { Database } from "./db/index.ts";
import { chapterSettings } from "./db/schema.ts";

// The chapter's settings: everything another chapter
// would change lives here or in environment variables, never in the code.
// Each setting has a neutral default, used until the chapter saves its own.

/** The choices for who gets the task to close an event. */
export const CLOSE_TASK_TO = [
  "organiser-and-chairs",
  "everyone-who-can-close",
] as const;

export type ChapterSettings = {
  /** The chapter's short name, as in "APO's app" in an invitation. */
  name: string;
  /**
   * The app's whole name, as members see it: in the menu, on the sign-in
   * pages, in emails and in the browser tab. Read it with appName.
   */
  appName: string;
  /** An IANA time zone, such as "America/New_York". Dates show in it. */
  timeZone: string;
  /** "#RRGGBB". Only for the logo mark, app icon and splash screen. */
  color: string;
  /** The logo's file in storage, or null for no logo. */
  logoFileKey: string | null;
  /** Where replies to automatic emails go; the sending account when it's empty. */
  contactEmail: string | null;
  /** The chapter's Google Workspace domain. */
  workspaceDomain: string | null;
  /** The Drive folder uploaded shared files go in, which the system admin chose. */
  sharedFileUploadFolderId: string | null;
  /** The name app email is sent from, or null for the app's name. */
  senderName: string | null;
  /** An event's organiser and chairs may change, cancel and delete it without edit access to its calendar. */
  chairsCanEditEvents: boolean;
  /** An event may be cancelled once it has started, taking back the credit it gave. */
  cancelAfterStart: boolean;
  /**
   * Closing an event needs a second person's approval before members get
   * their credit.
   */
  closeNeedsApproval: boolean;
  /** Organisers can give chosen chairs extra credit, given at the close. */
  chairCredit: boolean;
  /** How many days before the term ends members who are behind get the "You're behind" email. */
  behindEmailDays: number;
  /** Percentage requirements show what's done so far, not the whole term. */
  progressSoFar: boolean;
  /** Who gets the task to close an event once it has ended. */
  closeTaskTo: (typeof CLOSE_TASK_TO)[number];
  /**
   * Profiles and positions' pages show who was taken off a position while its
   * term ran, with the dates. HQ keeps those whichever it is.
   */
  showEndedPositions: boolean;
};

export const CHAPTER_SETTING_DEFAULTS: Readonly<ChapterSettings> = {
  // Placeholder copy, not yet worded by the designer.
  name: "Chapter",
  appName: "Chapter App",
  timeZone: "UTC",
  // The app's default text color: neutral until the chapter picks its color.
  color: "#1F2328",
  logoFileKey: null,
  contactEmail: null,
  workspaceDomain: null,
  sharedFileUploadFolderId: null,
  senderName: null,
  chairsCanEditEvents: false,
  cancelAfterStart: false,
  closeNeedsApproval: false,
  chairCredit: false,
  behindEmailDays: 14,
  progressSoFar: false,
  closeTaskTo: "organiser-and-chairs",
  showEndedPositions: true,
};

export type ChapterSettingName = keyof ChapterSettings;

/** Each setting's name in words, for the audit log. */
export const CHAPTER_SETTING_LABELS: Record<ChapterSettingName, string> = {
  name: "name",
  appName: "app name",
  timeZone: "time zone",
  color: "color",
  logoFileKey: "logo",
  contactEmail: "address for replies",
  workspaceDomain: "Google Workspace domain",
  sharedFileUploadFolderId: "shared file upload folder",
  senderName: "sender name",
  chairsCanEditEvents: "chairs editing their events",
  cancelAfterStart: "cancelling events after they start",
  closeNeedsApproval: "second approval for closing events",
  chairCredit: "extra credit for chairs",
  behindEmailDays: "days before the term ends for the behind email",
  progressSoFar: "how percentage requirements show",
  closeTaskTo: "who gets the Close task",
  showEndedPositions: "positions members were taken off",
};

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const EMAIL_ERROR = "Enter an email address, like name@example.com.";
const driveId = z.string().regex(/^[\w-]{10,200}$/);

/**
 * What a chapter can save for each setting. Null puts a setting back to its
 * default (only for the ones whose default is "not set").
 */
export const chapterSettingsSchema = z.object({
  // Short enough for the app bar.
  name: z
    .string()
    .trim()
    .min(1, "Enter the chapter's name.")
    .max(24, "Keep the name to 24 characters or fewer."),
  appName: z
    .string()
    .trim()
    .min(1, APP_NAME_ERRORS.empty)
    .max(APP_NAME_MAX, APP_NAME_ERRORS.long),
  timeZone: z.string().trim().max(64).refine(isTimeZone, "Unknown time zone."),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i, "Enter a color like #003087.")
    .transform((c) => c.toUpperCase()),
  logoFileKey: z.string().trim().min(1).max(500).nullable(),
  contactEmail: z
    .string()
    .trim()
    .pipe(z.email(EMAIL_ERROR).max(254, EMAIL_ERROR))
    .nullable(),
  workspaceDomain: z
    .string()
    .transform(normalizeDomain)
    .pipe(z.string().max(253, DOMAIN_ERROR).regex(DOMAIN, DOMAIN_ERROR))
    .nullable(),
  sharedFileUploadFolderId: driveId.nullable(),
  senderName: z.string().trim().min(1).max(80).nullable(),
  chairsCanEditEvents: z.boolean(),
  cancelAfterStart: z.boolean(),
  closeNeedsApproval: z.boolean(),
  chairCredit: z.boolean(),
  behindEmailDays: z
    .number()
    // Placeholder copy, not yet worded by the designer.
    .int("Enter a whole number of days.")
    .min(1, "Enter at least 1 day.")
    .max(60, "Enter 60 days or fewer."),
  progressSoFar: z.boolean(),
  closeTaskTo: z.enum(CLOSE_TASK_TO),
  showEndedPositions: z.boolean(),
}) satisfies z.ZodType<ChapterSettings>;

/**
 * The chapter's settings, with the default for each one it hasn't saved. While
 * a page is drawn they're read once, however many of its parts ask (React's
 * per-request cache). An action or a job reads them each time it asks.
 */
export const getChapterSettings = cache(async function getChapterSettings(
  db: Database,
): Promise<ChapterSettings> {
  const rows = await db.select().from(chapterSettings);
  const settings: ChapterSettings = { ...CHAPTER_SETTING_DEFAULTS };
  for (const { name, value } of rows) {
    if (!(name in settings)) continue;
    // Each value is saved as text: a yes-or-no setting as "true" or "false", a number as its digits.
    const kind = typeof CHAPTER_SETTING_DEFAULTS[name as ChapterSettingName];
    (settings as Record<string, string | boolean | number | null>)[name] =
      kind === "boolean"
        ? value === "true"
        : kind === "number"
          ? Number(value)
          : value;
  }
  if (!rows.some((r) => r.name === "appName")) {
    // Saved before the app's name was typed whole, the chapter's name came
    // first and "App" after it. Until either is saved, the chapter's name
    // set with the hosting names it, as the pages made in advance do, so the
    // sign-in page keeps the name Google's sign-in screen shows.
    const chapter = rows.some((r) => r.name === "name")
      ? settings.name
      : process.env.CHAPTER_NAME?.trim();
    if (chapter) settings.appName = `${chapter} App`;
  }
  return settings;
});

/** The app's name, as members see it. */
export function appName(settings: Pick<ChapterSettings, "appName">): string {
  return settings.appName;
}

// The text color on the chapter's color; in lib so the browser can use it too.
export { onChapterColor } from "../lib/chapter-color.ts";
