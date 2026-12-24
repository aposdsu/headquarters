import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import calendarMade from "./answers/calendar/calendar-made.json";
import badRequest from "./answers/calendar/error-400-bad-request.json";
import signInRefused from "./answers/calendar/error-401-invalid-token.json";
import notAllowed from "./answers/calendar/error-403-not-allowed.json";
import notTheOrganizer from "./answers/calendar/error-403-not-the-organizer.json";
import tooFast from "./answers/calendar/error-403-too-fast-for-user.json";
import useLimit from "./answers/calendar/error-403-use-limit.json";
import notFound from "./answers/calendar/error-404-not-found.json";
import idTaken from "./answers/calendar/error-409-id-taken.json";
import deleted from "./answers/calendar/error-410-already-deleted.json";
import syncExpired from "./answers/calendar/error-410-sync-token-expired.json";
import changedSince from "./answers/calendar/error-412-changed-since.json";
import tooManyWrites from "./answers/calendar/error-429-too-fast.json";
import down from "./answers/calendar/error-500.json";
import leftBehind from "./answers/calendar/event-left-behind-by-a-move.json";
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
import { type FailureOf, json, loseAnswer, neverAnswer } from "./failures.ts";
import { allows, type GoogleSignIn } from "./google-sign-in.ts";
import { CALENDAR_URL } from "./members-calendars.ts";
import { keepIn, kept, type Store } from "./store.ts";

// The mock of the chapter's own Google calendars, which HQ makes and writes to
// as its calendar account, and of the ones other people share with it. Google
// doesn't document everything, so these are guesses: that a missing permission
// is a 403, that a deleted calendar answers 410 and tells no guest, that every
// guest is emailed again when the same event is sent twice with "tell everyone",
// that an answer survives a move, what a sharing rule is named, that sharing
// again with the same person emails them again, and that replacing a deleted
// event brings it back.

/** Where anyone can read a public calendar as a file. */
export const PUBLIC_ICAL_URL = "https://calendar.google.com/calendar/ical/";

const SERVICE = "chapter-calendars";
const CALENDAR = "chapter-calendar";
const EVENT = "chapter-calendar-event";
const EMAIL = "chapter-calendar-email";
const NUMBER = "chapter-calendar-number";

const EVENT_DAYS = 366;
/** HQ keeps a calendar's ID for good, so the mock never lets go of one. */
const CALENDAR_DAYS = 36_500;
const MOST_RULES = 250;
const SYNC = "made-up-sync-";

export type Answer = "needsAction" | "accepted" | "declined" | "tentative";
type Guest = { email: string; displayName?: string; responseStatus: Answer };
type ChapterEvent = Omit<Event, "attendees"> & {
  attendees?: Guest[];
  guestsCanInviteOthers?: boolean;
  guestsCanSeeOtherGuests?: boolean;
};
type KeptEvent = {
  calendarId: string;
  event: ChapterEvent;
  /** A new one for every change, across all calendars. */
  version: number;
};
type Rule = {
  id: string;
  role: string;
  scope: { type: string; value?: string };
};
type State = "here" | "hidden" | "deleted";
type KeptCalendar = {
  id: string;
  /** Its place in the order they were made. */
  number: number;
  name: string;
  timeZone: string;
  owner: string;
  state: State;
  rules: Rule[];
};
type Why = "invited" | "changed" | "cancelled" | "shared";
type KeptEmail = {
  number: number;
  to: string;
  why: Why;
  title: string;
  calendar: string;
};

/** Calendars other people keep and share with HQ's account. */
const OTHERS: {
  id: string;
  name: string;
  isPublic: boolean;
  weekly: Weekly[];
}[] = [
  {
    id: "made-up-campus-events@group.calendar.google.com",
    name: "Campus events",
    isPublic: true,
    weekly: [
      { title: "Farmers market", day: 4, from: [10, 0], to: [14, 0] },
      { title: "Free museum day", day: 6 },
    ],
  },
  {
    id: "made-up-alumni-board@group.calendar.google.com",
    name: "Alumni board",
    isPublic: false,
    weekly: [{ title: "Board call", day: 1, from: [18, 0], to: [19, 0] }],
  },
];

