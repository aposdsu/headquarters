import { createHash, randomBytes } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import badRequest from "./answers/calendar/error-400-bad-request.json";
import signInRefused from "./answers/calendar/error-401-invalid-token.json";
import notAllowed from "./answers/calendar/error-403-not-allowed.json";
import tooFast from "./answers/calendar/error-403-too-fast-for-user.json";
import tooFastForAll from "./answers/calendar/error-403-too-fast.json";
import useLimit from "./answers/calendar/error-403-use-limit.json";
import notFound from "./answers/calendar/error-404-not-found.json";
import idTaken from "./answers/calendar/error-409-id-taken.json";
import alreadyDeleted from "./answers/calendar/error-410-already-deleted.json";
import down from "./answers/calendar/error-500.json";
import emptyPage from "./answers/calendar/list-empty-page-with-more.json";
import permissionMissing from "./answers/gmail/error-403-permission-missing.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { allows, type GoogleSignIn, nameOf } from "./google-sign-in.ts";
import { kept, type Store } from "./store.ts";

// The mock of a member's own Google Calendar. Every made-up person has the same
// four calendars, with things that happen every week, so there's always
// something to see. What HQ adds is kept. Google doesn't document everything, so
// these are guesses: the answer for a missing permission, and for writing to a
// calendar they can only read.

export const CALENDAR_URL = "https://www.googleapis.com/calendar/v3/";

const SERVICE = "members-calendars";
const COPY = "member-calendar-event";
const CALL = "member-calendar-call";

const ZONE = "America/Los_Angeles";
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const COPY_DAYS = 366;
const MOST_CALENDARS = 250;
const MOST_EVENTS = 2_500;
const MOST_A_MINUTE = 600;
const MOST_A_MINUTE_FOR_ALL = 10_000;
/** Google's rule for an event's ID: the letters a to v and digits. */
const EVENT_ID = /^[a-v0-9]{5,1024}$/;
const PAGE = "made-up-page-";

type Role = "owner" | "reader" | "freeBusyReader";
type Calendar = {
  id: string;
  name: string;
  role: Role;
  primary?: true;
  weekly: Weekly[];
};
type Weekly = {
  title: string;
  /** 0 is Sunday. */
  day: number;
  /** Hours and minutes, or a whole day without them. */
  from?: [number, number];
  to?: [number, number];
  /** Doesn't make them busy. */
  free?: true;
  declined?: true;
};
type When = { date?: string; dateTime?: string; timeZone?: string };
type Event = {
  id: string;
  status: "confirmed" | "cancelled";
  summary?: string;
  description?: string;
  location?: string;
  start: When;
  end: When;
  transparency?: "transparent";
  attendees?: object[];
};
type Copy = { email: string; calendarId: string; event: Event };

export type AddedCopy = {
  id: string;
  email: string;
  calendar: string;
  title: string;
  start: string;
  deleted: boolean;
};

const FAMILY = "Family";
const CLASSES = "Classes";

function calendarsOf(email: string): Calendar[] {
  const theirs = createHash("sha256").update(email).digest("hex").slice(0, 12);
  const id = (name: string) => `${name}-${theirs}@group.calendar.google.com`;
  return [
    {
      id: email,
      name: nameOf(email),
      role: "owner",
      primary: true,
      weekly: [
        { title: "Shift at the library", day: 2, from: [15, 0], to: [17, 0] },
        {
          title: "Trivia night",
          day: 3,
          from: [19, 0],
          to: [21, 0],
          declined: true,
        },
        { title: "Recycling day", day: 5, free: true },
      ],
    },
    {
      id: id("classes"),
      name: CLASSES,
      role: "owner",
      weekly: [
        { title: "Biology lecture", day: 1, from: [10, 0], to: [10, 50] },
        { title: "Biology lecture", day: 3, from: [10, 0], to: [10, 50] },
        { title: "Statistics lab", day: 5, from: [13, 0], to: [14, 50] },
      ],
    },
    {
      id: id("family"),
      name: FAMILY,
      role: "reader",
      weekly: [{ title: "Family dinner", day: 0, from: [18, 0], to: [20, 0] }],
    },
    {
      id: id("rooms"),
      name: "Room bookings",
      role: "freeBusyReader",
      weekly: [{ title: "Booked", day: 4, from: [12, 0], to: [13, 0] }],
    },
  ];
}

