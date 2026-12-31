import { lookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { readableUrl } from "../../lib/links/address.ts";
import {
  MAX_REDIRECTS,
  PAGE_MAX_BYTES,
  PAGE_TYPES,
  READ_TIMEOUT_MS,
  isRedirect,
  mediaType,
  readUpTo,
} from "../../lib/links/reading.ts";
import { mocksPlayGoogle } from "../google/urls.ts";
import { outsideFetch } from "../mocks/outside.ts";
import { isPublicAddress } from "./address.ts";

// HQ's only way to read a web address someone else chose (a pasted link, a
// shared file's link, a preview's image). Every read follows the same rules,
// so a link can't be used to reach anything inside HQ's own network:
// - only http and https, on ports 80 and 443, with no name and password in it;
// - the host's addresses are looked up once, and any private, loopback,
//   link-local or other non-public answer refuses the read; the connection then
//   goes to exactly the address checked, so DNS can't answer differently in
//   between (DNS rebinding);
// - every redirect is checked the same way, and at most 3 are followed;
// - 5 seconds for the whole read, redirects included, and a cap on what it reads;
// - only the kind of content asked for, and no cookies or credentials, ever.

export type Want = "html" | "image" | "json" | "pdf" | "headers";

export type ReadResult =
  | {
      ok: true;
      /** Where it ended up, after any redirects. */
      url: string;
      status: number;
      contentType: string;
      /** The charset the Content-Type header names, if any. */
      charset?: string;
      /** Empty for "headers". */
      body: Buffer;
    }
  | {
      ok: false;
      reason:
        | "refused"
        | "unreachable"
        | "timeout"
        | "too-large"
        | "wrong-type"
        | "status";
      status?: number;
    };

export type ReadOptions = {
  want: Want;
  /** At most this many bytes of the body: 1 MB unless set. */
  maxBytes?: number;
  env?: Record<string, string | undefined>;
  /**
   * Looks at each redirect before it's followed. "stop" ends the read there,
   * answering the redirect's status with `url` set to where it points.
   */
  onRedirect?: (location: URL) => "follow" | "stop";
};

const TYPES: Record<Exclude<Want, "headers">, readonly string[]> = {
  html: PAGE_TYPES,
  // Never SVG: it can carry script.
  image: [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/x-icon",
    "image/vnd.microsoft.icon",
  ],
  json: ["application/json"],
  pdf: ["application/pdf"],
};
const ACCEPT: Record<Want, string> = {
  html: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
  image: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8",
  json: "application/json",
  pdf: "application/pdf",
  headers: "*/*",
};
const USER_AGENT = "Mozilla/5.0 (compatible; HQLinkPreview/1.0)";

const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);
/** What the mock Google answers a stranger, where mocks are on. */
const MOCKED_HOSTS = new Set([...DRIVE_HOSTS, "accounts.google.com"]);

class Refused extends Error {}

type Answer = Readable & Pick<IncomingMessage, "statusCode" | "headers">;

type Target = {
  address: string;
  family: 4 | 6;
  port?: number;
  /** Plain http, though the address says https: the fake Google speaks no TLS. */
  plain?: true;
};

/**
 * End-to-end tests point hosts ending in ".test" at a fake web server (a
 * reserved name no real DNS answers), and Google Drive's own hosts at the
 * fake Google. Only on a server running test pages; production refuses to
 * start with LINK_TEST_ADDRESS or GOOGLE_TEST_URL set.
 */
function testTarget(
  hostname: string,
  env: Record<string, string | undefined>,
): Target | null {
  if (env.APP_TEST_PAGES !== "1") return null;
  if (DRIVE_HOSTS.has(hostname) && env.GOOGLE_TEST_URL) {
    const fake = new URL(env.GOOGLE_TEST_URL);
    const host = fake.hostname === "localhost" ? "127.0.0.1" : fake.hostname;
    return isIP(host)
      ? {
          address: host,
          family: isIP(host) as 4 | 6,
          port: Number(fake.port),
          plain: true,
        }
      : null;
  }
  if (!env.LINK_TEST_ADDRESS || !hostname.endsWith(".test")) return null;
  const match = /^(.+):(\d+)$/.exec(env.LINK_TEST_ADDRESS);
  if (!match) return null;
  const address = match[1]!.replace(/^\[|\]$/g, "");
  const family = isIP(address);
  if (!family) return null;
  return { address, family: family as 4 | 6, port: Number(match[2]) };
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", stop);
    });
  });
}

/** The one address the read will connect to, or null when it's refused. */
async function target(
  url: URL,
  env: Record<string, string | undefined>,
  signal: AbortSignal,
): Promise<Target | null> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const test = testTarget(host, env);
  if (test) return test;
  const family = isIP(host);
  if (family) {
    return isPublicAddress(host)
      ? { address: host, family: family as 4 | 6 }
      : null;
  }
  let answers: { address: string; family: number }[];
  try {
    answers = await abortable(lookup(host, { all: true }), signal);
  } catch (error) {
    if (signal.aborted) throw error;
    // A name that doesn't resolve can't be read.
    throw new Error("Couldn't look up the host.", { cause: error });
  }
  // Any private answer refuses the read: a name that resolves to both a
  // public and a private address is pointing somewhere it shouldn't.
  if (!answers.length || answers.some((a) => !isPublicAddress(a.address))) {
    return null;
  }
  const first = answers[0]!;
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}

/** Hands the connection the address already checked, never a new lookup. */
function pinned(t: Target): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: t.address, family: t.family }]);
    } else {
      callback(null, t.address, t.family);
    }
  };
}

