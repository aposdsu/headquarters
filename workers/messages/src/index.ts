import type { z } from "zod";
import {
  CLOSED,
  CONNECT_PATH,
  matchCall,
  offeredToken,
  PROTOCOL,
  readBody,
  type status,
  STATUS_PATH,
  type MessagesEvent,
} from "../../../lib/messages/contract.ts";
import {
  checkCall,
  checkSignIn,
  SIGNATURE_HEADER,
  TIME_HEADER,
  type Secrets,
} from "../../../lib/messages/sign.ts";
import { isDailyLimit, nextReset } from "./daily-limit.ts";
import { logFailure } from "./log.ts";
import { PAUSED_HEADER, WHO_HEADER } from "./object.ts";

export { ChapterMessages } from "./object.ts";
export { LinkReader } from "./link-reader.ts";

type Status = z.infer<typeof status>;

/** The next secret is there only while the secret is being changed. */
type Settings = Env & { MESSAGES_SECRET_NEXT?: string };

const secretsOf = (env: Settings): Secrets => ({
  current: env.MESSAGES_SECRET,
  next: env.MESSAGES_SECRET_NEXT,
});
const chapter = (env: Settings) => env.CHAPTER.getByName("chapter");

/** An answer with no reason in it, so whoever guesses learns nothing. */
const refuse = (status: number) => new Response(null, { status });

/** Answers with a protocol: a browser closes a connection without one it offered. */
const accepted = (webSocket: WebSocket) =>
  new Response(null, {
    status: 101,
    webSocket,
    headers: { "Sec-WebSocket-Protocol": PROTOCOL },
  });

/**
 * A browser isn't told why a connection was refused, so it gets one that says
 * messages are paused, and closes.
 */
function sayPaused(until: number): Response {
  const { 0: browser, 1: service } = new WebSocketPair();
  service.accept();
  service.send(
    JSON.stringify({ type: "paused", until } satisfies MessagesEvent),
  );
  service.close(CLOSED.paused);
  return accepted(browser);
}

/**
 * Asks the object something. Past a daily limit it can't even start, and then
 * the call itself fails.
 */
async function orPaused<T>(
  ask: () => Promise<T>,
): Promise<T | { pausedUntil: number }> {
  try {
    return await ask();
  } catch (error) {
    if (!isDailyLimit(error)) throw error;
    logFailure("reach the chapter", error);
    return { pausedUntil: nextReset(Date.now()) };
  }
}

const pausedStatus = (pausedUntil: number | null): Status => ({
  ok: pausedUntil === null,
  pausedUntil,
});

/** Whether the service is up, and until when it's paused. */
async function statusOf(env: Settings): Promise<Status> {
  try {
    const { pausedUntil } = await orPaused(async () => ({
      pausedUntil: await chapter(env).status(),
    }));
    return pausedStatus(pausedUntil);
  } catch (error) {
    logFailure("ask for the status", error);
    return { ok: false, pausedUntil: null };
  }
}

async function connect(request: Request, env: Settings): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
    return refuse(426);
  const offered = offeredToken(request.headers.get("Sec-WebSocket-Protocol"));
  const who =
    offered &&
    (await checkSignIn(
      secretsOf(env),
      offered,
      request.headers.get("Origin"),
      Date.now(),
    ));
  if (!who) return refuse(401);
  // A request of our own: nothing the browser sent goes further.
  const opened = await orPaused(() =>
    chapter(env).fetch("https://chapter/connect", {
      headers: {
        Upgrade: "websocket",
        [WHO_HEADER]: encodeURIComponent(JSON.stringify(who)),
      },
    }),
  );
  if ("pausedUntil" in opened) return sayPaused(opened.pausedUntil);
  const until = opened.headers.get(PAUSED_HEADER);
  if (until !== null) return sayPaused(Number(until));
  return opened.webSocket ? accepted(opened.webSocket) : refuse(opened.status);
}

async function answerCall(
  request: Request,
  env: Settings,
  { pathname, search }: URL,
): Promise<Response> {
  const { method, headers } = request;
  // Before its body is read: nobody unsigned gets that much done.
  if (!headers.has(SIGNATURE_HEADER) || !headers.has(TIME_HEADER))
    return refuse(401);
  const matched = matchCall("service", method, pathname);
  const body = await request.text();
  const signed = await checkCall(
    secretsOf(env),
    { method, path: pathname + search, body },
    headers,
    Date.now(),
    matched?.call.key,
  );
  if (!signed) return refuse(401);
  if (!matched) return refuse(404);
  const { call, about } = matched;
  const read = readBody(call.name, body);
  // The reason names a field and a rule, and nothing that was sent.
  if (!read.ok) return Response.json({ reason: read.reason }, { status: 400 });
  const done = await orPaused(
    async () => await chapter(env).call(call.name, about, read.value),
  );
  if (done === "unknown") return refuse(404);
  if (done === "failed") return refuse(503);
  // HQ then waits, in place of trying until it gives up for the day.
  if ("pausedUntil" in done)
    return Response.json(pausedStatus(done.pausedUntil), { status: 503 });
  return Response.json(done.answer);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === STATUS_PATH) {
        return Response.json(
          await statusOf(env),
          // Anyone may ask, and a tab asks from HQ's address.
          { headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }
      if (request.method === "GET" && url.pathname === CONNECT_PATH)
        return await connect(request, env);
      return await answerCall(request, env, url);
    } catch (error) {
      logFailure("request", error);
      return refuse(503);
    }
  },
} satisfies ExportedHandler<Settings>;
