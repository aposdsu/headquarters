import { describe, expect, it } from "vitest";
import { deepestIndent, leastWidth, placeOverlaps } from "@/lib/time-grid.ts";

/** An event from "14:30" to "16:00". */
const at = (name: string, from: string, to: string) => {
  const minutes = (wall: string) => {
    const [h, m] = wall.split(":").map(Number);
    return h! * 60 + m!;
  };
  return { name, start: minutes(from), end: minutes(to) };
};
const place = (events: ReturnType<typeof at>[], deepest = 3) =>
  Object.fromEntries(
    placeOverlaps(events, deepest).map(
      ({ item, level, column, columns, coveredAt }) => [
        item.name,
        {
          level,
          share: `${column + 1} of ${columns}`,
          ...(coveredAt !== null && { coveredAt }),
        },
      ],
    ),
  );

describe("events that overlap in Day and Week", () => {
  it("share the width when they start within 45 minutes, in start order and the longer first", () => {
    expect(
      place([
        at("late", "14:30", "15:30"),
        at("short", "14:00", "15:00"),
        at("long", "14:00", "16:00"),
      ]),
    ).toEqual({
      long: { level: 0, share: "1 of 3" },
      short: { level: 0, share: "2 of 3" },
      late: { level: 0, share: "3 of 3" },
    });
  });

  it("are indented and on top when they start 45 minutes or more later, with the full rest of the width", () => {
    expect(
      place([
        at("first", "14:00", "17:00"),
        at("second", "14:45", "16:00"),
        at("third", "15:30", "16:30"),
      ]),
    ).toEqual({
      first: { level: 0, share: "1 of 1", coveredAt: 14 * 60 + 45 },
      second: { level: 1, share: "1 of 1", coveredAt: 15 * 60 + 30 },
      third: { level: 2, share: "1 of 1" },
    });
  });

  it("share with the deepest one once another indent would leave less than half the width", () => {
    expect(
      place(
        [
          at("first", "14:00", "18:00"),
          at("second", "15:00", "18:00"),
          at("third", "16:00", "17:00"),
        ],
        1,
      ),
    ).toEqual({
      first: { level: 0, share: "1 of 1", coveredAt: 15 * 60 },
      second: { level: 1, share: "1 of 2" },
      third: { level: 1, share: "2 of 2" },
    });
  });

  it("don't narrow a later one that only overlaps one of a crowd", () => {
    const crowd = [1, 2, 3].map((n) => at(`crowd ${n}`, "14:00", "15:00"));
    expect(
      place([
        at("long", "14:00", "18:00"),
        ...crowd,
        at("later", "16:00", "17:00"),
      ]).later,
    ).toEqual({ level: 1, share: "1 of 1" });
  });

  it("leave events that don't overlap alone, back to back ones included", () => {
    expect(
      place([at("one", "14:00", "14:15"), at("two", "14:15", "15:00")]),
    ).toEqual({
      one: { level: 0, share: "1 of 1" },
      two: { level: 0, share: "1 of 1" },
    });
  });

  it("each get an equal share however many start together", () => {
    const all = Array.from({ length: 30 }, (_, n) =>
      at(`event ${n}`, "14:00", "16:00"),
    );
    const shares = Object.values(place(all)).map((p) => p.share);
    expect(shares).toEqual(all.map((_, n) => `${n + 1} of 30`));
  });
});

describe("the least width of a day", () => {
  const together = (count: number) =>
    placeOverlaps(
      Array.from({ length: count }, (_, n) => at(`${n}`, "14:00", "15:00")),
      1,
    );

  it.each([
    [4, 24, 107],
    [30, 24, 783],
    [8, 36, 307],
    [30, 36, 1143],
  ])("fits %i at once, each at least %ipx, in %ipx", (count, least, width) => {
    expect(leastWidth(together(count), 24, least)).toBe(width);
  });

  it("makes room for the indent of the widest group", () => {
    const placed = placeOverlaps(
      [
        at("long", "13:00", "16:00"),
        at("one", "14:00", "15:00"),
        at("two", "14:00", "15:00"),
      ],
      1,
    );
    expect(leastWidth(placed, 24, 24)).toBe(24 + 55);
  });

  it("is nothing for an empty day", () => {
    expect(leastWidth([], 24, 24)).toBe(0);
  });
});

it("indents only while an event keeps half the day's width", () => {
  expect(deepestIndent(90, 24)).toBe(1);
  expect(deepestIndent(96, 24)).toBe(1);
  expect(deepestIndent(104, 24)).toBe(2);
  expect(deepestIndent(85, 12)).toBe(3);
  expect(deepestIndent(335, 24)).toBe(6);
  expect(deepestIndent(40, 24)).toBe(0);
  expect(deepestIndent(0, 24)).toBe(0);
});