function send(
  url: URL,
  t: Target,
  want: Want,
  checked: boolean,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "https:" && !t.plain;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const options: https.RequestOptions = {
      host,
      port: t.port ?? (url.port ? Number(url.port) : secure ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      // Only these: never a cookie or an authorization header.
      headers: {
        accept: ACCEPT[want],
        "accept-encoding": "gzip, deflate, br",
        "accept-language": "en",
        "user-agent": USER_AGENT,
        host: url.host,
      },
      lookup: pinned(t),
      // A fresh connection each time, so none is shared with another read.
      agent: false,
      signal,
    };
    if (secure && !isIP(host)) options.servername = host;
    const request = (secure ? https : http).request(options, resolve);
    request.on("error", reject);
    // Belt and braces: whatever the connection reached must be public (a
    // proxy set in the environment, say, might not be).
    request.on("socket", (socket) => {
      socket.once("connect", () => {
        if (checked && !isPublicAddress(socket.remoteAddress ?? "")) {
          request.destroy(new Refused());
        }
      });
    });
    request.end();
  });
}

/** The mock's answer, in the form a connection gives one. */
async function mocked(
  url: URL,
  want: Want,
  signal: AbortSignal,
): Promise<Answer> {
  const { status, headers, body } = await outsideFetch(url, {
    headers: { accept: ACCEPT[want] },
    redirect: "manual",
    signal,
  });
  const bytes = body ? await new Response(body).bytes() : new Uint8Array();
  return Object.assign(Readable.from([Buffer.from(bytes)]), {
    statusCode: status,
    headers: Object.fromEntries(headers),
  });
}

async function connect(
  url: URL,
  want: Want,
  env: Record<string, string | undefined>,
  signal: AbortSignal,
): Promise<Answer | null> {
  const t = await target(url, env, signal);
  return t && send(url, t, want, !testTarget(url.hostname, env), signal);
}

function charset(response: Answer): string | undefined {
  return /charset\s*=\s*"?([\w-]+)/i.exec(
    response.headers["content-type"] ?? "",
  )?.[1];
}

function decoded(response: Answer): Readable {
  const encoding = (response.headers["content-encoding"] ?? "identity")
    .trim()
    .toLowerCase();
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "deflate"
        ? createInflate()
        : encoding === "br"
          ? createBrotliDecompress()
          : null;
  if (!decoder) {
    if (encoding === "identity" || encoding === "") return response;
    throw new Error("The page is sent in an encoding the app doesn't read.");
  }
  response.on("error", (error) => decoder.destroy(error));
  return response.pipe(decoder);
}

/** The body up to `max` bytes (decoded), or null when it's longer and `cut` is off. */
async function body(
  response: Answer,
  max: number,
  cut: boolean,
): Promise<Buffer | null> {
  const declared = Number(response.headers["content-length"]);
  if (!cut && declared > max) return null;
  const stream = decoded(response);
  try {
    const read = await readUpTo(stream, max, cut ? "cut" : "refuse");
    return read && Buffer.from(read.buffer);
  } finally {
    stream.destroy();
    response.destroy();
  }
}

async function attempt(
  raw: string | URL,
  options: ReadOptions,
  signal: AbortSignal,
): Promise<ReadResult> {
  const env = options.env ?? process.env;
  const max = options.maxBytes ?? PAGE_MAX_BYTES;
  let url = readableUrl(raw);
  if (!url) return { ok: false, reason: "refused" };

  for (let redirects = 0; ; redirects++) {
    const response =
      MOCKED_HOSTS.has(url.hostname) && mocksPlayGoogle(env)
        ? await mocked(url, options.want, signal)
        : await connect(url, options.want, env, signal);
    if (!response) return { ok: false, reason: "refused" };
    const status = response.statusCode ?? 0;
    const location = response.headers.location;

    if (isRedirect(status) && location) {
      response.destroy();
      const next = readableUrl(location, url);
      if (!next) return { ok: false, reason: "refused" };
      if (options.onRedirect?.(next) === "stop") {
        return {
          ok: true,
          url: next.href,
          status,
          contentType: "",
          body: Buffer.alloc(0),
        };
      }
      if (redirects >= MAX_REDIRECTS) return { ok: false, reason: "refused" };
      url = next;
      continue;
    }

    const contentType = mediaType(response.headers["content-type"]);
    if (options.want === "headers") {
      response.destroy();
      return {
        ok: true,
        url: url.href,
        status,
        contentType,
        body: Buffer.alloc(0),
      };
    }
    if (status < 200 || status > 299) {
      response.destroy();
      return { ok: false, reason: "status", status };
    }
    if (!TYPES[options.want].includes(contentType)) {
      response.destroy();
      return { ok: false, reason: "wrong-type" };
    }
    // A page's head is near its top, so a long page is read up to the cap;
    // an image or an answer cut short is no use.
    const read = await body(response, max, options.want === "html");
    if (!read) return { ok: false, reason: "too-large" };
    return {
      ok: true,
      url: url.href,
      status,
      contentType,
      charset: charset(response),
      body: read,
    };
  }
}

/** Reads a web address under the rules above. Never throws. */
export async function readUrl(
  raw: string | URL,
  options: ReadOptions,
): Promise<ReadResult> {
  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
  try {
    return await attempt(raw, options, signal);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: "refused" };
    if (signal.aborted) return { ok: false, reason: "timeout" };
    return { ok: false, reason: "unreachable" };
  }
}
