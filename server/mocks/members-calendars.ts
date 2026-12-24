import { createHash, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { now } from "../clock.ts";
import badRequest from "./answers/calendar/error-400-bad-request.json";
import signInRefused from "./answers/calendar/error-401-invalid-token.json";
import notAllowed from "./answers/calendar/error-403-not-allowed.json";
import tooFast from "./answers/calendar/error-403-too-fast-for-user.json";
import useLimit from "./answers/calendar/error-403-use-limit.json";
import notFound from "./answers/calendar/error-404-not-found.json";
import idTaken from "./answers/calendar/error-409-id-taken.json";
import alreadyDeleted from "./answers/calendar/error-410-already-deleted.json";
import down from "./answers/calendar/error-500.json";
import emptyPage from "./answers/calendar/list-empty-page-with-more.json";
import permissionMissing from "./answers/gmail/error-403-permission-missing.json";
import {
  createSpeedLimit,
  type Event,
  EVENT_ID,
  MOST_EVENTS,
  PAGE,
  pageOf,
  refuse,
  timeOf,
  type Weekly,
  weeklyEvents,
  ZONE,
} from "./calendar-parts.ts";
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

const COPY_DAYS = 366;
const MOST_CALENDARS = 250;

type Role = "owner" | "reader" | "freeBusyReader";
type Calendar = {
  id: string;
  name: string;
  role: Role;
  primary?: true;
  weekly: Weekly[];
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

export function createMembersCalendars(
  store: Store,
  signIn: Pick<GoogleSignIn, "accessOf">,
) {
  const spend = createSpeedLimit(store, "member-calendar-call");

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
    const found = [...weeklyEvents(calendar.weekly, from, to), ...added]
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
