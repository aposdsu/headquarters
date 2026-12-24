import { afterEach, expect, it, vi } from "vitest";
import { keptAwake } from "../../load/awake.ts";

afterEach(() => vi.useRealTimers());

it("never leaves the object 10 seconds with nothing to do while it waits", async () => {
  vi.useFakeTimers();
  const asked: number[] = [];
  const began = Date.now();
  const done = keptAwake(
    async () => {
      asked.push(Date.now() - began);
      throw new Error("no answer");
    },
    () => new Promise((resolve) => setTimeout(resolve, 18_500)),
  );
  await vi.advanceTimersByTimeAsync(18_500);
  await done;
  const times = [0, ...asked, 18_500];
  for (let i = 1; i < times.length; i += 1)
    expect(times[i] - times[i - 1]).toBeLessThan(5_000);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.length).toBe(times.length - 2);
});
