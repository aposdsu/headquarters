// A small fake of Google Calendar's write side, for the tests of HQ's own
// Google calendars. Not a test file. `fetch` is a drop-in for the global one.
//   - POST https://oauth2.googleapis.com/token (refresh_token grant): answers
//     the access token `access-<refresh token>`, so a call shows whose it was.
//   - POST   /calendar/v3/calendars                       {summary} -> a calendar
//   - DELETE /calendar/v3/calendars/{id}
//   - POST   /calendar/v3/calendars/{id}/acl              {role, scope}
//   - GET    /calendar/v3/calendars/{id}/events           the calendar's events
//   - POST   /calendar/v3/calendars/{id}/events           {id, ...}: 409 when that id is
//                                                         already in the calendar, 400
//                                                         when the id isn't base32hex
//   - GET, PUT, PATCH, DELETE .../events/{eventId}        (PUT replaces, PATCH merges)
//   - POST   .../events/{eventId}/move?destination={id}
// Every call is recorded in `calls`. An event is kept as the body HQ sent.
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
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function createFakeCalendarApi() {
  const calls: FakeCall[] = [];
  const calendars = new Map<string, Calendar>();
  let made = 0;

  const fakeFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = typeof init?.body === "string" ? init.body : "";

    if (url.origin + url.pathname === "https://oauth2.googleapis.com/token") {
      const form = Object.fromEntries(new URLSearchParams(raw));
      calls.push({
        method,
        path: "/token",
        query: {},
        authorization: "",
        body: null,
        raw,
      });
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
    if (!url.hostname.endsWith("googleapis.com") || path === url.pathname)
      return json(404, { error: "not in the fake" });

    if (method === "POST" && path === "/calendars") {
      const id = `cal${++made}@group.calendar.google.com`;
      calendars.set(id, {
        id,
        summary: String(body?.summary ?? ""),
        acl: [],
        events: new Map(),
      });
      return json(200, { id, summary: body?.summary });
    }
    const m = path.match(
      /^\/calendars\/([^/]+)(?:\/(acl|events)(?:\/([^/]+)(\/move)?)?)?$/,
    );
    if (!m) return json(404, { error: "not in the fake" });
    const calendar = calendars.get(decodeURIComponent(m[1]));
    if (!calendar) return json(404, { error: "calendar not found" });
    const [, , part, eventId, move] = m;

    if (!part) {
      if (method === "DELETE") {
        calendars.delete(calendar.id);
        return new Response(null, { status: 204 });
      }
      return json(200, { id: calendar.id, summary: calendar.summary });
    }
    if (part === "acl") {
      calendar.acl.push(body ?? {});
      return json(200, { id: `rule${calendar.acl.length}`, ...body });
    }
    if (!eventId) {
      if (method === "GET")
        return json(200, { items: [...calendar.events.values()] });
      const id = String(body?.id ?? "");
      if (!/^[a-v0-9]{5,1024}$/.test(id))
        return json(400, { error: "invalid event id" });
      if (calendar.events.has(id)) return json(409, { error: "duplicate" });
      calendar.events.set(id, { ...body });
      return json(200, calendar.events.get(id));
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
    if (method === "PUT")
      calendar.events.set(eventId, { ...body, id: eventId });
    if (method === "PATCH")
      calendar.events.set(eventId, { ...existing, ...body });
    return json(200, calendar.events.get(eventId));
  }) as typeof fetch;

  const byName = (name: string) =>
    [...calendars.values()].filter((c) => c.summary === name);
  return {
    fetch: fakeFetch,
    calls,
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
    /** Someone edits the event in Google itself. */
    edit(eventId: string, patch: GoogleBody) {
      for (const c of calendars.values())
        if (c.events.has(eventId))
          c.events.set(eventId, { ...c.events.get(eventId), ...patch });
    },
    /** Someone deletes the event in Google itself. */
    remove(eventId: string) {
      for (const c of calendars.values()) c.events.delete(eventId);
    },
  };
}

export type FakeCalendarApi = ReturnType<typeof createFakeCalendarApi>;
