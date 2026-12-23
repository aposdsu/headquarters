import { now } from "./clock.ts";

/** The longest wait believed: Gmail's limit runs over a day. */
const LONGEST_WAIT_MS = 24 * 60 * 60 * 1000;

/** The first of these times that a service can mean by "try again at", if any. */
export function believedWait(times: number[]): Date | null {
  const at = now().getTime();
  const time = times.find((t) => t > at && t <= at + LONGEST_WAIT_MS);
  return time === undefined ? null : new Date(time);
}

/** The time in a Retry-After header, which is a number of seconds or a date. */
export const retryAfterTime = (header: string) =>
  /^\d+$/.test(header)
    ? now().getTime() + Number(header) * 1000
    : Date.parse(header);
