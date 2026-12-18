// What an announcement is for, shared by the server and the announcement form.

import {
  BANNER_TONES,
  type BannerTone,
} from "../server/notifications/model.ts";

/** Who an announcement is for, as the form's "Who it's for" chose it. */
export type AnnouncementAudience =
  | { kind: "everyone" }
  | { kind: "executive-board" }
  | { kind: "account-types"; accountTypeIds: string[] }
  | {
      kind: "custom";
      accountTypeIds: string[];
      groupIds: string[];
      positionIds: string[];
      memberIds: string[];
    };

export const PRIORITIES = ["standard", "important"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** "Actives, PNMs, Associates and 1 more": who a row is for, after three names. */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

/** The lines of an announcement's text that hold nothing but one web link, in order. */
export function loneLinks(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\/\S+$/i.test(line));
}

/** Whether an announcement matches a search: its text, who posted it or who it's for. */
export function matches(
  view: { text: string; poster: { name: string }; audienceLine: string },
  search: string,
): boolean {
  const words = search.trim().toLocaleLowerCase();
  if (!words) return true;
  return [view.text, view.poster.name, view.audienceLine].some((s) =>
    s.toLocaleLowerCase().includes(words),
  );
}

// A banner across the top of every page and a pop-up when members open HQ:
// each has its own window, checked when a page loads and never by a timer.

export { BANNER_TONES, type BannerTone };

/** A banner's text is one line. */
export const BANNER_TEXT_MAX = 120;

/** How far ahead a banner or pop-up may end, counted from when it starts showing. */
export const WINDOW_DAYS = 30;

/**
 * What opens a banner and a pop-up's byline: the poster's name in bold, then
 * "· Exec board" for one for the executive board only, so it never reads as
 * news for everyone.
 */
export function bannerLead(
  posterName: string,
  execBoard: boolean,
): { bold: string; rest: string } {
  return execBoard
    ? { bold: posterName, rest: " · Exec board:" }
    : { bold: `${posterName}:`, rest: "" };
}

/**
 * The tab's own mark that the first page of this visit has loaded, so the
 * news window opens once per visit (a new tab or the installed app opening)
 * and never on later page loads. Signing out, or opening the sign-in page,
 * clears it: signing in is a new visit.
 */
export const POPUPS_SHOWN_KEY = "hq-news-window-shown";
