import { expect, test } from "vitest";
import {
  keepsCalendarsLine,
  removalLines,
  removalSummary,
} from "@/app/(app)/(shell)/members/removal-words";
import type { RemovalImpact } from "@/server/members/removal-impact";

const nothing: RemovalImpact = {
  positions: [],
  events: { count: 0, first: null },
  tasks: { count: 0, titles: [] },
  owedCents: null,
  losesCalendars: false,
  keepsCalendars: [],
};

test("says one or several of each thing removing a member ends", () => {
  const one = removalLines({
    ...nothing,
    positions: [{ name: "Historian", term: "Spring 2027" }],
    events: { count: 1, first: "Beach cleanup, Sat, Mar 20" },
    tasks: { count: 1, titles: ["Spring transcript"] },
  });
  expect(one).toEqual({
    positions: { title: "Leaves 1 position", detail: "Historian, Spring 2027" },
    events: {
      title: "Comes off 1 upcoming sign-up",
      detail: "Beach cleanup, Sat, Mar 20",
    },
    tasks: {
      title: "1 open task no longer applies",
      detail: "Spring transcript",
    },
  });
  const several = removalLines({
    ...nothing,
    events: { count: 3, first: "Beach cleanup, Sat, Mar 20" },
    tasks: { count: 5, titles: ["A", "B", "C", "D", "E"] },
  });
  expect(several.events).toEqual({
    title: "Comes off 3 upcoming sign-ups",
    detail: "Beach cleanup, Sat, Mar 20, and 2 more",
  });
  expect(several.tasks).toEqual({
    title: "5 open tasks no longer apply",
    detail: "A, B, C, and 2 more",
  });
});

test("names no event when the officer may see none of them", () => {
  expect(
    removalLines({ ...nothing, events: { count: 2, first: null } }).events,
  ).toEqual({ title: "Comes off 2 upcoming sign-ups", detail: null });
});

test("sums it up on one line, with the money only when it's known", () => {
  expect(
    removalSummary({
      positions: [{ name: "Historian", term: "Spring 2027" }],
      events: { count: 3, first: null },
      tasks: { count: 0, titles: [] },
      owedCents: 5500,
      losesCalendars: false,
      keepsCalendars: [],
    }),
  ).toBe("Leaves 1 position, comes off 3 sign-ups, owes $55.00");
  expect(removalSummary({ ...nothing, owedCents: "hidden" })).toBe(
    "No positions, upcoming sign-ups or open tasks",
  );
  expect(
    removalSummary({ ...nothing, tasks: { count: 2, titles: ["A", "B"] } }),
  ).toBe("2 open tasks no longer apply");
});

test("says why an email of theirs keeps its calendars, and to change it first", () => {
  expect(keepsCalendarsLine([], "remove them")).toBeNull();
  expect(
    keepsCalendarsLine(
      [{ as: "replies" }, { as: "position", name: "Treasurer" }],
      "remove them",
    ),
  ).toEqual({
    title: "An email of theirs keeps its Google calendars",
    detail:
      "It's also where replies to the app's emails go. If that should change, change it in Settings, under General, before you remove them. It's also Treasurer's account. If that should change, change it on that position's page before you remove them.",
  });
  expect(
    keepsCalendarsLine(
      [{ as: "contact" }, { as: "advisor" }],
      "delete their account",
    )?.detail,
  ).toBe(
    "It's also the chapter's contact address. If that should change, ask whoever looks after the app's hosting to change it before you delete their account. It's also the advisor's address. If that should change, ask the system admin to change it before you delete their account.",
  );
});

test("counts tasks whose event the officer may not see without naming them", () => {
  const tasks = (count: number, titles: string[]) =>
    removalLines({ ...nothing, tasks: { count, titles } }).tasks;
  expect(tasks(2, ["Spring transcript"])).toEqual({
    title: "2 open tasks no longer apply",
    detail: "Spring transcript, and 1 more",
  });
  expect(tasks(1, [])).toEqual({
    title: "1 open task no longer applies",
    detail: null,
  });
});
