import { expect, it } from "vitest";
import { whosBehind } from "../../lib/whos-behind.ts";
import type { ProgressReport, Standing } from "@/server/progress.ts";

// Who's behind, worked out from the Member progress report's rows.

const H = 60;
const standing = (over: Partial<Standing>): Standing => ({
  target: 10 * H,
  adjusted: false,
  term: 0,
  year: 0,
  allTime: 0,
  waiting: 0,
  neededByNow: 5 * H,
  status: "behind",
  ...over,
});
const requirement = (id: string, kind: "hours" | "count" | "percentage") => ({
  requirementId: id,
  name: id,
  kind,
  color: "blue" as const,
});

function rows(members: Record<string, Record<string, Partial<Standing>>>) {
  const report: ProgressReport = {
    requirements: [
      requirement("Service", "hours"),
      requirement("Fellowship", "count"),
      requirement("Meetings", "percentage"),
      requirement("Leadership", "hours"),
    ],
    members: Object.entries(members).map(([name, progress]) => ({
      memberId: name,
      name,
      initials: name.slice(0, 1),
      accountType: "Active",
      accountTypeId: "active",
      behindOn: 0,
      progress: Object.fromEntries(
        Object.entries(progress).map(([id, s]) => [id, standing(s)]),
      ),
    })),
  };
  return whosBehind(report);
}

it("puts the smallest share done first among members behind on as many, whatever the units, then goes by name", () => {
  expect(
    rows({
      Ava: { Service: { term: 4 * H } },
      Ben: { Fellowship: { target: 6, term: 1 } },
      Zoe: { Service: { term: 1 * H }, Fellowship: { target: 6, term: 2 } },
      Cam: { Meetings: { target: 9, term: 0, status: "cant-meet" } },
      Dee: { Service: { term: 4 * H } },
      Eve: { Service: { term: 4 * H, status: "on-pace" } },
    }).map((r) => r.name),
  ).toEqual(["Zoe", "Cam", "Ben", "Ava", "Dee"]);
});

it("names what's waiting on each requirement they're behind on, in its own unit", () => {
  const waiting = (progress: Record<string, Partial<Standing>>) =>
    rows({ Ava: progress })[0]!.waiting;
  expect(waiting({ Service: {} })).toBeNull();
  expect(waiting({ Fellowship: { waiting: 1 } })).toBe(
    "1 of Fellowship waiting to be counted",
  );
  expect(
    waiting({
      Service: { waiting: 3 * H },
      Fellowship: { waiting: 1 },
      Meetings: { waiting: 2, status: "on-pace" },
    }),
  ).toBe("3h of Service and 1 of Fellowship waiting to be counted");
});

it("says nothing about hours waiting on a requirement its labels leave out", () => {
  const [row] = rows({
    Ava: {
      Service: {},
      Fellowship: {},
      Meetings: {},
      Leadership: { waiting: 2 * H },
    },
  });
  expect(row).toMatchObject({ behindOn: 4, waiting: null });
});
