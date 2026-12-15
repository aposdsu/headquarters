// The duration field (DESIGN.md › Components › Duration field): one text
// field for a length of time, read the same way in the browser and on the
// server. Lengths are whole minutes everywhere else in HQ.

// Longer than any requirement or credit could be, so a typo like 15000000
// is refused instead of stored.
const MAX_MINUTES = 10_000 * 60;

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const CLOCK = /^(\d+):([0-5]\d)$/;
const BARE = new RegExp(`^${NUMBER}$`);
const UNITS = new RegExp(
  `^(?:${NUMBER}\\s*(?:h|hr|hrs|hour|hours))?\\s*(?:${NUMBER}\\s*(?:m|min|mins|minute|minutes))?$`,
);

/**
 * Reads `1:30`, `1h 30m`, `1.5h`, `90m` or `1.5` (a bare number is hours) as
 * minutes, or null when it can't. Spaces and "hrs", "hours" and "min" are fine;
 * minutes after a colon must be 00 to 59.
 */
export function parseDuration(text: string): number | null {
  const typed = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!typed) return null;

  let minutes: number;
  const clock = CLOCK.exec(typed);
  const units = clock || BARE.test(typed) ? null : UNITS.exec(typed);
  if (clock) {
    minutes = Number(clock[1]) * 60 + Number(clock[2]);
  } else if (BARE.test(typed)) {
    minutes = Number(typed) * 60;
  } else if (units && (units[1] !== undefined || units[2] !== undefined)) {
    minutes = Number(units[1] ?? 0) * 60 + Number(units[2] ?? 0);
  } else {
    return null;
  }
  minutes = Math.round(minutes);
  return minutes <= MAX_MINUTES ? minutes : null;
}

/** HQ's way of writing hours: "15h", "12h 30m", "45m". Never decimals. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${h}h`;
}

/** What the field read, in words: "1 hour 30 minutes", "15 hours", "45 minutes". */
export function durationInWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = `${h} ${h === 1 ? "hour" : "hours"}`;
  const mins = `${m} ${m === 1 ? "minute" : "minutes"}`;
  if (h && m) return `${hours} ${mins}`;
  return h ? hours : mins;
}
