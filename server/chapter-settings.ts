import { z } from "zod";
import type { Database } from "./db/index.ts";
import { chapterSettings } from "./db/schema.ts";

// The chapter's settings (#30, docs/adr/0003): everything another chapter
// would change lives here or in environment variables, never in the code.
// Each setting has a neutral default, used until the chapter saves its own.

export type ChapterSettings = {
  /** Shown as "[name] HQ" (appName). */
  name: string;
  /** An IANA time zone, such as "America/New_York". Dates show in it. */
  timeZone: string;
  /** "#RRGGBB". Only for the logo mark, app icon and splash screen (DESIGN.md › Chapter Color). */
  color: string;
  /** The logo's file in storage, or null for no logo. */
  logoFileKey: string | null;
  /** Where replies to automatic emails go (docs/adr/0007). */
  contactEmail: string | null;
  /** The chapter's Google Workspace domain. */
  workspaceDomain: string | null;
  /** HQ's Google account that sends all app email (docs/adr/0007). */
  sendingEmail: string | null;
  /** HQ's Google account that owns the calendars and sends invitations. */
  calendarEmail: string | null;
  /** The name app email is sent from, or null for the app's name (docs/adr/0007). */
  senderName: string | null;
};

export const CHAPTER_SETTING_DEFAULTS: Readonly<ChapterSettings> = {
  // CHAPTER_NAME (docs/setup-accounts.md) until the chapter saves its own, so
  // the app is called the same on the About page, in the app and when
  // installed. "Chapter" is placeholder copy: not from the brief or DESIGN.md.
  name: process.env.CHAPTER_NAME?.trim() || "Chapter",
  timeZone: "UTC",
  // DESIGN.md's fg-default: neutral until the chapter picks its color.
  color: "#1F2328",
  logoFileKey: null,
  contactEmail: null,
  workspaceDomain: null,
  sendingEmail: null,
  calendarEmail: null,
  senderName: null,
};

export type ChapterSettingName = keyof ChapterSettings;

/** Each setting's name in words, for the audit log. */
export const CHAPTER_SETTING_LABELS: Record<ChapterSettingName, string> = {
  name: "name",
  timeZone: "time zone",
  color: "color",
  logoFileKey: "logo",
  contactEmail: "contact address",
  workspaceDomain: "Google Workspace domain",
  sendingEmail: "sending account",
  calendarEmail: "calendar account",
  senderName: "sender name",
};

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const email = z.email().max(254);

/**
 * What a chapter can save for each setting. Null puts a setting back to its
 * default (only for the ones whose default is "not set").
 */
export const chapterSettingsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  timeZone: z.string().trim().max(64).refine(isTimeZone, "Unknown time zone."),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i, "Use a color like #1F2328.")
    .transform((c) => c.toUpperCase()),
  logoFileKey: z.string().trim().min(1).max(500).nullable(),
  contactEmail: email.nullable(),
  workspaceDomain: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(
      /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/,
      "Use a domain like example.org.",
    )
    .nullable(),
  sendingEmail: email.nullable(),
  calendarEmail: email.nullable(),
  senderName: z.string().trim().min(1).max(80).nullable(),
}) satisfies z.ZodType<ChapterSettings>;

/** The chapter's settings, with the default for each one it hasn't saved. */
export async function getChapterSettings(
  db: Database,
): Promise<ChapterSettings> {
  const rows = await db.select().from(chapterSettings);
  const settings: ChapterSettings = { ...CHAPTER_SETTING_DEFAULTS };
  for (const { name, value } of rows) {
    if (name in settings) {
      (settings as Record<string, string | null>)[name] = value;
    }
  }
  return settings;
}

/** The app's name: "[chapter name] HQ". */
export function appName(settings: Pick<ChapterSettings, "name">): string {
  return `${settings.name} HQ`;
}

/** WCAG relative luminance of a "#RRGGBB" color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The text color on the chapter's color (DESIGN.md › Chapter Color): white
 * or #1F2328, whichever measures higher against it.
 */
export function onChapterColor(color: string): "#FFFFFF" | "#1F2328" {
  const bg = luminance(color);
  const contrast = (fg: number) =>
    (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  return contrast(1) >= contrast(luminance("#1F2328")) ? "#FFFFFF" : "#1F2328";
}
