import { timeZoneLabel, timeZoneSummary } from "./time-zones.ts";

/** "a 7:00 PM", "an 8:00 PM", "an 11:30 PM". */
const withArticle = (time: string) =>
  `${/^(8|11):/.test(time) ? "an" : "a"} ${time}`;

const DAY = { after: " the next day", before: " the day before" };

/**
 * What Chapter settings asks before saving a new time zone: how many events
 * still to come will read another time, with the first of them as the example.
 */
export function timeZoneQuestion(
  from: string,
  to: string,
  events: number,
  next: { from: string; to: string; day: "after" | "before" | null },
): { title: string; text: string } {
  // Two of the zones listed go by one short name.
  const zone =
    timeZoneSummary(from) === timeZoneSummary(to)
      ? timeZoneLabel(to)
      : timeZoneSummary(to);
  const keep =
    events === 1
      ? "1 upcoming event keeps the moment it starts"
      : `${events} upcoming events keep the moment they start`;
  const day = next.day ? DAY[next.day] : "";
  return {
    title: `Change the time zone to ${zone}?`,
    text: `${keep}, so ${withArticle(next.from)} event will show as ${next.to}${day}. Reminders and due dates follow the new time too.`,
  };
}
