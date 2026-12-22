import { expect, test } from "vitest";
import {
  removalLines,
  removalSummary,
} from "@/app/(app)/(shell)/members/removal-words";
import type { RemovalImpact } from "@/server/members/removal-impact";

const nothing: RemovalImpact = {
  positions: [],
  events: { count: 0, first: null },
  tasks: [],
  owedCents: null,
};

test("says one or several of each thing removing a member ends", () => {
  const one = removalLines({
    ...nothing,
    positions: [{ name: "Historian", term: "Spring 2027" }],
    events: { count: 1, first: "Beach cleanup, Sat, Mar 20" },
    tasks: ["Spring transcript"],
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
    tasks: ["A", "B", "C", "D", "E"],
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
      tasks: [],
      owedCents: 5500,
    }),
  ).toBe("Leaves 1 position, comes off 3 sign-ups, owes $55.00");
  expect(removalSummary({ ...nothing, owedCents: "hidden" })).toBe(
    "No positions, upcoming sign-ups or open tasks",
  );
  expect(removalSummary({ ...nothing, tasks: ["A", "B"] })).toBe(
    "2 open tasks no longer apply",
  );
});
