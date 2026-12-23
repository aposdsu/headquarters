import {
  CONNECT_PATH,
  matchCall,
  offeredToken,
  PROTOCOL,
  readBody,
  STATUS_PATH,
} from "../../../lib/messages/contract.ts";
import {
  checkCall,
  checkSignIn,
  SIGNATURE_HEADER,
  TIME_HEADER,
  type Secrets,
} from "../../../lib/messages/sign.ts";
import { logFailure } from "./log.ts";
import { WHO_HEADER } from "./object.ts";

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
  const opened = await chapter(env).fetch("https://chapter/connect", {
    headers: {
      Upgrade: "websocket",
      [WHO_HEADER]: encodeURIComponent(JSON.stringify(who)),
    },
  });
  if (!opened.webSocket) return refuse(opened.status);
  return new Response(null, {
    status: 101,
    webSocket: opened.webSocket,
    // A browser closes a connection that isn't answered with one it offered.
    headers: { "Sec-WebSocket-Protocol": PROTOCOL },
  });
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
  const done = await chapter(env).call(call.name, about, read.value);
  if (done === "unknown") return refuse(404);
  if (done === "failed") return refuse(503);
  return Response.json(done.answer);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === STATUS_PATH)
        return Response.json(
          { ok: true, pausedUntil: null },
          // Anyone may ask, and a tab asks from HQ's address.
          { headers: { "Access-Control-Allow-Origin": "*" } },
        );
      if (request.method === "GET" && url.pathname === CONNECT_PATH)
        return await connect(request, env);
      return await answerCall(request, env, url);
    } catch (error) {
      logFailure("request", error);
      return refuse(503);
    }
  },
} satisfies ExportedHandler<Settings>;
