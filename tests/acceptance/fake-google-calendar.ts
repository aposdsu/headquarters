// Fake Google Calendar for the Vitest tests. Not a test file. `fetch` is a
// drop-in for the global one, routed by URL prefix:
//   - POST https://oauth2.googleapis.com/token (refresh_token grant): an access
//     token, or 400 invalid_grant once expire() was called or the token was
//     ended by a revoke.
//   - GET .../calendar/v3/users/me/calendarList: the calendars set with set().
//   - GET .../calendar/v3/calendars/{id}/events: that calendar's events.
//   - POST https://oauth2.googleapis.com/revoke: records the token and, as
//     Google does, ends every token its account was given (see give()), with
//     the access tokens made from them. Tokens given afterwards work.
// `mode` makes the two calendar reads hang until aborted, answer 500, or answer
// something that isn't Google's format. Every call is recorded in `calls`.
export type FakeEvent = {
  title: string;
  start: string; // ISO date-time, or a date (yyyy-mm-dd) for an all-day event
  end: string;
  /** Google's id for the event; the fake makes one up when it's left out. */
  id?: string;
  iCalUID?: string;
  description?: string;
  /** Google's "Show as: Free" (transparency transparent). */
  free?: boolean;
  /** The member declined it (their own attendee entry answers declined). */
  declined?: boolean;
};
export type FakeCalendar = { id: string; name: string; events: FakeEvent[] };
export type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  form?: Record<string, string>;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function createFakeGoogleCalendar() {
  const calls: Call[] = [];
  const revokedTokens: string[] = [];
  const accountOf = new Map<string, string>(); // refresh token -> Google account
  const refreshOf = new Map<string, string>(); // access token -> refresh token
  const ended = new Set<string>();
  let calendars: FakeCalendar[] = [];
  let mode: "ok" | "hang" | "500" | "garbage" = "ok";
  let expired = false;
  let issued = 0;

  const dateField = (v: string) =>
    v.length === 10 ? { date: v } : { dateTime: v };

  const fakeFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call: Call = { url, method, headers };
    const body = typeof init?.body === "string" ? init.body : "";
    if (method === "POST")
      call.form = Object.fromEntries(new URLSearchParams(body));
    calls.push(call);
    if (init?.signal?.aborted) throw init.signal.reason;

    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      if (expired || ended.has(call.form?.refresh_token ?? ""))
        return json(400, {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        });
      const access = `fake-access-${++issued}`;
      refreshOf.set(access, call.form?.refresh_token ?? "");
      return json(200, {
        access_token: access,
        expires_in: 3599,
        token_type: "Bearer",
      });
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) {
      const token = call.form?.token ?? "";
      revokedTokens.push(token);
      const refresh = refreshOf.get(token) ?? token;
      ended.add(refresh);
      const account = accountOf.get(refresh);
      if (account !== undefined)
        for (const [given, owner] of accountOf)
          if (owner === account) ended.add(given);
      return json(200, {});
    }

    if (url.startsWith("https://www.googleapis.com/calendar/v3/")) {
      const bearer = (headers.authorization ?? "").replace(/^Bearer /, "");
      if (ended.has(refreshOf.get(bearer) ?? ""))
        return json(401, { error: "invalid credentials" });
      if (mode === "500") return json(500, { error: "backend" });
      if (mode === "garbage")
        return new Response("<html>not json</html>", { status: 200 });
      if (mode === "hang")
        return new Promise<Response>((_, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      const path = new URL(url).pathname;
      if (path === "/calendar/v3/users/me/calendarList")
        return json(200, {
          items: calendars.map((c, i) => ({
            id: c.id,
            summary: c.name,
            ...(i === 0 ? { primary: true } : {}),
          })),
        });
      const m = path.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events$/);
      if (m) {
        const calendar = calendars.find(
          (c) => c.id === decodeURIComponent(m[1]),
        );
        if (!calendar) return json(404, { error: "not found" });
        return json(200, {
          items: calendar.events.map((e, i) => ({
            id: e.id ?? `${calendar.id}-${i}`,
            ...(e.iCalUID ? { iCalUID: e.iCalUID } : {}),
            ...(e.description ? { description: e.description } : {}),
            summary: e.title,
            start: dateField(e.start),
            end: dateField(e.end),
            ...(e.free ? { transparency: "transparent" } : {}),
            ...(e.declined
              ? {
                  attendees: [
                    { self: true, responseStatus: "declined" },
                  ],
                }
              : {}),
          })),
        });
      }
    }
    return json(404, { error: "nothing in the fake for this address" });
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    calls,
    revokedTokens,
    /** Google gave this refresh token for this Google account. */
    give(refreshToken: string, account: string) {
      accountOf.set(refreshToken, account);
    },
    /** The calendars Google answers with; the first is the primary one (its id is the address). */
    set(next: FakeCalendar[]) {
      calendars = next;
    },
    mode(next: typeof mode) {
      mode = next;
    },
    /** Google now answers invalid_grant when the token is refreshed. */
    expire() {
      expired = true;
    },
    eventReads: () => calls.filter((c) => /\/events\b/.test(c.url)).length,
  };
}
