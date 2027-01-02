import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  hiddenGoogleCalendars,
  members,
  notBusyGoogleCalendars,
  signInMethods,
} from "../db/schema.ts";
import { googleUrl } from "./urls.ts";
import { outsideFetch } from "../mocks/outside.ts";

// A member's own Google Calendar: connected
// through the external "members" project with Better Auth, which keeps the
// tokens encrypted (server/auth.ts). HQ reads the member's calendars and
// events from Google whenever they look and stores none of them.

/** Better Auth's provider id for the connection, and the `account` rows' provider_id. */
export const CALENDAR_PROVIDER = "google-calendar";

/** Everything HQ asks Google for: the list of calendars and their events, read only. */
export const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];

export const CALENDAR_LIST_URL =
  "https://www.googleapis.com/calendar/v3/users/me/calendarList";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

// A page waits this long for Google, all calls together, then shows the
// chapter's part without the member's own events.
const TIMEOUT_MS = 5_000;
// An access token this close to expiring is refreshed first.
const EXPIRY_MARGIN_MS = 60_000;

type Env = Record<string, string | undefined>;

export type MemberGoogleDeps = {
  fetch?: typeof fetch;
  env?: Env;
  timeoutMs?: number;
};

export type GoogleCalendar = {
  id: string;
  name: string;
  /** Whether its events show on Events (the Filter's choice). */
  shown: boolean;
  /** Whether its events make the member busy (Google Calendar settings). */
  countsAsBusy: boolean;
};

export type GoogleEvent = {
  calendarId: string;
  calendarName: string;
  title: string;
  /**
   * When it starts and ends. An all-day event's are midnight UTC of its first
   * day and of the day after its last, since Google gives only dates.
   */
  start: Date;
  end: Date;
  allDay: boolean;
  /**
   * Whether it makes the member busy: false for an event Google shows as
   * "free" (a birthday, say) and one the member declined.
   */
  busy: boolean;
  /** What tells a copy of a chapter event: its id, iCalendar UID and description. */
  id?: string;
  iCalUID?: string;
  description?: string;
};

export type OwnEvents =
  | { status: "not-connected" }
  | {
      status: "ok";
      calendars: GoogleCalendar[];
      /** The events of the calendars the member shows, for listing on Events. */
      events: GoogleEvent[];
      /**
       * The events of the calendars that count as busy, shown or not: what
       * clashes, Fits your free time and the free-time map go by.
       */
      busyEvents: GoogleEvent[];
    }
  /** Google was slow, down or answered something unexpected. */
  | { status: "failed" }
  /** Google revoked HQ's access, or the member didn't grant all of it. */
  | { status: "access-ended" };

export type CalendarConnection = { email: string; connectedAt: Date };

/** The member's calendar connection with its tokens (encrypted), or null. */
export async function connectionRow(db: Database, memberId: string) {
  const [row] = await db
    .select({
      id: signInMethods.id,
      email: signInMethods.accountId,
      accessToken: signInMethods.accessToken,
      refreshToken: signInMethods.refreshToken,
      expiresAt: signInMethods.accessTokenExpiresAt,
      scope: signInMethods.scope,
      createdAt: signInMethods.createdAt,
      updatedAt: signInMethods.updatedAt,
    })
    .from(signInMethods)
    .innerJoin(members, eq(members.accountId, signInMethods.userId))
    .where(
      and(
        eq(members.id, memberId),
        eq(signInMethods.providerId, CALENDAR_PROVIDER),
      ),
    );
  return row ?? null;
}

/** The Google account the member connected, or null. Calls nothing outside HQ. */
export async function getCalendarConnection(
  db: Database,
  memberId: string,
): Promise<CalendarConnection | null> {
  const row = await connectionRow(db, memberId);
  return row ? { email: row.email, connectedAt: row.createdAt } : null;
}

/** Better Auth's token encryption (account.encryptOAuthTokens), keyed by BETTER_AUTH_SECRET. */
export function decryptToken(stored: string, env: Env = process.env) {
  return symmetricDecrypt({ key: env.BETTER_AUTH_SECRET ?? "", data: stored });
}

/** Google revoked HQ's access to the member's calendar, or it expired. */
export class AccessEnded extends Error {}

// Far more than anyone's calendars fill, so only a Google that never stops
// saying there's more gets this far.
const MOST_PAGES = 20;

/**
 * Everything on a list from Google. A page can be short or empty with more
 * after it, so only a page that names no next one is the last. Fails when the
 * pages don't end, since part of a list would pass for all of it.
 */
