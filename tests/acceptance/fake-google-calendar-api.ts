// A small fake of Google Calendar's write side, for the tests of HQ's own
// Google calendars. Not a test file. `fetch` is a drop-in for the global one.
//   - POST https://oauth2.googleapis.com/token (refresh_token grant): answers
//     the access token `access-<refresh token>`, so a call shows whose it was.
//   - POST   /calendar/v3/calendars                       {summary} -> a calendar
//   - DELETE /calendar/v3/calendars/{id}; PATCH or PUT with {summary} renames it
//   - POST   /calendar/v3/calendars/{id}/acl              {role, scope}; the default scope's rule
//                                                         has the id "default" and a person's
//                                                         "user:<address>", so adding them again
//                                                         replaces their rule
//   - GET    /calendar/v3/calendars/{id}/acl              {items: the rules}
//   - DELETE /calendar/v3/calendars/{id}/acl/{ruleId}     404 when there's no such rule
//   - GET    /calendar/v3/calendars/{id}/events           the calendar's events, with
//                                                         `accessRole` "owner"
//   - POST   /calendar/v3/calendars/{id}/events           {id, ...}: 409 when that id is
//                                                         already in the calendar, 400
//                                                         when the id isn't base32hex
//   - GET, PUT, PATCH, DELETE .../events/{eventId}        (PUT replaces, PATCH merges)
//   - POST   .../events/{eventId}/move?destination={id}
//   - GET    /calendar/v3/users/me/calendarList           the caller's own calendars (see
//                                                         `memberCalendars`), the first primary
// A member's calendars are owned by their refresh token (`memberCalendars`): a
// call on one with anyone else's access token is a 403, and once `revoke` has
// been called for their refresh token, refreshing answers 400 invalid_grant and
// calls with their access token are 401.
// Calendars someone else owns, which HQ only reads (`shared`), answer
// GET .../events as Google does: `summary`, `timeZone`, pages (`pageSize`),
// `nextSyncToken` on the last page, and with `syncToken` only what changed
// since, deletions as {status: "cancelled"}. An expired token is a 410, and a
// sync token sent with timeMin, timeMax or orderBy is a 400. A repeating event
// shows each date only with singleEvents=true. Writing to one is a 403, and
// `fail` makes reads answer 404 or 403 or time out. A calendar nobody shared
// is a 404.
// `down` makes every Calendar call, the chapter's own calendars included,
// answer with an error status or time out, as when Google is down.
// The chapter's account may do only what it was given: by default exactly what
// the app asks that account for, or what a test says with `grant`. A call
// without the permission is Google's 403. Members' accounts aren't checked.
// Every call is recorded in `calls`. An event is kept as the body HQ sent, so a
// write replaces the attendees and their answers with what it carried;
// `guestAnswers` changes one attendee's answer as a guest answering in Google.
// Every answer with one event carries its `etag`, which changes with anything
// about it, and a PUT or PATCH whose If-Match names another one is a 412 that
// changes nothing. `beforeNextPut` runs something once, just before Google
// takes HQ's next PUT, such as a guest answering in that moment.
// `tidiesText` makes the chapter's own calendars keep an event's text the way
// Google may, on POST, PUT and PATCH: the description as `tidyHtml` rewrites
// it, the summary and location trimmed. It is off unless a test turns it on,
// gives the same result every time, and tidying tidied text changes nothing.
// What a test puts in with `edit` or `put` is kept as given.
import { createHash } from "node:crypto";
import { GOOGLE_ACCOUNTS } from "../../server/google/accounts.ts";
import {
  allows,
  INSUFFICIENT,
  NEEDS,
  notAppMade,
} from "./fake-google-scopes.ts";

export type GoogleBody = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type FakeCall = {
  method: string;
  path: string; // after /calendar/v3
  query: Record<string, string>;
  authorization: string;
  body: GoogleBody | null;
  /** The text of the body as sent, to check what never goes to Google. */
  raw: string;
};

type Calendar = {
  id: string;
  summary: string;
  acl: GoogleBody[];
  events: Map<string, GoogleBody>;
  /** The access token of the member who owns it; chapter calendars have none. */
  owner?: string;
};

