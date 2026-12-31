import { dayDate } from "@/lib/term-dates";
import { formatChapterTime } from "@/server/chapter-time";
import type { CarryOver } from "@/server/term-review";

// The page's sentences that say when, in the chapter's time zone. Worked out
// on the server.

const day = (at: Date, timeZone: string) =>
  formatChapterTime(at, timeZone, "MMM d");
const time = (at: Date, timeZone: string) =>
  formatChapterTime(at, timeZone, "h:mm a");
const dayAndTime = (at: Date, timeZone: string) =>
  `${formatChapterTime(at, timeZone, "EEE, MMM d")} at ${time(at, timeZone)}`;
/** Whoever did it, or "Someone" once their account is gone. */
const who = (by: string | null) => by ?? "Someone";

/** Under the title, before the term starts. */
export function introLine(
  { term, from, requirementsMoved, reviewed }: CarryOver,
  timeZone: string,
): string {
  const start = `just before ${term.name} starts on ${dayDate(term.startsOn)}`;
  return [
    requirementsMoved
      ? `The app carries the rest over from ${from.name} ${start}. Nothing else changes until then.`
      : `The app carries these over from ${from.name} ${start}. Nothing changes until then.`,
    ...(reviewed
      ? [
          `${who(reviewed.by)} reviewed this on ${day(reviewed.at, timeZone)} at ${time(reviewed.at, timeZone)}.`,
        ]
      : []),
  ].join(" ");
}

/** Who or what started it, on its record. */
export function startedLine(
  { reviewed, started }: CarryOver,
  timeZone: string,
): string {
  const { at, by, because } = started!;
  if (because === "night-before") {
    const choices = reviewed
      ? `, with the choices ${who(reviewed.by)} saved on ${day(reviewed.at, timeZone)}`
      : "";
    return `The app started it on ${dayAndTime(at, timeZone)}${choices}.`;
  }
  const did = {
    "made-current": "made it the current term",
    created: "created it",
    "dates-changed": "changed its dates",
  }[because];
  return `It started when ${who(by)} ${did}, on ${dayAndTime(at, timeZone)}.`;
}

/** In place of the requirements' instructions, once they've gone ahead. */
export const movedLine = (
  { requirementsMoved, term }: CarryOver,
  timeZone: string,
) =>
  `These carried over on ${day(requirementsMoved!.at, timeZone)}, when ${who(requirementsMoved!.by)} made ${term.name} current.`;
