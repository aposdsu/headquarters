import { now } from "./clock.ts";

// The chapter's time zone. Chapter settings (their own ticket) will hold it;
// until then every chapter running HQ is in California.
export const CHAPTER_TIME_ZONE = "America/Los_Angeles";

/** Today's date in the chapter's time zone, as "YYYY-MM-DD", the way terms store dates. */
export function chapterToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CHAPTER_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now());
}
