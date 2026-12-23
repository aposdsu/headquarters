import { expect, it } from "vitest";
import { timeZoneQuestion } from "@/lib/time-zone-question.ts";

const PACIFIC = "America/Los_Angeles";
const DENVER = "America/Denver";

it("asks about several events, one, and one that lands on another day", () => {
  const same = { from: "7:00 PM", to: "8:00 PM", day: null };
  expect(timeZoneQuestion(PACIFIC, DENVER, 38, same)).toEqual({
    title: "Change the time zone to Mountain time?",
    text: "38 upcoming events keep the moment they start, so a 7:00 PM event will show as 8:00 PM. Reminders and due dates follow the new time too.",
  });
  expect(timeZoneQuestion(PACIFIC, DENVER, 1, same).text).toBe(
    "1 upcoming event keeps the moment it starts, so a 7:00 PM event will show as 8:00 PM. Reminders and due dates follow the new time too.",
  );
  expect(
    timeZoneQuestion(PACIFIC, DENVER, 2, {
      from: "11:30 PM",
      to: "12:30 AM",
      day: "after",
    }).text,
  ).toContain("so an 11:30 PM event will show as 12:30 AM the next day.");
  expect(
    timeZoneQuestion(PACIFIC, "Pacific/Honolulu", 2, {
      from: "1:00 AM",
      to: "11:00 PM",
      day: "before",
    }).text,
  ).toContain("so a 1:00 AM event will show as 11:00 PM the day before.");
});

it("names the zone in full when its short name is the one it had", () => {
  const next = { from: "8:00 PM", to: "7:00 PM", day: null };
  const { title, text } = timeZoneQuestion(DENVER, "America/Phoenix", 2, next);
  expect(title).toBe(
    "Change the time zone to Mountain time, no daylight saving (Phoenix)?",
  );
  expect(text).toContain("so an 8:00 PM event");
});
