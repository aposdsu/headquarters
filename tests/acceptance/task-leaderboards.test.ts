// Acceptance tests for the Task filter on the leaderboards, server side. The
// browser specs force every switch on, so what happens with the tasks switch
// off is checked here, against the database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  chapterSettings,
  featureSwitches,
  members,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { leaderboardTasks } from "@/server/leaderboard.ts";
import { createTestDb } from "../support/db.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

let t: Awaited<ReturnType<typeof createTestDb>>;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  clearSwitchCache();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  vi.unstubAllEnvs();
  await t.close();
});

async function world() {
  const db = t.db;
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  const [term] = await db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const ids: string[] = [];
  for (const firstName of ["Ada", "Ann", "Cal"]) {
    const [m] = await db
      .insert(members)
      .values({
        firstName,
        lastName: "Lee",
        email: `${firstName.toLowerCase()}@example.test`,
      })
      .returning({ id: members.id });
    ids.push(m!.id);
  }
  const [task] = await db
    .insert(tasks)
    .values({
      title: "Sign the code of conduct",
      termId: term!.id,
      dueOn: "2027-03-01",
      how: "tick",
    })
    .returning();
  await db
    .insert(taskAudiences)
    .values(ids.map((memberId) => ({ taskId: task!.id, memberId })));
  await db.insert(taskCompletions).values({
    taskId: task!.id,
    memberId: ids[0]!,
    doneAt: new Date("2027-02-09T20:00:00Z"),
  });
  return { termId: term!.id, taskId: task!.id, ids };
}

describe("task leaderboards", () => {
  it("Confirm a task set for several members is offered as a board with who did it and on which day, while tasks are on", async () => {
    const w = await world();
    await t.db
      .insert(featureSwitches)
      .values({ name: "tasks", state: "everyone" });

    const boards = await leaderboardTasks(t.db, w.termId, null);

    expect(boards.map((b) => b.title)).toEqual(["Sign the code of conduct"]);
    const board = boards[0]!;
    expect(board.id).toBe(w.taskId);
    expect(board.members.map((m) => m.memberId).sort()).toEqual(
      [...w.ids].sort(),
    );
    const done = board.members.filter((m) => m.doneDay !== null);
    expect(done.map((m) => [m.memberId, m.doneDay, m.doneOn])).toEqual([
      [w.ids[0], "2027-02-09", "Feb 9"],
    ]);
  });

  it("Confirm no Task filter is offered when the tasks switch is off for the reader", async () => {
    const w = await world();
    await t.db
      .insert(featureSwitches)
      .values({ name: "tasks", state: "off" });

    expect(await leaderboardTasks(t.db, w.termId, null)).toEqual([]);
  });
});
