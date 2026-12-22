import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendCheckIn } from "@/lib/check-in-request.ts";

// What the scan page makes of each way its check-in can end.

const scan = { eventId: "e1", pass: "p1" };
const checkedIn = { outcome: "checked-in", at: "2027-03-02T17:02:00.000Z" };
const fetching = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetching);
});
afterEach(() => {
  fetching.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("gives up on a request that never answers, so trying again goes out at once", async () => {
  let given: AbortSignal | null | undefined;
  fetching.mockImplementationOnce((_url, init) => {
    given = init?.signal;
    return new Promise(() => {});
  });
  const first = sendCheckIn(scan);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await first).toBe("no-answer");
  expect(given?.aborted).toBe(true);

  fetching.mockResolvedValueOnce(Response.json({ ok: true, data: checkedIn }));
  expect(await sendCheckIn(scan)).toEqual(checkedIn);
  expect(fetching).toHaveBeenCalledTimes(2);
});

it.each([
  ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch"))],
  // A café's sign-in page answers in place of HQ.
  ["another site's page", async () => new Response("<html>Free wifi</html>")],
])("says there was no answer after %s", async (_, answer) => {
  fetching.mockImplementationOnce(answer);
  expect(await sendCheckIn(scan)).toBe("no-answer");
});

it.each([
  [
    "an error page",
    () => new Response("Internal Server Error", { status: 500 }),
  ],
  ["a refusal", () => Response.json({ ok: false, error: "not-found" })],
])("says HQ couldn't after %s", async (_, answer) => {
  fetching.mockResolvedValueOnce(answer());
  expect(await sendCheckIn(scan)).toBe("refused");
});

it("leaves a session that ended to the sign-in dialog", async () => {
  fetching.mockResolvedValueOnce(
    Response.json({ ok: false, error: "not-signed-in" }),
  );
  expect(await sendCheckIn(scan)).toBe("signed-out");
});
