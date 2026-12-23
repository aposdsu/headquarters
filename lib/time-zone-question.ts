import { timeZoneLabel, timeZoneSummary } from "./time-zones.ts";

/** What a new time zone makes read another time. */
export type MovingTimes = {
  /** How many events still to come. */
  events: number;
  /**
   * The first of them: its time in each zone, and the day it lands on when
   * that's another one. Null with none.
   */
  next: { from: string; to: string; day: "after" | "before" | null } | null;
  /** Whether any has a time still to come. */
  announcements: boolean;
  blogPosts: boolean;
};

/** "a 7:00 PM", "an 8:00 PM", "an 11:30 PM". */
const withArticle = (time: string) =>
  `${/^(8|11):/.test(time) ? "an" : "a"} ${time}`;

const DAY = { after: " the next day", before: " the day before" };

/** What Chapter settings asks before saving a new time zone, or null for nothing to ask. */
export function timeZoneQuestion(
  from: string,
  to: string,
  { events, next, announcements, blogPosts }: MovingTimes,
): { title: string; text: string } | null {
  const sentences: string[] = [];
  if (next) {
    const keep =
      events === 1
        ? "1 upcoming event keeps the moment it starts"
        : `${events} upcoming events keep the moment they start`;
    const day = next.day ? DAY[next.day] : "";
    sentences.push(
      `${keep}, so ${withArticle(next.from)} event will show as ${next.to}${day}.`,
    );
  }
  const posts = [
    announcements && "announcements",
    blogPosts && "blog posts",
  ].filter(Boolean);
  if (posts.length) {
    sentences.push(
      `Scheduled ${posts.join(" and ")} ${next ? "also " : ""}go out at the same moment, so check their times.`,
    );
  }
  if (!sentences.length) return null;
  // Two of the zones listed go by one short name.
  const zone =
    timeZoneSummary(from) === timeZoneSummary(to)
      ? timeZoneLabel(to)
      : timeZoneSummary(to);
  return {
    title: `Change the time zone to ${zone}?`,
    text: [
      ...sentences,
      "Reminders and due dates follow the new time instead.",
    ].join(" "),
  };
}