export async function everyPage<T>(
  /** Reads one page; `next` goes at the end of its address, after its other settings. */
  read: (next: string) => Promise<{ items: T[]; nextPageToken?: string }>,
): Promise<T[]> {
  const all: T[] = [];
  let next = "";
  for (let page = 0; page < MOST_PAGES; page++) {
    const { items, nextPageToken } = await read(next);
    all.push(...items);
    if (!nextPageToken) return all;
    next = `&pageToken=${encodeURIComponent(nextPageToken)}`;
  }
  throw new Error(`Google's list went on past ${MOST_PAGES} pages.`);
}

/** One calendar the member can't read: it's gone, or no longer shared with them. */
class Unreadable extends Error {}

const Refused = z.object({
  error: z.object({ errors: z.array(z.object({ reason: z.string() })) }),
});

/** Whether Google's answer is about that calendar, not about HQ or its pace. */
async function isUnreadable(response: Response): Promise<boolean> {
  if (response.status === 404 || response.status === 410) return true;
  if (response.status !== 403) return false;
  const refused = Refused.safeParse(
    await response.json().catch(() => undefined),
  );
  return ["forbidden", "requiredAccessLevel"].includes(
    refused.data?.error.errors[0]?.reason ?? "",
  );
}

/**
 * The member's Google calendars and, from the ones they show or count as busy,
 * their events
 * between `from` and `to`, read from Google now. Never throws for Google's
 * sake: a slow or failing Google is `failed`, so the page still works.
 */
export async function loadOwnEvents(
  db: Database,
  memberId: string,
  /** Without a range, only the calendars are read (Google Calendar settings). */
  range: { from: Date; to: Date } | null,
  deps: MemberGoogleDeps = {},
): Promise<OwnEvents> {
  const row = await connectionRow(db, memberId);
  if (!row) return { status: "not-connected" };
  const granted = (row.scope ?? "").split(/[ ,]/);
  if (!row.refreshToken || CALENDAR_SCOPES.some((s) => !granted.includes(s))) {
    return { status: "access-ended" };
  }

  const env = deps.env ?? process.env;
  const fetchFn = deps.fetch ?? outsideFetch;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS);
  const get = async <T>(url: string, token: string, schema: z.ZodType<T>) => {
    const response = await fetchFn(googleUrl(url, env), {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (response.status === 401) throw new AccessEnded();
    if (await isUnreadable(response)) throw new Unreadable();
    if (!response.ok) throw new Error(`Google answered ${response.status}.`);
    return schema.parse(await response.json());
  };

  try {
    const token = await accessToken(db, row, { env, fetchFn, signal });
    const hidden = new Set(
      (
        await db
          .select({ id: hiddenGoogleCalendars.calendarId })
          .from(hiddenGoogleCalendars)
          .where(eq(hiddenGoogleCalendars.memberId, memberId))
      ).map((h) => h.id),
    );
    const notBusy = new Set(
      (
        await db
          .select({ id: notBusyGoogleCalendars.calendarId })
          .from(notBusyGoogleCalendars)
          .where(eq(notBusyGoogleCalendars.memberId, memberId))
      ).map((h) => h.id),
    );
    const list = await everyPage((next) =>
      get(`${CALENDAR_LIST_URL}?maxResults=250${next}`, token, CalendarList),
    );
    const own = list.find((c) => c.primary)?.id;
    const calendars = list.map((c) => ({
      id: c.id,
      name: c.summaryOverride ?? c.summary ?? c.id,
      shown: !hidden.has(c.id),
      countsAsBusy: !notBusy.has(c.id),
    }));
    if (!range) return { status: "ok", calendars, events: [], busyEvents: [] };
    const query = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      timeMin: range.from.toISOString(),
      timeMax: range.to.toISOString(),
      maxResults: "2500",
    });
    const perCalendar = await Promise.all(
      calendars
        .filter((c) => c.shown || c.countsAsBusy)
        .map(async (c) => {
          const found = await everyPage((next) =>
            get(
              `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${query}${next}`,
              token,
              Events,
            ),
          ).catch((error: unknown) => {
            // Only this calendar is left out. After any other trouble, or when
            // it's their own main one, the whole read fails, or the member
            // would look free when they aren't.
            if (error instanceof Unreadable && c.id !== own) return [];
            throw error;
          });
          return found
            .flatMap((e) => toEvent(e, c))
            .map((event) => ({ c, event }));
        }),
    );
    const byStart = (a: GoogleEvent, b: GoogleEvent) =>
      a.start.getTime() - b.start.getTime();
    const all = perCalendar.flat();
    const events = all
      .filter(({ c }) => c.shown)
      .map(({ event }) => event)
      .sort(byStart);
    const busyEvents = all
      .filter(({ c }) => c.countsAsBusy)
      .map(({ event }) => event)
      .sort(byStart);
    return { status: "ok", calendars, events, busyEvents };
  } catch (error) {
    if (error instanceof AccessEnded) return { status: "access-ended" };
    // Slow, down or an unexpected answer. Not reported: Google's being down
    // isn't a bug, and the page says so to the member.
    return { status: "failed" };
  }
}

