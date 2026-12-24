import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { RETURN_ADDRESS } from "../../server/google/approval.ts";

// The page on this computer that Google sends the browser back to after someone
// approves one of HQ's accounts. Only this computer can reach it, and it's gone
// once Google's answer is in.

const { hostname, host, port, pathname, origin } = new URL(RETURN_ADDRESS);
/** Goes on to Google's page, for a browser that didn't open by itself. */
export const START_ADDRESS = `${origin}/`;
const WAIT_MS = 10 * 60_000;

export type Answer =
  | { kind: "code"; code: string }
  /** They pressed Cancel, or Google wouldn't go on, with its own word for why. */
  | { kind: "refused"; reason: string }
  | { kind: "nobody-came" };

const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  Connection: "close",
};

const same = (one: string, other: string) => {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
};

const say = (response: ServerResponse, status: number, text: string) =>
  response
    .writeHead(status, {
      ...HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
    })
    .end(text);
const send = (response: ServerResponse, to: string) =>
  response.writeHead(303, { ...HEADERS, Location: to }).end();

/**
 * Starts the page and waits for Google's answer. `googlePage` gives the address
 * to approve at, with the value that ties the answer to this run. Throws when
 * something else on this computer has the port.
 */
export async function waitForApproval(
  googlePage: (state: string) => string | Promise<string>,
  { waitMs = WAIT_MS }: { waitMs?: number } = {},
): Promise<{ answer: Promise<Answer>; stop: () => void }> {
  const state = randomBytes(32).toString("base64url");
  const { promise: answer, resolve: settle } = Promise.withResolvers<Answer>();
  let given: Answer | undefined;

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    // By its number only: another site's name can be made to lead here.
    if (request.method !== "GET" || request.headers.host !== host)
      return say(response, 404, "Not found.");
    if (url.pathname === "/") {
      Promise.resolve(googlePage(state)).then(
        (to) => send(response, to),
        () => say(response, 500, "That didn't work. Go back to the terminal."),
      );
      return;
    }
    if (url.pathname === "/done") {
      response.once("close", () => given && settle(given));
      return say(response, 200, "Close this tab and go back to the terminal.");
    }
    if (url.pathname !== pathname) return say(response, 404, "Not found.");
    if (!same(url.searchParams.get("state") ?? "", state))
      return say(
        response,
        400,
        "This isn't the approval the terminal is waiting for. Start again from there.",
      );
    // On to an address that holds nothing, for the browser's history.
    send(response, "/done");
    const code = url.searchParams.get("code");
    const reason = url.searchParams.get("error") ?? "";
    given ??= code
      ? { kind: "code", code }
      : {
          kind: "refused",
          reason: /^[a-z_]{1,60}$/.test(reason) ? reason : "unknown",
        };
    // The browser gets its last page before this ends, unless it never asks.
    setTimeout(settle, 2_000, given).unref();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(
      { host: hostname, port: Number(port), exclusive: true },
      resolve,
    );
  });
  const timer = setTimeout(() => settle({ kind: "nobody-came" }), waitMs);
  return {
    answer,
    stop: () => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}