/** The permissions that would do for each kind of call. HQ asks for three of them. */
const NEEDS = {
  calendar: ["calendar", "calendar.app.created", "calendar.calendars"],
  sharing: ["calendar", "calendar.acls"],
  write: [
    "calendar",
    "calendar.app.created",
    "calendar.events",
    "calendar.events.owned",
  ],
  read: [
    "calendar",
    "calendar.app.created",
    "calendar.events",
    "calendar.events.owned",
    "calendar.events.readonly",
  ],
  // The one for calendars HQ made itself doesn't cover others'.
  readOthers: ["calendar", "calendar.events", "calendar.events.readonly"],
  // Nor does it cover moving.
  move: ["calendar", "calendar.events", "calendar.events.owned"],
};

/** The calls it knows: the ones HQ makes. */
const CALLS = [
  /^POST calendars$/,
  /^(GET|PATCH|DELETE) calendars\/[^/]+$/,
  /^(GET|POST) calendars\/[^/]+\/(acl|events)$/,
  /^DELETE calendars\/[^/]+\/acl\/[^/]+$/,
  /^(GET|PUT|PATCH|DELETE) calendars\/[^/]+\/events\/[^/]+$/,
  /^POST calendars\/[^/]+\/events\/[^/]+\/move$/,
];

/** What a call is for, from its method and address. */
type Call = {
  request: Request;
  method: string;
  query: URLSearchParams;
  /** Whose account it's made as. */
  email: string;
  calendarId?: string;
  /** "acl" is who it's shared with. */
  part?: "acl" | "events";
  id?: string;
  isMove: boolean;
  body: Record<string, unknown>;
  failure: FailureOf<typeof SERVICE> | null;
};

const guestsIn = (body: Record<string, unknown>) =>
  (body.attendees ?? []) as Partial<Guest>[];