export type SharedEvent = {
  id: string;
  summary?: string;
  /** An ISO date-time, or yyyy-mm-dd for all-day (the end date excluded). */
  start: string;
  end: string;
  location?: string;
  description?: string;
  /** The dates of a repeating event, as [start, end]. */
  recurring?: [string, string][];
};

type Shared = {
  name: string;
  version: number;
  /** Sync tokens older than this answer 410. */
  oldest: number;
  pageSize: number;
  failure: 404 | 403 | "timeout" | null;
  events: Map<string, SharedEvent & { version: number; deleted?: boolean }>;
};

/**
 * HTML rewritten without changing what a reader sees: no whitespace between
 * tags, `rel`, `target` and `data-preview` attributes dropped, the rest in
 * alphabetical order, `&amp;` as `&#38;` and `&nbsp;` as the character.
 */
export function tidyHtml(html: string): string {
  return html
    .replace(/>[ \t\r\n]+</g, "><")
    .replace(
      /<([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"]*")+)\s*>/gi,
      (_, tag, raw) => {
        const kept = [...String(raw).matchAll(/([a-z-]+)="[^"]*"/gi)]
          .filter((a) => !["rel", "target", "data-preview"].includes(a[1]!))
          .sort((a, b) => a[1]!.localeCompare(b[1]!))
          .map((a) => ` ${a[0]}`);
        return `<${tag}${kept.join("")}>`;
      },
    )
    .replace(/&amp;/g, "&#38;")
    .replace(/&nbsp;/g, "\u00a0");
}

function tidied(body: GoogleBody | null): GoogleBody {
  const out = { ...body };
  if (typeof out.description === "string")
    out.description = tidyHtml(out.description);
  for (const field of ["summary", "location"])
    if (typeof out[field] === "string") out[field] = out[field].trim();
  return out;
}

const when = (v: string) => (v.length === 10 ? { date: v } : { dateTime: v });
const instant = (w: { date?: string; dateTime?: string }) =>
  Date.parse(w.dateTime ?? w.date ?? "");

function sharedItems(event: SharedEvent, single: boolean) {
  const one = (id: string, start: string, end: string) => ({
    id,
    status: "confirmed",
    summary: event.summary,
    location: event.location,
    description: event.description,
    htmlLink: `https://www.google.com/calendar/event?eid=${id}`,
    iCalUID: `${event.id}@google.com`,
    start: when(start),
    end: when(end),
  });
  return event.recurring && single
    ? event.recurring.map(([start, end], i) => ({
        ...one(`${event.id}_${i}`, start, end),
        recurringEventId: event.id,
      }))
    : [one(event.id, event.start, event.end)];
}

function listShared(calendar: Shared, query: URLSearchParams) {
  const token = query.get("syncToken");
  const min = query.get("timeMin");
  const max = query.get("timeMax");
  if (token && (min || max || query.get("orderBy")))
    return json(400, { error: { code: 400, message: "Bad Request" } });
  const single = query.get("singleEvents") === "true";
  const since = token ? Number(token.split(":")[1]) : 0;
  if (token && since < calendar.oldest)
    return json(410, {
      error: { code: 410, errors: [{ reason: "fullSyncRequired" }] },
    });
  const all = [...calendar.events.values()]
    .filter((e) => (token ? e.version > since : !e.deleted))
    .flatMap((e) =>
      e.deleted
        ? [{ id: e.id, status: "cancelled" }]
        : sharedItems(e, single).filter(
            (i) =>
              (!min || instant(i.end) > Date.parse(min)) &&
              (!max || instant(i.start) < Date.parse(max)),
          ),
    );
  const from = Number(query.get("pageToken") ?? 0);
  const size = Math.min(
    calendar.pageSize,
    Number(query.get("maxResults") ?? 250),
  );
  const more = from + size < all.length;
  return json(200, {
    summary: calendar.name,
    timeZone: "America/Los_Angeles",
    accessRole: "reader",
    items: all.slice(from, from + size),
    ...(more
      ? { nextPageToken: String(from + size) }
      : { nextSyncToken: `sync:${calendar.version}` }),
  });
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const etagOf = (event: GoogleBody) =>
  `"${createHash("sha1").update(JSON.stringify(event)).digest("hex")}"`;

const oneEvent = (event: GoogleBody) =>
  json(200, { ...event, etag: etagOf(event) });

export function createFakeCalendarApi() {
  const calls: FakeCall[] = [];
  const calendars = new Map<string, Calendar>();
  let made = 0;
  let rules = 0;
  const revoked = new Set<string>();
  let granted: string[] = [...GOOGLE_ACCOUNTS.calendar.scopes];
  const issued = new Set<string>(); // access tokens given out
  const members = new Set<string>(); // members' access tokens
  /** Whether this is the chapter's account calling without any of `needs`. */
  const lacks = (bearer: string, needs: string[]) =>
    issued.has(bearer) && !members.has(bearer) && !allows(granted, needs);
  let outage: number | "timeout" | null = null;
  let tidies = false;
  let beforePut: (() => void) | null = null;
  const others = new Map<string, Shared>();
  const otherCalendar = (id: string) => {
    const found = others.get(id);
    if (!found) throw new Error(`Nobody shared ${id}.`);
    return found;
  };

  const fakeFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = typeof init?.body === "string" ? init.body : "";

    if (url.origin + url.pathname === "https://oauth2.googleapis.com/token") {
      const form = Object.fromEntries(new URLSearchParams(raw));
      if (revoked.has(form.refresh_token))
        return json(400, { error: "invalid_grant" });
      calls.push({
        method,
        path: "/token",
        query: {},
        authorization: "",
        body: null,
        raw,
      });
      issued.add(`access-${form.refresh_token}`);
      return json(200, {
        access_token: `access-${form.refresh_token}`,
        expires_in: 3599,
        token_type: "Bearer",
      });
    }

    const path = url.pathname.replace(/^\/calendar\/v3/, "");
    let body: GoogleBody | null = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      /* not JSON */
    }
    calls.push({
      method,
      path,
      query: Object.fromEntries(url.searchParams),
      authorization: new Headers(init?.headers).get("authorization") ?? "",
      body,
      raw,
    });
    if (url.hostname !== "www.googleapis.com" || path === url.pathname)
      return json(404, { error: "not in the fake" });
    if (outage === "timeout")
      throw new DOMException("The operation timed out.", "TimeoutError");
    if (outage) return json(outage, { error: { code: outage } });
    const bearer = (
      new Headers(init?.headers).get("authorization") ?? ""
    ).replace(/^Bearer /, "");
    if (revoked.has(bearer.replace(/^access-/, "")))
      return json(401, { error: "invalid credentials" });

    if (method === "GET" && path === "/users/me/calendarList") {
      const own = [...calendars.values()].filter((c) => c.owner === bearer);
      return json(200, {
        items: own.map((c, i) => ({
          id: c.id,
          summary: c.summary,
          ...(i === 0 ? { primary: true } : {}),
        })),
      });
    }

    if (method === "POST" && path === "/calendars") {
      if (lacks(bearer, NEEDS.calendarsWrite)) return json(403, INSUFFICIENT);
      const id = `cal${++made}@group.calendar.google.com`;
      calendars.set(id, {
        id,
        summary: String(body?.summary ?? ""),
        acl: [],
        events: new Map(),
      });
      return json(200, { id, summary: body?.summary });
    }
    const other = path.match(/^\/calendars\/([^/]+)(\/.*)?$/);
    const theirs = other && others.get(decodeURIComponent(other[1]!));
    if (theirs) {
      if (method === "GET" && lacks(bearer, notAppMade(NEEDS.eventsRead)))
        return json(403, INSUFFICIENT);
      if (method !== "GET") return json(403, { error: "read only" });
      if (theirs.failure === "timeout")
        throw new DOMException("The operation timed out.", "TimeoutError");
      if (theirs.failure)
        return json(theirs.failure, { error: { code: theirs.failure } });
      if (other[2] !== "/events") return json(403, { error: "events only" });
      return listShared(theirs, url.searchParams);
    }
    const m = path.match(
      /^\/calendars\/([^/]+)(?:\/(acl|events)(?:\/([^/]+)(\/move)?)?)?$/,
    );
    if (!m) return json(404, { error: "not in the fake" });
    const reading = method === "GET";
    const needs = !m[2]
      ? reading
        ? NEEDS.calendarsRead
        : NEEDS.calendarsWrite
      : m[2] === "acl"
        ? reading
          ? NEEDS.aclRead
          : NEEDS.aclWrite
        : m[4]
          ? NEEDS.eventsMove
          : reading
            ? NEEDS.eventsRead
            : NEEDS.eventsWrite;
    if (lacks(bearer, needs)) return json(403, INSUFFICIENT);
    const calendar = calendars.get(decodeURIComponent(m[1]));
    if (!calendar) return json(404, { error: "calendar not found" });
    const [, , part, eventId, move] = m;
    if (calendar.owner && calendar.owner !== bearer)
      return json(403, { error: "not yours" });
    const kept = (sent: GoogleBody | null): GoogleBody =>
      tidies && !calendar.owner ? tidied(sent) : { ...sent };

    if (!part) {
      if (method === "DELETE") {
        calendars.delete(calendar.id);
        return new Response(null, { status: 204 });
      }
      if ((method === "PATCH" || method === "PUT") && body?.summary)
        calendar.summary = String(body.summary);
      return json(200, { id: calendar.id, summary: calendar.summary });
    }
    if (part === "acl") {
      if (method === "GET") return json(200, { items: calendar.acl });
      if (method === "DELETE") {
        const ruleId = decodeURIComponent(eventId ?? "");
        const at = calendar.acl.findIndex((r) => r.id === ruleId);
        if (at < 0) return json(404, { error: "rule not found" });
        calendar.acl.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      const scope = body?.scope as GoogleBody | undefined;
      const rule = {
        ...body,
        id:
          scope?.type === "default"
            ? "default"
            : scope?.type === "user"
              ? `user:${scope.value}`
              : `rule${++rules}`,
      };
      const at = calendar.acl.findIndex((r) => r.id === rule.id);
      if (at < 0) calendar.acl.push(rule);
      else calendar.acl[at] = rule;
      return json(200, rule);
    }
    if (!eventId) {
      if (method === "GET")
        return json(200, {
          accessRole: "owner",
          items: [...calendar.events.values()],
        });
      const id = String(body?.id ?? "");
      if (!/^[a-v0-9]{5,1024}$/.test(id))
        return json(400, { error: "invalid event id" });
      if (calendar.events.has(id)) return json(409, { error: "duplicate" });
      calendar.events.set(id, kept(body));
      return oneEvent(calendar.events.get(id)!);
    }
    if (method === "PUT") {
      const run = beforePut;
      beforePut = null;
      run?.();
    }
    const existing = calendar.events.get(eventId);
    if (!existing) return json(404, { error: "event not found" });
    if (move) {
      const to = calendars.get(url.searchParams.get("destination") ?? "");
      if (!to) return json(404, { error: "destination not found" });
      calendar.events.delete(eventId);
      to.events.set(eventId, existing);
      return json(200, existing);
    }
    if (method === "DELETE") {
      calendar.events.delete(eventId);
      return new Response(null, { status: 204 });
    }
    const match = new Headers(init?.headers).get("if-match");
    if (method !== "GET" && match && match !== etagOf(existing))
      return json(412, {
        error: { code: 412, errors: [{ reason: "conditionNotMet" }] },
      });
    if (method === "PUT")
      calendar.events.set(eventId, { ...kept(body), id: eventId });
    if (method === "PATCH")
      calendar.events.set(eventId, { ...existing, ...kept(body) });
    return oneEvent(calendar.events.get(eventId)!);
  }) as typeof fetch;

  const byName = (name: string) =>
    [...calendars.values()].filter((c) => c.summary === name);
  return {
    fetch: fakeFetch,
    calls,
    /** What the chapter's account was given, in place of what the app asks. */
    grant(scopes: string[]) {
      granted = [...scopes];
    },
    /** The chapter's calendars rewrite event text as Google may (or stop). */
    tidiesText(on = true) {
      tidies = on;
    },
    /** Google's Calendar API stops working (or works again with null). */
    down(failure: number | "timeout" | null) {
      outage = failure;
    },
    /** A calendar someone else shares with HQ (or made public). */
    shared(
      id: string,
      name: string,
      events: SharedEvent[] = [],
      pageSize = 250,
    ) {
      others.set(id, {
        name,
        version: 1,
        oldest: 0,
        pageSize,
        failure: null,
        events: new Map(events.map((e) => [e.id, { ...e, version: 1 }])),
      });
    },
    /** Its owner adds or changes an event. */
    theirEvent(calendarId: string, event: SharedEvent) {
      const c = otherCalendar(calendarId);
      c.events.set(event.id, { ...event, version: ++c.version });
    },
    /** Its owner deletes an event. */
    theirDelete(calendarId: string, eventId: string) {
      const c = otherCalendar(calendarId);
      const event = c.events.get(eventId)!;
      c.events.set(eventId, {
        ...event,
        deleted: true,
        version: ++c.version,
      });
    },
    /** Google forgets every sync token it gave for the calendar. */
    expireSyncTokens(calendarId: string) {
      const c = otherCalendar(calendarId);
      c.oldest = ++c.version;
    },
    /** Reads fail (or work again with null). */
    fail(calendarId: string, failure: Shared["failure"]) {
      otherCalendar(calendarId).failure = failure;
    },
    /** The reads of one shared calendar's events, in order. */
    readsOf: (calendarId: string) =>
      calls.filter(
        (c) =>
          c.method === "GET" &&
          decodeURIComponent(c.path) === `/calendars/${calendarId}/events`,
      ),
    /** Calls that changed something at Google, in order, token calls left out. */
    changes: () =>
      calls.filter((c) => c.path !== "/token" && c.method !== "GET"),
    calendars: () => [...calendars.values()],
    /** The calendar with this name, or undefined. */
    calendar: (name: string) => byName(name)[0],
    /** The events in a calendar, by Google event id. */
    eventsIn: (name: string) =>
      Object.fromEntries(byName(name)[0]?.events ?? []) as Record<
        string,
        GoogleBody
      >,
    /** Which calendar (by name) holds an event, and the event as Google has it. */
    find(eventId: string) {
      for (const c of calendars.values()) {
        const event = c.events.get(eventId);
        if (event) return { calendar: c.summary, event };
      }
      return null;
    },
    /**
     * Gives a member (by refresh token) calendars of their own, the first
     * being their main one. Their access token is `access-<refresh token>`.
     */
    memberCalendars(
      refreshToken: string,
      list: { id: string; name: string }[],
    ) {
      members.add(`access-${refreshToken}`);
      for (const c of list)
        calendars.set(c.id, {
          id: c.id,
          summary: c.name,
          acl: [],
          events: new Map(),
          owner: `access-${refreshToken}`,
        });
    },
    /** Puts an event in a calendar as someone saving or adding it themselves. */
    put(calendarId: string, event: GoogleBody) {
      calendars.get(calendarId)?.events.set(String(event.id), event);
    },
    /** The member's access ends: Google revokes this refresh token. */
    revoke(refreshToken: string) {
      revoked.add(refreshToken);
    },
    /** Someone edits the event in Google itself. */
    edit(eventId: string, patch: GoogleBody) {
      for (const c of calendars.values())
        if (c.events.has(eventId))
          c.events.set(eventId, { ...c.events.get(eventId), ...patch });
    },
    /**
     * A guest answers the invitation in Google: their entry on the event's
     * attendee list takes this `responseStatus` (accepted, declined, tentative
     * or needsAction), whatever case their address is kept in. Nobody else's
     * entry changes, and HQ is not told.
     */
    guestAnswers(eventId: string, email: string, responseStatus: string) {
      for (const c of calendars.values()) {
        const event = c.events.get(eventId);
        if (!event) continue;
        c.events.set(eventId, {
          ...event,
          attendees: ((event.attendees ?? []) as GoogleBody[]).map((a) =>
            String(a.email).toLowerCase() === email.toLowerCase()
              ? { ...a, responseStatus }
              : a,
          ),
        });
      }
    },
    /** Runs this once, just before Google takes HQ's next PUT of an event. */
    beforeNextPut(run: () => void) {
      beforePut = run;
    },
    /** Someone deletes the event in Google itself. */
    remove(eventId: string) {
      for (const c of calendars.values()) c.events.delete(eventId);
    },
  };
}

export type FakeCalendarApi = ReturnType<typeof createFakeCalendarApi>;

/**
 * Lets the chapter's account move events, for tests of what a move leads to.
 * Google moves an event only with "calendar.events.owned" or wider, which the
 * app does not ask for yet: once it does, this and its calls can go.
 */
export function allowMoving(api: FakeCalendarApi) {
  api.grant([
    ...GOOGLE_ACCOUNTS.calendar.scopes,
    "https://www.googleapis.com/auth/calendar.events.owned",
  ]);
}