/** Everything that happens each week on a calendar, between two times. */
function weeklyEvents({ weekly }: Calendar, from: Date, to: Date): Event[] {
  const found: Event[] = [];
  const first = new TZDate(from.getTime() - DAY_MS, ZONE);
  for (let n = 0; ; n++) {
    const at = (days: number, [h, m]: [number, number] = [0, 0]) =>
      new TZDate(
        first.getFullYear(),
        first.getMonth(),
        first.getDate() + n + days,
        h,
        m,
        0,
        ZONE,
      );
    const day = at(0);
    if (day >= to) return found;
    for (const [i, one] of weekly.entries()) {
      if (one.day !== day.getDay()) continue;
      const when = (time: Date): When =>
        one.from
          ? { dateTime: new Date(time.getTime()).toISOString(), timeZone: ZONE }
          : { date: dateOf(time) };
      found.push({
        id: `madeup${i}${dateOf(day).replaceAll("-", "")}`,
        status: "confirmed",
        summary: one.title,
        start: when(at(0, one.from)),
        end: when(one.to ? at(0, one.to) : at(1)),
        ...(one.free && { transparency: "transparent" }),
        ...(one.declined && {
          attendees: [{ self: true, responseStatus: "declined" }],
        }),
      });
    }
  }
}

const dateOf = (time: Date) => {
  const day = new TZDate(time.getTime(), ZONE);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
};

/** When it is, as a time in milliseconds, or NaN. */
function timeOf(when: When | undefined): number {
  if (when?.dateTime) return Date.parse(when.dateTime);
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(when?.date ?? "") ?? [];
  return y ? new TZDate(+y, +m! - 1, +d!, 0, 0, 0, ZONE).getTime() : NaN;
}

/** Google's answer for a bad request, with a reason of its own. */
const refuse = (reason: string, message: string) =>
  json(400, {
    error: {
      errors: [{ domain: "global", reason, message }],
      code: 400,
      message,
    },
  });