export function createChapterCalendars(
  store: Store,
  signIn: Pick<GoogleSignIn, "accessOf">,
) {
  const spend = createSpeedLimit(store, "chapter-calendar-call");

  async function answer(request: Request): Promise<Response> {
    const { method } = request;
    const url = new URL(request.url);
    const path = url.pathname.slice(new URL(CALENDAR_URL).pathname.length);
    const isKnown = CALLS.some((call) => call.test(`${method} ${path}`));
    if (!isKnown)
      throw new Error(
        `The mock chapter calendar doesn't know ${method} ${url.pathname}. Teach it what Google's documentation says.`,
      );
    const [, calendar, part, id, move] = path.split("/");
    const text = await request.text();
    const call: Omit<Call, "email" | "failure"> = {
      request,
      method,
      query: url.searchParams,
      calendarId: calendar && decodeURIComponent(calendar),
      part: part as Call["part"],
      id: id && decodeURIComponent(id),
      isMove: move !== undefined,
      body: text ? JSON.parse(text) : {},
    };

    const failure = await store.takeFailure(SERVICE, whatCanFail(call));
    if (failure === "sign-in-refused") return json(401, signInRefused);
    const who = await signIn.accessOf(request);
    if (!who) return json(401, signInRefused);
    switch (failure) {
      case "refused":
        return json(400, badRequest);
      case "permission-missing":
        return json(403, permissionMissing);
      case "too-many":
        return json(403, tooFast);
      case "calendar-too-many":
        return json(429, tooManyWrites);
      case "use-limit":
      case "invitations-limit":
        return json(403, useLimit);
      case "calendar-hidden":
        return json(404, notFound);
      case "calendar-deleted":
        return json(410, deleted);
      case "not-the-organizer":
        return json(403, notTheOrganizer);
      case "changed-since":
        return json(412, changedSince);
      case "sync-expired":
        return json(410, syncExpired);
      case "down":
        return json(500, down);
      case "slow":
        return neverAnswer(request);
    }
    const limit = await spend(who.email);
    if (limit) return json(403, limit);
    if (
      !allows(who, ...NEEDS[needOf(call)]) &&
      !(call.isMove && failure === "moves-work")
    )
      return json(403, permissionMissing);
    const answered = await store.alone((tx) =>
      carryOut(tx, { ...call, email: who.email, failure }),
    );
    // Only a change that was made can be made without HQ hearing of it.
    if (method === "GET" || !answered.ok) return answered;
    switch (
      await store.takeFailure(SERVICE, [
        "answer-lost",
        "done-then-down",
        ...(calendar === undefined ? (["make-answer-lost"] as const) : []),
      ])
    ) {
      case "done-then-down":
        return json(500, down);
      case "answer-lost":
      case "make-answer-lost":
        return loseAnswer();
      default:
        return answered;
    }
  }

  async function carryOut(tx: Database, call: Call): Promise<Response> {
    const { calendarId, part, method, email } = call;
    if (calendarId === undefined) return make(tx, call);
    if (part === "events" && method === "GET" && !call.id) {
      const others = OTHERS.find(({ id }) => id === calendarId);
      if (others) return listOthers(tx, call, others);
      // Their own main calendar, which HQ never puts anything on.
      if (calendarId === "primary" || calendarId === email)
        return listed(call, [], { summary: email, accessRole: "owner" }, 0);
    }
    const calendar = await calendarWith(tx, calendarId);
    const role = calendar && roleOf(calendar, email);
    if (!role) return json(404, notFound);
    if (calendar.state === "deleted") return json(410, deleted);
    const isOwner = role === "owner";
    if (!isOwner && (method !== "GET" || part === "acl"))
      return json(403, notAllowed);
    if (part === "acl") return sharing(tx, call, calendar);
    if (part === "events") {
      if (call.isMove) return moveEvent(tx, call, calendar);
      if (call.id !== undefined || method === "POST")
        return oneEvent(tx, call, calendar);
      const { query } = call;
      const found = await eventsOn(tx, calendar.id);
      return listed(
        call,
        listable(found, query),
        { summary: calendar.name, accessRole: role },
        await lastNumber(tx),
      );
    }
    if (method === "DELETE") {
      await keepCalendar(tx, { ...calendar, state: "deleted" });
      return new Response(null, { status: 204 });
    }
    const name = call.body.summary;
    if (method !== "PATCH" || typeof name !== "string")
      return json(200, shownCalendar(calendar));
    await keepCalendar(tx, { ...calendar, name });
    return json(200, shownCalendar({ ...calendar, name }));
  }

  async function make(tx: Database, { body, email }: Call): Promise<Response> {
    const { summary, timeZone } = body;
    if (typeof summary !== "string" || !summary)
      return refuse("required", "Missing title.");
    const calendar: KeptCalendar = {
      id: `made-up-${randomBytes(16).toString("hex")}@group.calendar.google.com`,
      number: await nextNumber(tx),
      name: summary,
      timeZone: typeof timeZone === "string" ? timeZone : ZONE,
      owner: email,
      state: "here",
      rules: [ruleFor("owner", { type: "user", value: email })],
    };
    await keepCalendar(tx, calendar);
    return json(200, shownCalendar(calendar));
  }

  async function sharing(
    tx: Database,
    { method, query, id, body }: Call,
    calendar: KeptCalendar,
  ): Promise<Response> {
    const { rules } = calendar;
    if (method === "GET") {
      const page = pageOf(rules, query, MOST_RULES, 100);
      return json(200, { kind: "calendar#acl", ...page });
    }
    if (method === "DELETE") {
      if (!rules.some((rule) => rule.id === id)) return json(404, notFound);
      await keepCalendar(tx, {
        ...calendar,
        rules: rules.filter((rule) => rule.id !== id),
      });
      return new Response(null, { status: 204 });
    }
    const { role, scope } = body as Partial<Rule>;
    if (!role || !scope?.type || (scope.type !== "default" && !scope.value))
      return refuse("required", "Missing role or scope.");
    const rule = ruleFor(role, scope);
    await keepCalendar(tx, {
      ...calendar,
      rules: [...rules.filter(({ id }) => id !== rule.id), rule],
    });
    if (scope.type === "user" && query.get("sendNotifications") !== "false")
      await sendEmail(tx, scope.value!, "shared", "", calendar);
    return json(200, rule);
  }

  /** Reads, makes, replaces, changes or deletes one event. */
  async function oneEvent(
    tx: Database,
    { request, method, query, id: asked, body, failure }: Call,
    calendar: KeptCalendar,
  ): Promise<Response> {
    const id =
      asked ??
      (typeof body.id === "string" ? body.id : randomBytes(13).toString("hex"));
    const before = await eventWith(tx, calendar.id, id);
    if (method === "GET")
      return before ? json(200, shown(before)) : json(404, notFound);
    const isDeleted = before?.event.status === "cancelled";
    if (method !== "POST") {
      if (!before) return json(404, notFound);
      if (method === "DELETE" && isDeleted) return json(410, deleted);
      const version = request.headers.get("if-match");
      if (version !== null && version !== etagOf(before))
        return json(412, changedSince);
    }
    const tells = query.get("sendUpdates") ?? "externalOnly";
    if (method === "DELETE") {
      await keepEvent(tx, calendar.id, {
        ...before!.event,
        status: "cancelled",
      });
      await tell(tx, tells, calendar, before!.event, () => "cancelled");
      return new Response(null, { status: 204 });
    }
    if (!EVENT_ID.test(id))
      return refuse("invalid", "Invalid resource id value.");
    const sent =
      method === "PATCH" ? { ...before!.event, ...fields(body) } : fields(body);
    const [from, to] = [timeOf(sent.start), timeOf(sent.end)];
    if (isNaN(from)) return refuse("required", "Missing start time.");
    if (isNaN(to)) return refuse("required", "Missing end time.");
    if (to < from) return json(400, badRequest);
    const event: ChapterEvent = {
      ...sent,
      id,
      // Replacing a deleted event brings it back, unless it's sent as deleted.
      status: sent.status ?? "confirmed",
      start: sent.start!,
      end: sent.end!,
      attendees: (sent.attendees ?? []).map((guest) => ({
        ...guest,
        responseStatus:
          failure === "answers-reset"
            ? "needsAction"
            : (guest.responseStatus ?? "needsAction"),
      })),
    };
    // A deleted event keeps its ID.
    if (method === "POST" && before)
      return failure === "id-clash-missed"
        ? json(200, shown({ ...before, event }))
        : json(409, idTaken);
    const written = await keepEvent(tx, calendar.id, event);
    if (event.status !== "cancelled") {
      const had = new Set(
        (isDeleted ? [] : (before?.event.attendees ?? [])).map(addressOf),
      );
      await tell(tx, tells, calendar, event, (guest) =>
        had.has(addressOf(guest)) ? "changed" : "invited",
      );
      const has = new Set(event.attendees!.map(addressOf));
      const dropped = (before?.event.attendees ?? []).filter(
        (guest) => had.has(addressOf(guest)) && !has.has(addressOf(guest)),
      );
      await tell(
        tx,
        tells,
        calendar,
        { ...event, attendees: dropped },
        () => "cancelled",
      );
    }
    return json(200, shown(written));
  }

  async function moveEvent(
    tx: Database,
    { query, id, email }: Call,
    from: KeptCalendar,
  ): Promise<Response> {
    const to = await calendarWith(tx, query.get("destination") ?? "");
    const role = to && roleOf(to, email);
    if (!role || to.state === "deleted") return json(404, notFound);
    if (role !== "owner") return json(403, notAllowed);
    const before = await eventWith(tx, from.id, id!);
    if (!before || before.event.status === "cancelled")
      return json(404, notFound);
    if (to.id === from.id) return json(200, shown(before));
    const there = await eventWith(tx, to.id, id!);
    if (there && there.event.status !== "cancelled") return json(409, idTaken);
    await keepEvent(tx, from.id, { ...before.event, status: "cancelled" });
    const moved = await keepEvent(tx, to.id, before.event);
    await tell(
      tx,
      query.get("sendUpdates") ?? "externalOnly",
      to,
      before.event,
      () => "changed",
    );
    return json(200, shown(moved));
  }

  async function listOthers(
    tx: Database,
    call: Call,
    others: (typeof OTHERS)[number],
  ): Promise<Response> {
    const { query } = call;
    const added = listable(await eventsOn(tx, others.id), query);
    let weekly: KeptEvent[] = [];
    // What happens every week never changes, so it isn't among the changes.
    if (!query.has("syncToken")) {
      const [from, to] = ["timeMin", "timeMax"].map(
        (name) => new Date(query.get(name) ?? NaN),
      ) as [Date, Date];
      if (query.get("singleEvents") !== "true" || isNaN(+from) || isNaN(+to))
        throw new Error(
          "The mock chapter calendar doesn't know a read of someone else's calendar without singleEvents=true, timeMin and timeMax. Teach it what Google's documentation says.",
        );
      weekly = weeklyEvents(others.weekly, from, to)
        .filter((e) => timeOf(e.end) > +from && timeOf(e.start) < +to)
        .map((event) => ({
          calendarId: others.id,
          event: event as ChapterEvent,
          version: 0,
        }));
    }
    return listed(
      call,
      [...weekly, ...added],
      { summary: others.name, accessRole: "reader" },
      await lastNumber(tx),
    );
  }

  /** One page of events, and on the last one the place to read on from. */
  function listed(
    { query, failure }: Call,
    found: KeptEvent[],
    calendar: { summary: string; accessRole: string },
    last: number,
  ): Response {
    if (
      query.has("syncToken") &&
      ["timeMin", "timeMax", "orderBy"].some((name) => query.has(name))
    )
      return refuse(
        "invalid",
        "Sync token cannot be used with time or order parameters.",
      );
    // Only where the reading starts, so the page after it has the events.
    if (failure === "empty-page")
      return json(200, {
        ...emptyPage,
        ...calendar,
        nextPageToken: `${PAGE}0`,
      });
    const page = pageOf(
      found.sort((a, b) => timeOf(a.event.start) - timeOf(b.event.start)),
      query,
      MOST_EVENTS,
      250,
    );
    return json(200, {
      kind: "calendar#events",
      ...calendar,
      timeZone: ZONE,
      ...page,
      ...(!page.nextPageToken && { nextSyncToken: `${SYNC}${last}` }),
      items: page.items.map(shown),
    });
  }

  // What it keeps.

  async function nextNumber(tx: Database): Promise<number> {
    const number = (await lastNumber(tx)) + 1;
    await keepIn(tx, NUMBER, "last", now(), { number }, CALENDAR_DAYS);
    return number;
  }

  const lastNumber = async (tx: Database) =>
    (await find<{ number: number }>(tx, NUMBER, "last"))?.number ?? 0;

  async function find<T>(db: Database, kind: string, id: string) {
    const [row] = await db
      .select({ data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, kind), eq(kept.id, id)));
    return row?.data as T | undefined;
  }

  const calendarWith = (tx: Database, id: string) =>
    find<KeptCalendar>(tx, CALENDAR, id);

  const keepCalendar = (tx: Database, calendar: KeptCalendar) =>
    keepIn(tx, CALENDAR, calendar.id, now(), calendar, CALENDAR_DAYS);

  const eventKey = (calendarId: string, id: string) => `${calendarId} ${id}`;

  const eventWith = (tx: Database, calendarId: string, id: string) =>
    find<KeptEvent>(tx, EVENT, eventKey(calendarId, id));

  async function eventsOn(tx: Database, calendarId: string) {
    const rows = await tx
      .select({ data: kept.data })
      .from(kept)
      .where(
        and(
          eq(kept.kind, EVENT),
          sql`${kept.data}->>'calendarId' = ${calendarId}`,
        ),
      );
    return rows.map(({ data }) => data as KeptEvent);
  }

  async function keepEvent(
    tx: Database,
    calendarId: string,
    event: ChapterEvent,
  ): Promise<KeptEvent> {
    const one = { calendarId, event, version: await nextNumber(tx) };
    await keepIn(
      tx,
      EVENT,
      eventKey(calendarId, event.id),
      now(),
      one,
      EVENT_DAYS,
    );
    return one;
  }

  /** Emails the event's guests, as far as `tells` says to. */
  async function tell(
    tx: Database,
    tells: string,
    calendar: KeptCalendar,
    { attendees = [], summary = "" }: ChapterEvent,
    why: (guest: Guest) => Why,
  ) {
    for (const guest of attendees) {
      const isTold =
        tells === "all" ||
        (tells === "externalOnly" && !usesGoogleCalendar(guest.email));
      if (isTold)
        await sendEmail(tx, guest.email, why(guest), summary, calendar);
    }
  }

  async function sendEmail(
    tx: Database,
    to: string,
    why: Why,
    title: string,
    calendar: KeptCalendar,
  ) {
    const number = await nextNumber(tx);
    const data: KeptEmail = { number, to, why, title, calendar: calendar.name };
    await keepIn(tx, EMAIL, String(number), now(), data);
  }

  /** Changes a calendar as someone does in Google itself. */
  const setState = (id: string, state: State) =>
    store.alone(async (tx) => {
      const calendar = await calendarWith(tx, id);
      if (!calendar) throw new Error("There's no such calendar.");
      await keepCalendar(tx, { ...calendar, state });
    });

  const othersWith = (id: string) => {
    if (!OTHERS.some((one) => one.id === id))
      throw new Error("There's no such calendar.");
    return id;
  };

  async function all<T>(kind: string) {
    const db = await store.tables();
    const rows = await db
      .select({ at: kept.at, data: kept.data })
      .from(kept)
      .where(eq(kept.kind, kind));
    return rows.map(({ at, data }) => ({ at, ...(data as T) }));
  }

  return {
    answer,

    /** The public file of a calendar, which is there only while anyone can read it. */
    async publicFile(request: Request): Promise<Response> {
      const id = decodeURIComponent(
        request.url.slice(PUBLIC_ICAL_URL.length).split("/")[0]!,
      );
      const calendar = await calendarWith(await store.tables(), id);
      const isPublic =
        OTHERS.some((one) => one.id === id && one.isPublic) ||
        (calendar?.state === "here" && isOpen(calendar));
      return isPublic
        ? new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {
            headers: { "content-type": "text/calendar" },
          })
        : new Response(null, { status: 404 });
    },

    /** The calendars HQ made, the newest first, with what's on them. */
    async calendars() {
      const events = await all<KeptEvent>(EVENT);
      return (await all<KeptCalendar>(CALENDAR))
        .sort((a, b) => b.number - a.number)
        .map((calendar) => ({
          id: calendar.id,
          name: calendar.name,
          owner: calendar.owner,
          state: calendar.state,
          isPublic: isOpen(calendar),
          sharedWith: calendar.rules.flatMap(({ role, scope }) =>
            scope.type === "user" && role !== "owner" ? [scope.value!] : [],
          ),
          events: events
            .filter(({ calendarId }) => calendarId === calendar.id)
            .sort((a, b) => timeOf(a.event.start) - timeOf(b.event.start))
            .map(({ event }) => ({
              ...summaryOf(event),
              guests: (event.attendees ?? []).map((guest) => ({
                email: guest.email,
                name: guest.displayName ?? "",
                answer: guest.responseStatus,
              })),
            })),
        }));
    },

    /** Everyone Google emailed, the newest first. */
    emails: async () =>
      (await all<KeptEmail>(EMAIL))
        .sort((a, b) => b.number - a.number)
        .map(({ number, ...rest }) => ({ id: String(number), ...rest })),

    /** A guest answers their invitation, on their own copy. */
    answerAs: ({
      calendarId,
      eventId,
      email,
      answer,
    }: {
      calendarId: string;
      eventId: string;
      email: string;
      answer: Answer;
    }): Promise<void> =>
      store.alone(async (tx) => {
        const found = await eventWith(tx, calendarId, eventId);
        const event = found?.event;
        const isGuest = (guest: Guest) =>
          addressOf(guest) === email.toLowerCase();
        if (event?.status !== "confirmed" || !event.attendees?.some(isGuest))
          throw new Error("They aren't a guest of such an event.");
        await keepEvent(tx, calendarId, {
          ...event,
          attendees: event.attendees.map((guest) =>
            isGuest(guest) ? { ...guest, responseStatus: answer } : guest,
          ),
        });
      }),

    /** Someone deletes the calendar in Google. */
    deleteCalendar: (id: string) => setState(id, "deleted"),

    /** Whether Google says it can't find a calendar that's still there. */
    hideCalendar: (id: string, isHidden: boolean) =>
      setState(id, isHidden ? "hidden" : "here"),

    /** The calendars other people share, with what was added to them here. */
    async others() {
      const events = await all<KeptEvent>(EVENT);
      return OTHERS.map(({ id, name, isPublic }) => ({
        id,
        name,
        isPublic,
        added: events
          .filter(({ calendarId }) => calendarId === id)
          .sort((a, b) => a.version - b.version)
          .map(({ event }) => summaryOf(event)),
      }));
    },

    /** Its owner adds an event. */
    addToOthers: (
      calendarId: string,
      { title, start, end }: { title: string; start: Date; end: Date },
    ): Promise<void> =>
      store.alone(async (tx) => {
        const when = (time: Date) => ({
          dateTime: time.toISOString(),
          timeZone: ZONE,
        });
        await keepEvent(tx, othersWith(calendarId), {
          id: randomBytes(13).toString("hex"),
          status: "confirmed",
          summary: title,
          start: when(start),
          end: when(end),
        });
      }),

    /** Its owner deletes an event added here. */
    deleteFromOthers: (calendarId: string, eventId: string): Promise<void> =>
      store.alone(async (tx) => {
        const found = await eventWith(tx, othersWith(calendarId), eventId);
        if (!found) throw new Error("There's no such event.");
        await keepEvent(tx, calendarId, {
          ...found.event,
          status: "cancelled",
        });
      }),
  };
}

