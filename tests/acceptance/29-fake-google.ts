// Fake Google for ticket #29's tests (and later Google tickets'). Not a test
// file. `fetch` is a drop-in for the global one, routed by URL:
//   - POST https://oauth2.googleapis.com/token, grant_type=refresh_token:
//     answers 200 with an access token, or 400 {"error":"invalid_grant"} for a
//     refresh token passed to revoke().
//   - Any other URL: answers what the test queued with respond(url, ...).
//     Replies are used in order and the last one repeats. A URL with nothing
//     queued answers 404 so a stray call is easy to see.
//   - Every call is recorded in `calls`, token calls included.
//   - A "never answer" reply waits until the caller's AbortSignal fires.
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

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
    /** Google now answers invalid_grant for this refresh token. */
    revoke(refreshToken: string) {
      revoked.add(refreshToken);
    },
    tokenCalls: () => calls.filter((c) => c.url === TOKEN_URL),
    otherCalls: () => calls.filter((c) => c.url !== TOKEN_URL),
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;
