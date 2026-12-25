import { afterEach, describe, expect, it, vi } from "vitest";
import { noAnswer, within15s } from "@/lib/utils";

afterEach(() => vi.useRealTimers());

describe("noAnswer", () => {
  it("counts 15 seconds without an answer", async () => {
    vi.useFakeTimers();
    const waiting = within15s(new Promise(() => {}), { background: true });
    const failed = waiting.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(noAnswer(await failed)).toBe(true);
  });

  it("counts a request the browser couldn't send", () => {
    expect(noAnswer(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("doesn't count a server that answered with an error", () => {
    expect(
      noAnswer(
        new Error("An unexpected response was received from the server."),
      ),
    ).toBe(false);
  });
});
