// A fake Google for the end-to-end tests. Not a test file. Run with
//   PORT=3103 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-google-server.ts
// Playwright starts it (playwright.config.ts) and waits on GET /__fake/health.
// The app talks to it instead of Google when GOOGLE_TEST_URL points here.
//
// Google's side, with Google's paths:
//   GET  /o/oauth2/v2/auth             the consent screen (a "Google account" field, "Allow", "Cancel")
//   POST /token                        authorization_code and refresh_token grants
//   POST /revoke                       revokes a refresh token
//   GET  /v1/userinfo, /oauth2/v3/userinfo   the signed-in account's email and name
//   GET  /calendar/v3/users/me/calendarList
//   GET  /calendar/v3/calendars/{id}/events
//   POST /calendar/v3/calendars/{id}/events   adds the event the caller sent (id, summary,
//        description, start, end, iCalUID) to that calendar; 409 for an id already there
//   PUT, PATCH, DELETE .../events/{eventId}   change or remove it; 404 when it isn't there
// Sign in with Google uses the same consent screen with the openid, email and
// profile scopes (shown by their own names), and the token answer carries an id
// token with the account's email and name. The consent screen's "Google
// account" is the address that signs in.
// Everything is kept per Google account address (use addresses on example.com),
// so tests running in parallel never share state. The tests' control API:
//   POST /__fake/set       {address, calendars: [{id, name, events: [{title, start, end}]}]}
//                          start/end: an ISO date-time, or yyyy-mm-dd for all-day
//   POST /__fake/mode      {address, mode: "ok" | "hang" | "500"} for calendar reads
//   GET  /__fake/auth-requests?address=   query strings of the consent requests that address answered
//   GET  /__fake/revoked?address=         refresh tokens that address had revoked
//   GET  /__fake/reads?address=           how many event reads the address has had
//   GET  /__fake/events?address=&calendar=   the events in that calendar (default: the primary),
//                                         as {id, title, description, iCalUID, start, end}
// An event in /__fake/set may also carry id, description and iCalUID; Google
// reads give them back.
// Unset, an address has one primary calendar named "Personal" and no events.
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomUUID } from "node:crypto";

type Event = {
  title: string;
  start: string;
  end: string;
  id?: string;
  description?: string;
  iCalUID?: string;
};
type Calendar = { id: string; name: string; events: Event[] };
type Account = {
  calendars: Calendar[] | null;
  mode: "ok" | "hang" | "500";
  authRequests: string[];
  revoked: string[];
  reads: number;
  tokenCalls: number;
};

// Two OAuth clients, as HQ has two Google projects: members' calendar
// connections use one, and HQ's own accounts (sending email, the calendar
// account) connect through the internal one.
const CLIENTS: Record<string, string> = {
  "e2e-members-client": "e2e-members-secret",
  "e2e-internal-client": "e2e-internal-secret",
};
const accounts = new Map<string, Account>();
const codes = new Map<string, string>(); // code -> address
const codeScopes = new Map<string, string>(); // code -> scopes asked for
const accessTokens = new Map<string, string>(); // access token -> address
const refreshTokens = new Map<string, string>(); // refresh token -> address
const revokedTokens = new Set<string>();

