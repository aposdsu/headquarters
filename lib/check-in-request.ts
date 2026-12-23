import type { ScanOutcome } from "../server/actions/check-in.ts";
import type { ActionResult } from "../server/actions/define.ts";
import { isSignedOut } from "./signed-out.ts";
import { within15s } from "./utils.ts";

export type Scan = {
  eventId: string;
  pass: string;
  latitude?: number;
  longitude?: number;
};

export type Scanned = {
  outcome: ScanOutcome;
  /** When they checked in, or when check-in closed. */
  at?: string;
  distanceMeters?: number;
};

/**
 * Sends a scan's check-in: what HQ found, or why there's nothing to show. With
 * "no-answer" nothing came back from HQ, and the request is called off, so it
 * can be sent again at once. Sending it twice checks the member in once.
 */
export async function sendCheckIn(
  scan: Scan,
): Promise<Scanned | "no-answer" | "refused" | "signed-out"> {
  const stop = new AbortController();
  try {
    const answer = await within15s(request(scan, stop.signal));
    if (isSignedOut(answer)) return "signed-out";
    return answer?.ok ? answer.data : "refused";
  } catch {
    return "no-answer";
  } finally {
    stop.abort();
  }
}

/** HQ's answer; null when it failed without one. */
async function request(
  scan: Scan,
  signal: AbortSignal,
): Promise<ActionResult<Scanned> | null> {
  const response = await fetch("/api/check-in", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scan),
    signal,
  });
  return response.ok ? response.json() : null;
}