/** The failures that can happen to a call: only what Google could answer to it. */
function whatCanFail({
  request,
  method,
  query,
  calendarId,
  part,
  id,
  isMove,
  body,
}: Omit<Call, "email" | "failure">): FailureOf<typeof SERVICE>[] {
  const isRead = method === "GET";
  const isEventWrite = part === "events" && !isRead;
  const isHqs =
    calendarId !== undefined &&
    calendarId !== "primary" &&
    !OTHERS.some((one) => one.id === calendarId);
  const isList = isRead && part === "events" && id === undefined;
  return [
    "refused",
    "permission-missing",
    "sign-in-refused",
    "too-many",
    "down",
    "slow",
    ...(isRead ? [] : (["use-limit"] as const)),
    ...(isHqs ? (["calendar-hidden", "calendar-deleted"] as const) : []),
    ...(isEventWrite
      ? (["calendar-too-many", "not-the-organizer"] as const)
      : []),
    ...(isEventWrite &&
    query.get("sendUpdates") === "all" &&
    guestsIn(body).length > 0
      ? (["invitations-limit"] as const)
      : []),
    ...(isEventWrite && request.headers.has("if-match")
      ? (["changed-since"] as const)
      : []),
    ...(isEventWrite && id === undefined ? (["id-clash-missed"] as const) : []),
    ...(isEventWrite && ["PUT", "PATCH"].includes(method)
      ? (["answers-reset"] as const)
      : []),
    ...(isMove ? (["moves-work"] as const) : []),
    ...(isList && !query.has("pageToken") ? (["empty-page"] as const) : []),
    ...(isList && query.has("syncToken") ? (["sync-expired"] as const) : []),
  ];
}

