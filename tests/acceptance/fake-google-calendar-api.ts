// A small fake of Google Calendar's write side, for the tests of HQ's own
// Google calendars. Not a test file. `fetch` is a drop-in for the global one.
//   - POST https://oauth2.googleapis.com/token (refresh_token grant): answers
//     the access token `access-<refresh token>`, so a call shows whose it was.
//   - POST   /calendar/v3/calendars                       {summary} -> a calendar
//   - DELETE /calendar/v3/calendars/{id}; PATCH or PUT with {summary} renames it
//   - POST   /calendar/v3/calendars/{id}/acl              {role, scope}; the default scope's rule
//                                                         has the id "default"
//   - DELETE /calendar/v3/calendars/{id}/acl/{ruleId}
//   - GET    /calendar/v3/calendars/{id}/events           the calendar's events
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
// Every call is recorded in `calls`. An event is kept as the body HQ sent, so a
// write replaces the attendees and their answers with what it carried;
// `guestAnswers` changes one attendee's answer as a guest answering in Google.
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

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function createFakeCalendarApi() {
  const calls: FakeCall[] = [];
  const calendars = new Map<string, Calendar>();
  let made = 0;
  let rules = 0;
  const revoked = new Set<string>();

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
    if (calendar.owner && calendar.owner !== bearer)
      return json(403, { error: "not yours" });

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
      if (method === "DELETE") {
        const at = calendar.acl.findIndex((r) => r.id === eventId);
        if (at < 0) return json(404, { error: "rule not found" });
        calendar.acl.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      const rule = {
        ...body,
        id: body?.scope?.type === "default" ? "default" : `rule${++rules}`,
      };
      calendar.acl.push(rule);
      return json(200, rule);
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
    /**
     * Gives a member (by refresh token) calendars of their own, the first
     * being their main one. Their access token is `access-<refresh token>`.
     */
    memberCalendars(
      refreshToken: string,
      list: { id: string; name: string }[],
    ) {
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
    /** Someone deletes the event in Google itself. */
    remove(eventId: string) {
      for (const c of calendars.values()) c.events.delete(eventId);
    },
  };
}

export type FakeCalendarApi = ReturnType<typeof createFakeCalendarApi>;
