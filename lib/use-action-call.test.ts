import { afterEach, describe, expect, it, vi } from "vitest";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { callAction, refusedWords } from "./use-action-call.ts";

afterEach(() => {
  vi.useRealTimers();
  toastError.mockReset();
});

describe("callAction", () => {
  it("gives back what the action answered", async () => {
    const answer = { ok: true as const, data: 1 };
    expect(await callAction(Promise.resolve(answer), {})).toBe(answer);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says the action couldn't finish when 15 seconds pass", async () => {
    vi.useFakeTimers();
    const call = callAction(new Promise<{ ok: boolean }>(() => {}), {
      failed: "Couldn't save the report.",
      background: true,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await call).toBeNull();
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't save the report. Check your connection and try again.",
    );
  });

  it("says try again when the server answered with an error", async () => {
    const call = callAction(
      Promise.reject<{ ok: boolean }>(new Error("boom")),
      {
        failed: "Couldn't save the report.",
      },
    );
    expect(await call).toBeNull();
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't save the report. Try again.",
    );
  });

  it("stays quiet about a failure when it has nothing to say", async () => {
    expect(
      await callAction(Promise.reject<{ ok: boolean }>(new Error("boom")), {}),
    ).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("tells a refusal the same way only when asked to", async () => {
    const refused = { ok: false as const, error: "closed" };
    const options = { failed: "Couldn't rename the report." };
    expect(await callAction(Promise.resolve(refused), options)).toBe(refused);
    expect(toastError).not.toHaveBeenCalled();
    await callAction(Promise.resolve(refused), {
      ...options,
      toastRefusal: true,
    });
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't rename the report. Try again.",
    );
  });
});

describe("callAction's after", () => {
  it("treats an error thrown while using the answer as a failed call", async () => {
    const call = callAction(Promise.resolve({ ok: true }), {
      failed: "Couldn't save the report.",
      after: () => {
        throw new Error("boom");
      },
    });
    expect(await call).toBeNull();
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't save the report. Try again.",
    );
  });

  it("runs with the answer, and gives it back", async () => {
    const answer = { ok: true };
    const after = vi.fn();
    expect(await callAction(Promise.resolve(answer), { after })).toBe(answer);
    expect(after).toHaveBeenCalledWith(answer);
  });
});

describe("refusedWords", () => {
  it("is the first sentence the action refused with", () => {
    expect(
      refusedWords({
        ok: false,
        error: "invalid-input",
        fieldErrors: { name: ["Enter a name."], other: ["No."] },
      }),
    ).toBe("Enter a name.");
  });

  it("is null for a success, a failure with no answer, or another refusal", () => {
    expect(refusedWords({ ok: true, data: 1 })).toBeNull();
    expect(refusedWords(null)).toBeNull();
    expect(refusedWords({ ok: false, error: "closed" })).toBeNull();
  });
});