function needOf({
  method,
  calendarId,
  part,
  isMove,
}: Pick<
  Call,
  "method" | "calendarId" | "part" | "isMove"
>): keyof typeof NEEDS {
  if (part === "acl") return "sharing";
  if (part !== "events") return "calendar";
  if (isMove) return "move";
  if (method !== "GET") return "write";
  return calendarId === "primary" || OTHERS.some((one) => one.id === calendarId)
    ? "readOthers"
    : "read";
}

const isOpen = ({ rules }: KeptCalendar) =>
  rules.some(({ scope }) => scope.type === "default");

/** What an account may do with a calendar, or null when it can't see it. */
function roleOf(calendar: KeptCalendar, email: string): string | null {
  if (calendar.state === "hidden") return null;
  const own = calendar.rules.find(({ scope }) => scope.value === email);
  return own?.role ?? (isOpen(calendar) ? "reader" : null);
}

const ruleFor = (role: string, scope: Rule["scope"]): Rule => ({
  id: scope.type === "default" ? "default" : `${scope.type}:${scope.value}`,
  role,
  scope,
});

/** Someone whose address starts with "no-google" reads invitations elsewhere. */
const usesGoogleCalendar = (address: string) =>
  !address.toLowerCase().startsWith("no-google");

const addressOf = ({ email }: Guest) => email.toLowerCase();

