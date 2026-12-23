// The verdict on a load test run: each rule at its edge, just inside it and
// just past it.
import { describe, expect, it } from "vitest";
import { judge, type Result } from "../../load/judge.ts";

// The count this run's activity should cost: two rows for each message, one for
// each read and three for each time the alarm runs.
const MESSAGES = 3_000;
const READS = 3_700;
const ALARM_RUNS = 100;
const COUNT = 2 * MESSAGES + READS + 3 * ALARM_RUNS; // 10,000

/** A run with nothing wrong in it, changed only where a test says. */
function run(change: Partial<Result> = {}): Result {
  return {
    deliveries: { expected: 100, lost: 0, doubled: 0, unexpected: 0 },
    waits: Array<number>(100).fill(40),
    messages: MESSAGES,
    reads: READS,
    rowsWritten: COUNT - ALARM_RUNS,
    alarms: ALARM_RUNS,
    alarmRuns: ALARM_RUNS,
    lists: { asked: 20, answered: 20 },
    searches: { asked: 20, answered: 20 },
    problems: [],
    ...change,
  };
}

/** `over` waits of `slow` among `total`, the slow ones first so order can't help. */
const waits = (total: number, over: number, slow = 301, rest = 40) => [
  ...Array<number>(over).fill(slow),
  ...Array<number>(total - over).fill(rest),
];

function expectVerdict(result: Result, passed: boolean, why: string) {
  const verdict = judge(result);
  const failed = verdict.checks.filter((check) => !check.passed);
  expect(verdict.passed, `${why}: ${JSON.stringify(failed)}`).toBe(passed);
  expect(verdict.checks.length, why).toBeGreaterThan(0);
  expect(failed.length === 0, `${why}: the checks agree`).toBe(passed);
  for (const check of verdict.checks) {
    expect(check.name, why).not.toBe("");
    expect(check.found, `${why}: ${check.name}`).not.toBe("");
  }
}

describe("Judging a load test run", () => {
  it("Confirm a run with nothing wrong passes, with each check saying what it found", () => {
    expectVerdict(run(), true, "a clean run");
  });

  it.each(["lost", "doubled", "unexpected"] as const)(
    "Confirm one %s delivery fails the run",
    (kind) => {
      const clean = run().deliveries;
      expectVerdict(
        run({ deliveries: { ...clean, [kind]: 1 } }),
        false,
        `1 ${kind}`,
      );
    },
  );

  it("Confirm a run where nothing was delivered fails, and one delivery is enough", () => {
    const none = { expected: 0, lost: 0, doubled: 0, unexpected: 0 };
    expectVerdict(run({ deliveries: none, waits: [] }), false, "no delivery");
    expectVerdict(
      run({ deliveries: { ...none, expected: 1 }, waits: [40] }),
      true,
      "one delivery",
    );
  });

  it("Confirm the 95th percentile of waits may be 300 ms and no more", () => {
    expectVerdict(run({ waits: waits(100, 100, 299) }), true, "all 299 ms");
    expectVerdict(run({ waits: waits(100, 100, 300) }), true, "all 300 ms");
    expectVerdict(run({ waits: waits(100, 100, 301) }), false, "all 301 ms");
    expectVerdict(run({ waits: [301] }), false, "a single slow one");
  });

  it("Confirm the 95th percentile is the nearest rank, so only the slowest twentieth may be over", () => {
    for (const [total, allowed] of [
      [20, 1],
      [100, 5],
      // 95% of 21 is 19.95, so the rank is the 20th.
      [21, 1],
      // 95% of 19 is 18.05, so the rank is the 19th and last.
      [19, 0],
    ]) {
      expectVerdict(
        run({ waits: waits(total, allowed, 60_000, 300) }),
        true,
        `${allowed} of ${total} over`,
      );
      expectVerdict(
        run({ waits: waits(total, allowed + 1) }),
        false,
        `${allowed + 1} of ${total} over`,
      );
    }
  });

  it("Confirm waits are ranked as numbers, whatever order they came in", () => {
    // Ranked as text, 1000 would come before 40 and 9 last of all.
    expectVerdict(
      run({ waits: [...waits(90, 0), ...waits(10, 10, 1_000)] }),
      false,
      "a tenth at 1,000 ms",
    );
    expectVerdict(
      run({ waits: [...waits(90, 0, 301, 100), ...waits(10, 10, 9)] }),
      true,
      "a tenth at 9 ms",
    );
  });

  it("Confirm any problem at all fails the run", () => {
    for (const problem of [
      "a connection closed",
      "the service answered 503",
      "the object restarted",
    ])
      expectVerdict(run({ problems: [problem] }), false, problem);
  });

  it.each(["lists", "searches"] as const)(
    "Confirm one of the %s going unanswered fails the run",
    (kind) => {
      expectVerdict(
        run({ [kind]: { asked: 20, answered: 19 } }),
        false,
        `19 of 20 ${kind}`,
      );
      expectVerdict(
        run({ [kind]: { asked: 1, answered: 0 } }),
        false,
        `0 of 1 ${kind}`,
      );
    },
  );

  it("Confirm the rows written, alarms included, may be a fifth above or below the expected count and no more", () => {
    for (const [total, passed] of [
      [COUNT, true],
      [COUNT * 0.8, true],
      [COUNT * 0.8 + 1, true],
      [COUNT * 0.8 - 1, false],
      [COUNT * 1.2, true],
      [COUNT * 1.2 - 1, true],
      [COUNT * 1.2 + 1, false],
      [0, false],
    ] as const) {
      // Half of them as alarms, so leaving either number out gives it away.
      const alarms = Math.floor(total / 2);
      expectVerdict(
        run({ alarms, rowsWritten: total - alarms }),
        passed,
        `${total} rows against ${COUNT}`,
      );
    }
  });

  it("Confirm the expected count is two rows a message, one a read and three an alarm run", () => {
    // Each of the three is most of the count in turn, so a wrong weight shows.
    for (const [messages, reads, alarmRuns] of [
      [5_000, 0, 0],
      [0, 10_000, 0],
      [0, 100, 3_300],
    ]) {
      const count = 2 * messages + reads + 3 * alarmRuns;
      for (const [total, passed] of [
        [count, true],
        [Math.floor(count * 0.7), false],
        [Math.ceil(count * 1.3), false],
      ] as const)
        expectVerdict(
          run({
            messages,
            reads,
            alarmRuns,
            alarms: 0,
            rowsWritten: total,
          }),
          passed,
          `${messages} messages, ${reads} reads, ${alarmRuns} alarm runs: ${total} rows`,
        );
    }
  });
});
