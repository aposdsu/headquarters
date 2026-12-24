import {
  CLOSED,
  CONNECT_PATH,
  matchCall,
  offeredToken,
  PROTOCOL,
  readBody,
  STATUS_PATH,
  type MessagesEvent,
} from "../../../lib/messages/contract.ts";
import { isFilePath, type Copy } from "../../../lib/messages/files.ts";
import { pauseEnds } from "../../../lib/messages/reset.ts";
import {
  checkCall,
  checkSignIn,
  SIGNATURE_HEADER,
  TIME_HEADER,
  type Secrets,
} from "../../../lib/messages/sign.ts";
import { isDailyLimit } from "./daily-limit.ts";
import { beforeSending, fileRequest } from "./files.ts";
import { logFailure } from "./log.ts";
import { askWhereToMeasure, learnWhereToMeasure } from "./measure.ts";
import { PAUSED_HEADER, WHO_HEADER, type Who } from "./object.ts";
import { answered, learned, pausedStatus, statusNow } from "./status.ts";

export { ChapterMessages } from "./object.ts";
export { LinkReader } from "./link-reader.ts";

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
  learned(pausedStatus(until));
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
    const said = await ask();
    learnWhereToMeasure();
    return said;
  } catch (error) {
    if (!isDailyLimit(error)) {
      learned({ ok: false, pausedUntil: null });
      throw error;
    }
    logFailure("reach the chapter", error);
    return { pausedUntil: pauseEnds(Date.now()) };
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
  const service = new URL(request.url).origin;
  // A request of our own: nothing the browser sent goes further.
  const opened = await orPaused(() =>
    chapter(env).fetch("https://chapter/connect", {
      headers: {
        Upgrade: "websocket",
        [WHO_HEADER]: encodeURIComponent(
          JSON.stringify({ ...who, service } satisfies Who),
        ),
      },
    }),
  );
  if ("pausedUntil" in opened) return sayPaused(opened.pausedUntil);
  const until = opened.headers.get(PAUSED_HEADER);
  if (until !== null) return sayPaused(Number(until));
  if (opened.webSocket) answered();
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
  if ("pausedUntil" in done) {
    const paused = pausedStatus(done.pausedUntil);
    learned(paused);
    return Response.json(paused, { status: 503 });
  }
  answered();
  return Response.json(done.answer);
}

function answerFile(
  request: Request,
  env: Settings,
  url: URL,
): Response | Promise<Response> {
  if (request.method === "OPTIONS") return beforeSending();
  const upload =
    (does: "takes" | "stored") => async (id: string, copy: Copy) => {
      const said = await chapter(env).upload(does, id, copy);
      if (typeof said === "object") throw new Error("Messages are paused");
      return said;
    };
  return fileRequest(request, url, {
    bucket: env.FILES,
    secrets: secretsOf(env),
    use: upload("takes"),
    stored: upload("stored"),
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    askWhereToMeasure(() => chapter(env).measuresTo());
    try {
      if (request.method === "GET" && url.pathname === STATUS_PATH) {
        return Response.json(
          await statusNow(async () => {
            const { pausedUntil } = await orPaused(async () => ({
              pausedUntil: await chapter(env).status(),
            }));
            return pausedUntil;
          }),
          // Anyone may ask, and a tab asks from HQ's address.
          { headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }
      if (request.method === "GET" && url.pathname === CONNECT_PATH)
        return await connect(request, env);
      if (isFilePath(url.pathname)) return await answerFile(request, env, url);
      return await answerCall(request, env, url);
    } catch (error) {
      logFailure("request", error);
      return refuse(503);
    }
  },
} satisfies ExportedHandler<Settings>;