/** The fields of an event that HQ sends. Google keeps no others it doesn't know. */
function fields(body: Record<string, unknown>): Partial<ChapterEvent> {
  const known = [
    "status",
    "summary",
    "description",
    "location",
    "start",
    "end",
    "transparency",
    "attendees",
    "guestsCanInviteOthers",
    "guestsCanSeeOtherGuests",
  ];
  return Object.fromEntries(
    Object.entries(body).filter(([name]) => known.includes(name)),
  );
}

/** The kept events a list has: those there in its time, or what changed since its token. */
function listable(found: KeptEvent[], query: URLSearchParams): KeptEvent[] {
  const token = query.get("syncToken");
  if (token !== null)
    return found.filter(
      ({ version }) => version > Number(token.slice(SYNC.length)),
    );
  const from = Date.parse(query.get("timeMin") ?? "");
  const to = Date.parse(query.get("timeMax") ?? "");
  return found.filter(
    ({ event }) =>
      event.status !== "cancelled" &&
      !(timeOf(event.end) <= from) &&
      !(timeOf(event.start) >= to),
  );
}

const etagOf = ({ version }: KeptEvent) => `"made-up-${version}"`;

const shown = (one: KeptEvent) => {
  const { event, calendarId } = one;
  if (event.status === "cancelled") return { ...leftBehind, id: event.id };
  return {
    kind: "calendar#event",
    etag: etagOf(one),
    htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${event.id} ${calendarId}`).toString("base64url")}`,
    iCalUID: `${event.id}@google.com`,
    organizer: { email: calendarId },
    ...event,
  };
};

const shownCalendar = ({ id, name, timeZone }: KeptCalendar) => ({
  ...calendarMade,
  kind: "calendar#calendar",
  id,
  summary: name,
  timeZone,
});

const summaryOf = (event: ChapterEvent) => ({
  id: event.id,
  title: event.summary ?? "",
  start: new Date(timeOf(event.start)).toISOString(),
  end: new Date(timeOf(event.end)).toISOString(),
  deleted: event.status === "cancelled",
});
