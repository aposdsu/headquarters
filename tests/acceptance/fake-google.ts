// Fake Google for the tests of code that talks to Google. Not a test
// file. `fetch` is a drop-in for the global one, routed by URL:
//   - POST https://oauth2.googleapis.com/token, grant_type=refresh_token:
//     answers 200 with an access token, or 400 {"error":"invalid_grant"} for a
//     refresh token passed to revoke().
//   - Any other URL: answers what the test queued with respond(url, ...).
//     Replies are used in order and the last one repeats. A URL with nothing
//     queued answers 404 so a stray call is easy to see.
//   - A Gmail call needs the permission Google asks for it: by default the
//     account has exactly what the app asks its sending account for, or what a
//     test says with grant(). Without it the answer is Google's 403.
//   - Every call is recorded in `calls`, token calls included.
//   - A "never answer" reply waits until the caller's AbortSignal fires.
import { GOOGLE_ACCOUNTS } from "../../server/google/accounts.ts";
import { allows, INSUFFICIENT, NEEDS } from "./fake-google-scopes.ts";

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/";

/** The permissions Gmail accepts for this call. */
function gmailNeeds(url: URL, method: string): string[] {
  if (method === "POST") return NEEDS.gmailSend;
  const searches = url.searchParams.has("q");
  const format = url.searchParams.get("format");
  return !searches && format === "metadata"
    ? NEEDS.gmailMetadata
    : NEEDS.gmailRead;
}

export type Reply =
  { status: number; json?: unknown; text?: string } | "never-answer";

export type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  /** For token calls: the form fields (grant_type, refresh_token, client_id...). */
  form?: Record<string, string>;
};

export function createFakeGoogle() {
  const calls: Call[] = [];
  const queued = new Map<string, Reply[]>();
  const revoked = new Set<string>();
  let issued = 0;
  let granted: string[] = [...GOOGLE_ACCOUNTS.sending.scopes];

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  const fakeFetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const body = typeof init?.body === "string" ? init.body : null;
    const call: Call = { url, method, headers, body };
    calls.push(call);

    if (init?.signal?.aborted) throw init.signal.reason;

    if (url === TOKEN_URL && method === "POST") {
      const form = Object.fromEntries(new URLSearchParams(body ?? ""));
      call.form = form;
      if (form.grant_type !== "refresh_token")
        return json(400, { error: "unsupported_grant_type" });
      if (revoked.has(form.refresh_token))
        return json(400, {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        });
      return json(200, {
        access_token: `fake-access-token-${++issued}`,
        expires_in: 3599,
        token_type: "Bearer",
      });
    }

    if (url.startsWith(GMAIL) && url.includes("/messages")) {
      if (!allows(granted, gmailNeeds(new URL(url), method)))
        return json(403, INSUFFICIENT);
    }

    const replies = queued.get(url);
    if (!replies) return json(404, { error: "nothing queued in the fake" });
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    if (reply === "never-answer") {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (!signal) return; // nobody can stop it: it just hangs
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    }
    return reply.text !== undefined
      ? new Response(reply.text, { status: reply.status })
      : json(reply.status, reply.json ?? {});
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    calls,
    /** Queue replies for a non-token URL, used in order, the last repeating. */
    respond(url: string, ...replies: Reply[]) {
      queued.set(url, [...replies]);
    },
    /** What the account was given, in place of what the app asks. */
    grant(scopes: string[]) {
      granted = [...scopes];
    },
    /** Google now answers invalid_grant for this refresh token. */
    revoke(refreshToken: string) {
      revoked.add(refreshToken);
    },
    tokenCalls: () => calls.filter((c) => c.url === TOKEN_URL),
    otherCalls: () => calls.filter((c) => c.url !== TOKEN_URL),
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;
