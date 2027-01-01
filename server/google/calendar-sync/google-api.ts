import { z } from "zod";
import type { Database } from "../../db/index.ts";
import { calendars, events } from "../../db/schema.ts";
import type { QStashClient } from "../../jobs/qstash.ts";
import { onlyWaits, OutOfTime, Waiting, type Step } from "../../jobs/outbox.ts";
import {
  GoogleConnectionBroken,
  GoogleDailyLimit,
  GoogleRequestFailed,
  GoogleTimeout,
  GoogleUnavailable,
  googleRequest,
  type GoogleDeps,
} from "../client.ts";
import { googleAddress } from "../accounts.ts";
import { googleUrl } from "../urls.ts";

export const API = "https://www.googleapis.com/calendar/v3";
const DAY_MS = 24 * 60 * 60 * 1000;
// The daily check looks at events that ended up to a week ago, and every
// upcoming one.
export const CHECK_FROM_MS = 7 * DAY_MS;
// The daily check hides guests from each other on this many existing events a
// day, so Google never gets a burst of writes.
export const GUEST_LISTS_A_DAY = 25;
export const GUEST_LISTS_KIND = "google-guest-lists";
/** Google's client options, and the QStash to ask for deliveries (tests pass a fake). */
export type Deps = GoogleDeps & { qstash?: QStashClient | null };

export const Anything = z.unknown();
export const Made = z.object({ id: z.string().min(1) });
export const CalendarAnswer = z.object({ summary: z.string().optional() });

/** Google's id for an HQ event: its id without hyphens, which is base32hex. */
export function googleEventId(eventId: string): string {
  return eventId.replaceAll("-", "").toLowerCase();
}

/** The HQ event a Google id was made from, or null for one HQ didn't make. */
export function hqEventId(googleId: string): string | null {
  const parts =
    /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(
      googleId,
    );
  return parts && parts.slice(1).join("-");
}

export function calendarUrl(googleCalendarId: string, rest = ""): string {
  return `${API}/calendars/${encodeURIComponent(googleCalendarId)}${rest}`;
}

export function eventUrl(
  googleCalendarId: string,
  googleId: string,
  rest = "",
) {
  return calendarUrl(googleCalendarId, `/events/${googleId}${rest}`);
}

/** Google answered that it was deleted, not only that it can't be found. */
export const wasDeleted = (error: unknown) =>
  error instanceof GoogleRequestFailed && error.status === 410;

/** Google answered that the calendar or event isn't there. */
export function isGone(error: unknown): boolean {
  return (
    error instanceof GoogleRequestFailed &&
    (error.status === 404 || error.status === 410)
  );
}

export function request<T>(
  db: Database,
  deps: Deps,
  url: string,
  schema: z.ZodType<T>,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    once?: boolean;
  } = {},
): Promise<T> {
  return googleRequest(
    { db, account: "calendar", url: googleUrl(url, deps.env), schema, ...init },
    deps,
  );
}

/** Deletes something at Google that may already be gone. */
export async function remove(db: Database, deps: Deps, url: string) {
  try {
    await request(db, deps, url, Anything, { method: "DELETE" });
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

// Calendars.

/** The address of the calendar account HQ acts as now. */
export const connectedAddress = (deps: Deps) =>
  googleAddress("calendar", deps.env);

/**
 * Which of several failures the work ends with: the one that's tried again
 * soonest. An ordinary failure is, then a limit, then running out of time. The
 * rest wait until something else changes, so they never hide those.
 */
export const toThrow = (errors: unknown[]) =>
  errors.find((error) => !onlyWaits(error)) ??
  errors.find((error) => !(error instanceof Waiting)) ??
  errors.find((error) => error instanceof OutOfTime) ??
  errors[0];

/** Nothing else asked of Google now would get through either. */
export const isDown = (error: unknown) =>
  error instanceof GoogleUnavailable ||
  error instanceof GoogleTimeout ||
  error instanceof GoogleDailyLimit ||
  error instanceof GoogleConnectionBroken ||
  // What fetch throws when the connection fails.
  error instanceof TypeError;

/** The step that says making a calendar has waited out one 5xx. */
export const WAITED = "waited";

/** Runs a step at once, for the repairs the daily check makes itself. */
export const atOnce: Step = (_name, fn) => fn();
