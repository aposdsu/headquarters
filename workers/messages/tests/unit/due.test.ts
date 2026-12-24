import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { Due, type WhenDue } from "../../src/due.ts";

const MINUTE = 60_000;
const START = Date.UTC(2027, 0, 4, 18);

let errors: MockInstance<typeof console.error>;
beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withDue = (
  name: string,
  handlers: Record<string, WhenDue>,
  run: (due: Due, storage: DurableObjectStorage) => Promise<void>,
) =>
  runInDurableObject(env.CHAPTER.getByName(name), async (_, { storage }) => {
    // The object notes work of its own as it's made.
    storage.sql.exec("DELETE FROM due");
    await storage.deleteAlarm();
    await run(new Due(storage, new Map(Object.entries(handlers))), storage);
  });

it("sets the alarm for the first thing due, whatever order they're noted in", () =>
  withDue("order", {}, async (due, storage) => {
    due.add(START + 5 * MINUTE, "a", "1");
    expect(await storage.getAlarm()).toBe(START + 5 * MINUTE);
    due.add(START + 9 * MINUTE, "a", "2");
    expect(await storage.getAlarm()).toBe(START + 5 * MINUTE);
    due.add(START + 2 * MINUTE, "a", "3");
    expect(await storage.getAlarm()).toBe(START + 2 * MINUTE);
  }));

it("does what has come up, in order, and leaves the rest for the next alarm", () => {
  const done: string[] = [];
  return withDue(
    "run",
    { a: (what) => void done.push(what) },
    async (due, storage) => {
      due.add(START + 2 * MINUTE, "a", "second");
      due.add(START + MINUTE, "a", "first");
      due.add(START + 60 * MINUTE, "a", "later");
      vi.setSystemTime(START + 3 * MINUTE);
      await due.run();
      expect(done).toEqual(["first", "second"]);
      expect(await storage.getAlarm()).toBe(START + 60 * MINUTE);
    },
  );
});

it("puts off what fails or what nothing handles, for longer each time, and does the rest", () => {
  const done: string[] = [];
  return withDue(
    "fails",
    {
      bad: () => {
        throw new Error("the words of a message");
      },
      good: (what) => void done.push(what),
    },
    async (due, storage) => {
      due.add(START + 1, "bad", "x");
      due.add(START + 2, "unknown", "x");
      due.add(START + 3, "good", "x");
      vi.setSystemTime(START + MINUTE);
      await due.run();
      expect(done).toEqual(["x"]);
      const waiting = () =>
        storage.sql
          .exec<{ kind: string; at: number }>("SELECT kind, at FROM due")
          .toArray();
      expect(waiting()).toEqual([
        { kind: "bad", at: START + 2 * MINUTE },
        { kind: "unknown", at: START + 2 * MINUTE },
      ]);
      vi.setSystemTime(START + 2 * MINUTE);
      await due.run();
      expect(waiting()).toEqual([
        { kind: "bad", at: START + 4 * MINUTE },
        { kind: "unknown", at: START + 4 * MINUTE },
      ]);
      expect(errors).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(errors.mock.calls)).not.toContain(
        "the words of a message",
      );
    },
  );
});

it("sets the alarm again when something is due and there's none", () =>
  withDue("recover", {}, async (due, storage) => {
    due.add(START + MINUTE, "a", "1");
    await storage.deleteAlarm();
    await due.recover();
    expect(await storage.getAlarm()).toBe(START + MINUTE);
  }));