const account = (address: string): Account => {
  let a = accounts.get(address);
  if (!a) {
    a = {
      calendars: null,
      mode: "ok",
      authRequests: [],
      revoked: [],
      reads: 0,
      tokenCalls: 0,
    };
    accounts.set(address, a);
  }
  return a;
};

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const html = (res: ServerResponse, body: string) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in - Google Accounts</title></head><body><main>${body}</main></body></html>`,
  );
};
const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

async function readBody(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
}

function bearerAddress(req: IncomingMessage): string | null {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  return token ? (accessTokens.get(token) ?? null) : null;
}

const SCOPE_NAMES: Record<string, string> = {
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly":
    "See the list of calendars you have access to",
  "https://www.googleapis.com/auth/calendar.events.readonly":
    "See events on all your calendars",
  "https://www.googleapis.com/auth/calendar.events.owned":
    "See, create, change, and delete events on Google calendars you own",
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = req.method ?? "GET";
  try {
    if (path === "/__fake/health") return send(res, 200, { ok: true });

    // ---- the tests' control API
    if (path === "/__fake/set" && method === "POST") {
      const { address, calendars } = JSON.parse(await readBody(req));
      account(address).calendars = calendars;
      return send(res, 200, {});
    }
    if (path === "/__fake/mode" && method === "POST") {
      const { address, mode } = JSON.parse(await readBody(req));
      account(address).mode = mode;
      return send(res, 200, {});
    }
    const asked = url.searchParams.get("address") ?? "";
    if (path === "/__fake/auth-requests")
      return send(res, 200, account(asked).authRequests);
    if (path === "/__fake/revoked")
      return send(res, 200, account(asked).revoked);
    if (path === "/__fake/events") {
      const a = account(asked);
      const wanted = url.searchParams.get("calendar") ?? asked;
      return send(
        res,
        200,
        (a.calendars ?? []).find((c) => c.id === wanted)?.events ?? [],
      );
    }
    if (path === "/__fake/reads")
      return send(res, 200, { reads: account(asked).reads });

    // ---- the consent screen
    if (path === "/o/oauth2/v2/auth" && method === "GET") {
      const scopes = (url.searchParams.get("scope") ?? "")
        .split(" ")
        .filter(Boolean);
      return html(
        res,
        `<h1>Sign in with Google</h1>
        <p>HQ wants to:</p>
        <ul>${scopes.map((s) => `<li>${escape(SCOPE_NAMES[s] ?? s)}</li>`).join("")}</ul>
        <form method="post" action="/o/oauth2/v2/auth/decision">
          <input type="hidden" name="query" value="${escape(url.search.slice(1))}">
          <label>Google account <input type="text" name="address" autocomplete="off"></label>
          <button type="submit" name="decision" value="allow">Allow</button>
          <button type="submit" name="decision" value="cancel">Cancel</button>
        </form>`,
      );
    }
    if (path === "/o/oauth2/v2/auth/decision" && method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const query = new URLSearchParams(form.get("query") ?? "");
      const address = (form.get("address") ?? "").trim();
      account(address).authRequests.push(query.toString());
      const back = new URL(query.get("redirect_uri") ?? "http://localhost/");
      if (form.get("decision") === "allow") {
        const code = `code-${randomUUID()}`;
        codes.set(code, address);
        codeScopes.set(code, query.get("scope") ?? "");
        back.searchParams.set("code", code);
      } else {
        back.searchParams.set("error", "access_denied");
      }
      back.searchParams.set("state", query.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }

    // ---- tokens
    if (path === "/token" && method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const clientId = form.get("client_id");
      if (
        clientId !== null &&
        (!(clientId in CLIENTS) ||
          (form.has("client_secret") &&
            form.get("client_secret") !== CLIENTS[clientId]))
      )
        return send(res, 401, { error: "invalid_client" });
      const grant = form.get("grant_type");
      let address: string | undefined;
      let refresh = form.get("refresh_token") ?? "";
      let grantedScope = SCOPE_NAMES_KEYS.join(" ");
      if (grant === "authorization_code") {
        address = codes.get(form.get("code") ?? "");
        grantedScope = codeScopes.get(form.get("code") ?? "") ?? grantedScope;
        codes.delete(form.get("code") ?? "");
        if (!address) return send(res, 400, { error: "invalid_grant" });
        refresh = `refresh-${address}`;
        refreshTokens.set(refresh, address);
      } else if (grant === "refresh_token") {
        // A token the tests stored directly (refresh-<address>) was never issued here, but is good until revoked.
        address =
          refreshTokens.get(refresh) ?? /^refresh-(.+)$/.exec(refresh)?.[1];
        if (address) refreshTokens.set(refresh, address);
        if (!address || revokedTokens.has(refresh))
          return send(res, 400, {
            error: "invalid_grant",
            error_description: "Token has been expired or revoked.",
          });
      } else return send(res, 400, { error: "unsupported_grant_type" });
      const a = account(address);
      const access = `access-${address}-${++a.tokenCalls}`;
      accessTokens.set(access, address);
      return send(res, 200, {
        access_token: access,
        expires_in: 3599,
        token_type: "Bearer",
        scope: grantedScope,
        ...(grant === "authorization_code"
          ? { refresh_token: refresh, id_token: idToken(address) }
          : {}),
      });
    }
    if (path === "/revoke" && method === "POST") {
      const token = new URLSearchParams(await readBody(req)).get("token") ?? "";
      const address = refreshTokens.get(token);
      if (!address) return send(res, 400, { error: "invalid_token" });
      revokedTokens.add(token);
      account(address).revoked.push(token);
      return send(res, 200, {});
    }

    // ---- who signed in: the account's email, as Google's userinfo gives it
    if (path === "/v1/userinfo" || path === "/oauth2/v3/userinfo") {
      const address = bearerAddress(req);
      if (!address) return send(res, 401, { error: "unauthorized" });
      return send(res, 200, {
        sub: `sub-${address}`,
        email: address,
        email_verified: true,
        name: nameOf(address),
      });
    }

    // ---- calendar reads
    if (path.startsWith("/calendar/v3/")) {
      const address = bearerAddress(req);
      if (!address) return send(res, 401, { error: "unauthorized" });
      const a = account(address);
      const calendars = a.calendars ?? [
        { id: address, name: "Personal", events: [] },
      ];
      const isEvents = /\/events$/.test(path);
      if (isEvents) a.reads++;
      if (a.mode === "500")
        return send(res, 500, {
          error: { code: 500, message: "Backend Error" },
        });
      if (a.mode === "hang") return; // never answers; the caller's timeout ends it
      if (path === "/calendar/v3/users/me/calendarList")
        return send(res, 200, {
          items: calendars.map((c, i) => ({
            id: c.id,
            summary: c.name,
            ...(i === 0 ? { primary: true } : {}),
          })),
        });
      const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(path);
      const one = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(
        path,
      );
      if (one) {
        a.calendars ??= calendars;
        const calendar = a.calendars.find(
          (c) => c.id === decodeURIComponent(one[1]),
        );
        if (!calendar) return send(res, 404, { error: "not found" });
        const at = calendar.events.findIndex(
          (e) => e.id === decodeURIComponent(one[2]),
        );
        if (at < 0) return send(res, 404, { error: "event not found" });
        if (method === "DELETE") {
          calendar.events.splice(at, 1);
          res.writeHead(204);
          return res.end();
        }
        if (method === "PUT" || method === "PATCH") {
          const sent = JSON.parse(await readBody(req));
          const w = (v: { date?: string; dateTime?: string } | undefined) =>
            v ? (v.dateTime ?? v.date ?? "") : undefined;
          const was = calendar.events[at]!;
          calendar.events[at] = {
            ...was,
            title: sent.summary ?? was.title,
            description: sent.description ?? was.description,
            start: w(sent.start) ?? was.start,
            end: w(sent.end) ?? was.end,
          };
          return send(res, 200, { id: was.id });
        }
      }
      if (m && method === "POST") {
        a.calendars ??= calendars;
        const calendar = a.calendars.find(
          (c) => c.id === decodeURIComponent(m[1]),
        );
        if (!calendar) return send(res, 404, { error: "not found" });
        const sent = JSON.parse(await readBody(req));
        if (calendar.events.some((e) => e.id === sent.id))
          return send(res, 409, { error: "duplicate" });
        const at = (w: { date?: string; dateTime?: string }) =>
          w.dateTime ?? w.date ?? "";
        calendar.events.push({
          id: sent.id,
          title: sent.summary ?? "",
          description: sent.description,
          iCalUID: sent.iCalUID ?? `${sent.id}@google.com`,
          start: at(sent.start ?? {}),
          end: at(sent.end ?? {}),
        });
        return send(res, 200, { id: sent.id });
      }
      if (m) {
        const calendar = calendars.find(
          (c) => c.id === decodeURIComponent(m[1]),
        );
        if (!calendar) return send(res, 404, { error: "not found" });
        const min =
          Date.parse(url.searchParams.get("timeMin") ?? "") || -Infinity;
        const max =
          Date.parse(url.searchParams.get("timeMax") ?? "") || Infinity;
        const field = (v: string) =>
          v.length === 10 ? { date: v } : { dateTime: v };
        return send(res, 200, {
          items: calendar.events
            .filter((e) => Date.parse(e.start) < max && Date.parse(e.end) > min)
            .map((e, i) => ({
              id: e.id ?? `${calendar.id}-${i}`,
              summary: e.title,
              description: e.description,
              iCalUID: e.iCalUID,
              start: field(e.start),
              end: field(e.end),
            })),
        });
      }
    }
    send(res, 404, { error: "nothing here" });
  } catch (error) {
    console.error(error);
    send(res, 500, { error: "fake google failed" });
  }
}).listen(Number(process.env.PORT ?? 3103), () =>
  console.log(`Fake Google on ${process.env.PORT ?? 3103}`),
);

// An unsigned id token carrying the account's email, for code that reads it.
function idToken(address: string): string {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({
    iss: "https://accounts.google.com",
    sub: `sub-${address}`,
    email: address,
    email_verified: true,
    name: nameOf(address),
  })}.`;
}

const nameOf = (address: string) => address.split("@")[0];

const SCOPE_NAMES_KEYS = Object.keys(SCOPE_NAMES);