/** A current access token, refreshed with the refresh token when it's about to expire. */
export async function accessToken(
  db: Database,
  row: NonNullable<Awaited<ReturnType<typeof connectionRow>>>,
  {
    env,
    fetchFn,
    signal,
  }: { env: Env; fetchFn: typeof fetch; signal: AbortSignal },
): Promise<string> {
  const fresh =
    row.accessToken &&
    row.expiresAt &&
    row.expiresAt.getTime() - EXPIRY_MARGIN_MS > now().getTime();
  if (fresh) return decryptToken(row.accessToken!, env);

  const response = await fetchFn(googleUrl(TOKEN_URL, env), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: await decryptToken(row.refreshToken!, env),
      client_id: env.GOOGLE_MEMBERS_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_MEMBERS_CLIENT_SECRET ?? "",
    }).toString(),
    signal,
  });
  const json: unknown = await response.json().catch(() => undefined);
  if (response.status === 400 && TokenError.safeParse(json).success) {
    throw new AccessEnded();
  }
  if (!response.ok) throw new Error(`Google answered ${response.status}.`);
  const { access_token, expires_in } = TokenAnswer.parse(json);
  await db
    .update(signInMethods)
    .set({
      accessToken: await symmetricEncrypt({
        key: env.BETTER_AUTH_SECRET ?? "",
        data: access_token,
      }),
      accessTokenExpiresAt: new Date(now().getTime() + expires_in * 1000),
      updatedAt: now(),
    })
    .where(eq(signInMethods.id, row.id));
  return access_token;
}

const TokenAnswer = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().default(3600),
});
const TokenError = z.object({ error: z.literal("invalid_grant") });

export const CalendarList = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        summaryOverride: z.string().optional(),
        primary: z.boolean().optional(),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

const When = z.object({
  date: z.string().optional(),
  dateTime: z.string().optional(),
});
const Events = z.object({
  items: z
    .array(
      z.object({
        status: z.string().optional(),
        summary: z.string().optional(),
        id: z.string().optional(),
        iCalUID: z.string().optional(),
        description: z.string().optional(),
        start: When.optional(),
        end: When.optional(),
        transparency: z.string().optional(),
        attendees: z
          .array(
            z.object({
              self: z.boolean().optional(),
              responseStatus: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

function toEvent(
  e: z.output<typeof Events>["items"][number],
  calendar: GoogleCalendar,
): GoogleEvent[] {
  if (e.status === "cancelled" || !e.start || !e.end) return [];
  const allDay = !e.start.dateTime;
  const start = new Date(e.start.dateTime ?? `${e.start.date}T00:00:00Z`);
  const end = new Date(e.end.dateTime ?? `${e.end.date}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  return [
    {
      calendarId: calendar.id,
      calendarName: calendar.name,
      // Google's own word for an event with no title.
      title: e.summary?.trim() || "(No title)",
      start,
      end,
      allDay,
      busy:
        calendar.countsAsBusy &&
        e.transparency !== "transparent" &&
        !e.attendees?.some((a) => a.self && a.responseStatus === "declined"),
      ...(e.id ? { id: e.id } : {}),
      ...(e.iCalUID ? { iCalUID: e.iCalUID } : {}),
      ...(e.description ? { description: e.description } : {}),
    },
  ];
}

/**
 * Better Auth's user info for the connection: the Google account's address,
 * read from the member's main calendar, whose id is that address. This way
 * HQ asks Google for nothing but calendars (no email or profile permission).
 */
export async function primaryCalendarUser(
  accessTokenValue: string,
  deps: MemberGoogleDeps = {},
) {
  const env = deps.env ?? process.env;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS);
  const calendars = await everyPage(async (next) => {
    const response = await (deps.fetch ?? outsideFetch)(
      googleUrl(
        `${CALENDAR_LIST_URL}?minAccessRole=owner&maxResults=250${next}`,
        env,
      ),
      { headers: { Authorization: `Bearer ${accessTokenValue}` }, signal },
    );
    return response.ok
      ? CalendarList.parse(await response.json())
      : { items: [] };
  });
  const primary = calendars.find((c) => c.primary);
  if (!primary) return null;
  return {
    id: primary.id,
    email: primary.id,
    emailVerified: true,
    name: primary.summary ?? primary.id,
  };
}
