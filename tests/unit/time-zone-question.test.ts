import { expect, it } from "vitest";
import { timeZoneQuestion } from "@/lib/time-zone-question.ts";

const PACIFIC = "America/Los_Angeles";
const DENVER = "America/Denver";

const none = { events: 0, next: null, announcements: false, blogPosts: false };
const next = { from: "7:00 PM", to: "8:00 PM", day: null };
const text = (moving: Partial<Parameters<typeof timeZoneQuestion>[2]>) =>
  timeZoneQuestion(PACIFIC, DENVER, { ...none, ...moving })?.text;

it("asks about several events, one, and one that lands on another day", () => {
  expect(
    timeZoneQuestion(PACIFIC, DENVER, { ...none, events: 38, next }),
  ).toEqual({
    title: "Change the time zone to Mountain time?",
    text: "38 upcoming events keep the moment they start, so a 7:00 PM event will show as 8:00 PM. Reminders and due dates follow the new time instead.",
  });
  expect(text({ events: 1, next })).toBe(
    "1 upcoming event keeps the moment it starts, so a 7:00 PM event will show as 8:00 PM. Reminders and due dates follow the new time instead.",
  );
  expect(
    text({
      events: 2,
      next: { from: "11:30 PM", to: "12:30 AM", day: "after" },
    }),
  ).toContain("so an 11:30 PM event will show as 12:30 AM the next day.");
  expect(
    text({
      events: 2,
      next: { from: "1:00 AM", to: "11:00 PM", day: "before" },
    }),
  ).toContain("so a 1:00 AM event will show as 11:00 PM the day before.");
});

it("names the scheduled posts there are, before the last sentence", () => {
  const last = " Reminders and due dates follow the new time instead.";
  const event = "so a 7:00 PM event will show as 8:00 PM.";
  const all = { events: 2, next, announcements: true, blogPosts: true };
  expect(text(all)).toContain(
    `${event} Scheduled announcements and blog posts also go out at the same moment, so check their times.${last}`,
  );
  expect(text({ ...all, blogPosts: false })).toContain(
    `${event} Scheduled announcements also go out at the same moment, so check their times.${last}`,
  );
  expect(text({ ...all, announcements: false })).toContain(
    `${event} Scheduled blog posts also go out at the same moment, so check their times.${last}`,
  );
});

it("asks about scheduled posts alone, and nothing when nothing moves", () => {
  expect(text({ blogPosts: true })).toBe(
    "Scheduled blog posts go out at the same moment, so check their times. Reminders and due dates follow the new time instead.",
  );
  expect(text({})).toBeUndefined();
});

it("names the zone in full when its short name is the one it had", () => {
  const { title, text } = timeZoneQuestion(DENVER, "America/Phoenix", {
    ...none,
    events: 2,
    next: { from: "8:00 PM", to: "7:00 PM", day: null },
  })!;
  expect(title).toBe(
    "Change the time zone to Mountain time, no daylight saving (Phoenix)?",
  );
  expect(text).toContain("so an 8:00 PM event");
});