export function createMembersCalendars(
  store: Store,
  signIn: Pick<GoogleSignIn, "accessOf">,
) {
  async function answer(request: Request): Promise<Response> {
    const isRead = request.method === "GET";
    const url = new URL(request.url);
    const path = url.pathname.slice(new URL(CALENDAR_URL).pathname.length);
    const [, calendar, eventId] =
      /^calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path) ?? [];
    const failure = await store.takeFailure(SERVICE, [
      "refused",
      "permission-missing",
      "access-ended",
      "sign-in-refused",
      "too-many",
      "use-limit",
      "down",
      "slow",
      ...(isRead ? [] : (["answer-lost"] as const)),
    ]);
    if (failure === "access-ended" || failure === "sign-in-refused")
      return json(401, signInRefused);
    const who = await signIn.accessOf(request);
    if (!who) return json(401, signInRefused);
    switch (failure) {
      case "refused":
        return json(400, badRequest);
      case "permission-missing":
        return json(403, permissionMissing);
      case "too-many":
        return json(403, tooFast);
      case "use-limit":
        return json(403, useLimit);
      case "down":
        return json(500, down);
      case "slow":
        return neverAnswer(request);
    }
    const limit = await spend(who.email);
    if (limit) return json(403, limit);

    const isGone = await store.takeFailure(SERVICE, ["calendar-deleted"]);
    const theirs = calendarsOf(who.email).filter(
      ({ name }) => !(isGone && name === CLASSES),
    );
    if (isRead && path === "users/me/calendarList")
      return allows(who, "calendar.calendarlist.readonly")
        ? list(theirs, url.searchParams)
        : json(403, permissionMissing);
    if (calendar !== undefined) {
      const id = decodeURIComponent(calendar);
      const found = theirs.find((c) => c.id === id);
      if (isRead && eventId === undefined)
        return allows(who, "calendar.events.readonly", "calendar.events.owned")
          ? events(request, who.email, found, url.searchParams)
          : json(403, permissionMissing);
      if (
        (request.method === "POST" && eventId === undefined) ||
        (["PUT", "DELETE"].includes(request.method) && eventId !== undefined)
      ) {
        if (!allows(who, "calendar.events.owned"))
          return json(403, permissionMissing);
        const answer = await write(request, who.email, found, eventId);
        return failure === "answer-lost" ? loseAnswer() : answer;
      }
    }
    throw new Error(
      `The mock member calendar doesn't know ${request.method} ${url.pathname}. Teach it what Google's documentation says.`,
    );
  }

  /** Counts the call, and answers which limit it's over. */
  async function spend(email: string) {
    const db = await store.tables();
    const at = now();
    await db
      .delete(kept)
      .where(
        and(
          eq(kept.kind, CALL),
          lt(kept.at, new Date(at.getTime() - MINUTE_MS)),
        ),
      );
    const theirs = sql`${kept.data}->>'email' = ${email}`;
    const [row] = await db
      .select({
        all: count(),
        theirs: sql<number>`(count(*) filter (where ${theirs}))::int`,
      })
      .from(kept)
      .where(eq(kept.kind, CALL));
    if (row!.theirs >= MOST_A_MINUTE) return tooFast;
    if (row!.all >= MOST_A_MINUTE_FOR_ALL) return tooFastForAll;
    await store.keep(CALL, randomBytes(8).toString("hex"), at, { email });
    return null;
  }

  async function list(
    theirs: Calendar[],
    query: URLSearchParams,
  ): Promise<Response> {
    const role = query.get("minAccessRole");
    if (role !== null && role !== "owner")
      throw new Error(
        `The mock member calendar doesn't know minAccessRole=${role}. Teach it what Google's documentation says.`,
      );
    const isSplit = await store.takeFailure(SERVICE, ["more-calendars"]);
    const page = pageOf(
      theirs.filter((c) => role === null || c.role === role),
      query,
      isSplit ? 1 : MOST_CALENDARS,
      100,
    );
    return json(200, {
      kind: "calendar#calendarList",
      ...page,
      items: page.items.map((c) => ({
        kind: "calendar#calendarListEntry",
        id: c.id,
        summary: c.name,
        timeZone: ZONE,
        accessRole: c.role,
        ...(c.primary && { primary: true }),
      })),
    });
  }

  async function events(
    request: Request,
    email: string,
    calendar: Calendar | undefined,
    query: URLSearchParams,
  ): Promise<Response> {
    if (!calendar) return json(404, notFound);
    if (calendar.name === FAMILY)
      switch (
        await store.takeFailure(SERVICE, [
          "one-forbidden",
          "one-gone",
          "one-slow",
        ])
      ) {
        case "one-forbidden":
          return json(403, notAllowed);
        case "one-gone":
          return json(404, notFound);
        case "one-slow":
          return neverAnswer(request);
      }
    const [from, to] = ["timeMin", "timeMax"].map(
      (name) => new Date(query.get(name) ?? NaN),
    ) as [Date, Date];
    if (query.get("singleEvents") !== "true" || isNaN(+from) || isNaN(+to))
      throw new Error(
        "The mock member calendar doesn't know a read without singleEvents=true, timeMin and timeMax. Teach it what Google's documentation says.",
      );
    if (to <= from) return json(400, badRequest);
    // Only where the reading starts, so the page after it has the events.
    if (
      !query.has("pageToken") &&
      (await store.takeFailure(SERVICE, ["empty-page"]))
    )
      return json(200, { ...emptyPage, nextPageToken: `${PAGE}0` });
    const added = (await copiesOf(email, calendar.id)).filter(
      ({ status }) => status !== "cancelled",
    );
    const found = [...weeklyEvents(calendar, from, to), ...added]
      .filter((e) => timeOf(e.end) > +from && timeOf(e.start) < +to)
      .sort((a, b) => timeOf(a.start) - timeOf(b.start));
    const page = pageOf(found, query, MOST_EVENTS, 250);
    return json(200, {
      kind: "calendar#events",
      summary: calendar.name,
      timeZone: ZONE,
      accessRole: calendar.role,
      ...page,
      items: page.items.map((e) =>
        calendar.role === "freeBusyReader"
          ? {
              kind: "calendar#event",
              id: e.id,
              status: e.status,
              visibility: "private",
              start: e.start,
              end: e.end,
            }
          : shown(e),
      ),
    });
  }

  async function write(
    request: Request,
    email: string,
    calendar: Calendar | undefined,
    eventId: string | undefined,
  ): Promise<Response> {
    if (!calendar) return json(404, notFound);
    if (calendar.role !== "owner") return json(403, notAllowed);
    const sent =
      request.method === "DELETE"
        ? null
        : ((await request.json().catch(() => null)) as Partial<Event> | null);
    const id = eventId ?? sent?.id ?? randomBytes(13).toString("hex");
    const before = (await copiesOf(email, calendar.id)).find(
      (e) => e.id === id,
    );
    const keep = (event: Event) =>
      store.keep(
        COPY,
        `${email} ${calendar.id} ${id}`,
        now(),
        { email, calendarId: calendar.id, event } satisfies Copy,
        COPY_DAYS,
      );
    if (request.method === "DELETE") {
      if (!before) return json(404, notFound);
      if (before.status === "cancelled") return json(410, alreadyDeleted);
      await keep({ ...before, status: "cancelled" });
      return new Response(null, { status: 204 });
    }
    if (!EVENT_ID.test(id))
      return refuse("invalid", "Invalid resource id value.");
    const [from, to] = [timeOf(sent?.start), timeOf(sent?.end)];
    if (isNaN(from)) return refuse("required", "Missing start time.");
    if (isNaN(to)) return refuse("required", "Missing end time.");
    if (to < from) return json(400, badRequest);
    // A deleted event keeps its ID: making one with it is refused, and
    // replacing it brings it back.
    if (request.method === "POST" && before) return json(409, idTaken);
    if (request.method === "PUT" && !before) return json(404, notFound);
    const { summary, description, location, status, start, end } = sent!;
    const event: Event = {
      id,
      status: status ?? "confirmed",
      summary,
      description,
      location,
      start: start!,
      end: end!,
    };
    await keep(event);
    return json(200, shown(event));
  }

  async function copiesOf(email: string, calendarId: string) {
    return (await allCopies())
      .filter((c) => c.email === email && c.calendarId === calendarId)
      .map(({ event }) => event);
  }

  async function allCopies() {
    const db = await store.tables();
    const rows = await db
      .select({ key: kept.id, data: kept.data })
      .from(kept)
      .where(eq(kept.kind, COPY))
      .orderBy(desc(kept.at), desc(kept.id));
    return rows.map(({ key, data }) => ({ key, ...(data as Copy) }));
  }

  return {
    answer,

    /** The events HQ added to people's calendars, the newest first. */
    copies: async (): Promise<AddedCopy[]> =>
      (await allCopies()).map(({ key, email, calendarId, event }) => ({
        id: key,
        email,
        calendar:
          calendarsOf(email).find(({ id }) => id === calendarId)?.name ??
          calendarId,
        title: event.summary ?? "",
        start: new Date(timeOf(event.start)).toISOString(),
        deleted: event.status === "cancelled",
      })),

    /** The person deletes one in their own calendar. */
    async deleteCopy(id: string): Promise<void> {
      const copy = (await allCopies()).find(({ key }) => key === id);
      if (!copy) throw new Error("There's no such event.");
      const { email, calendarId, event } = copy;
      await store.keep(
        COPY,
        id,
        now(),
        {
          email,
          calendarId,
          event: { ...event, status: "cancelled" },
        } satisfies Copy,
        COPY_DAYS,
      );
    },
  };
}

const shown = (event: Event) => ({
  kind: "calendar#event",
  iCalUID: `${event.id}@google.com`,
  ...event,
});

/** One page of a list, and where the next starts. */
function pageOf<T>(
  all: T[],
  query: URLSearchParams,
  most: number,
  usual: number,
): { items: T[]; nextPageToken?: string } {
  const from = Number(query.get("pageToken")?.slice(PAGE.length) ?? 0);
  const size = Math.min(Number(query.get("maxResults") ?? usual), most);
  return {
    items: all.slice(from, from + size),
    ...(all.length > from + size && {
      nextPageToken: `${PAGE}${from + size}`,
    }),
  };
}
