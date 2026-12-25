import { randomUUID } from "node:crypto";
import { gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
import { asc, eq } from "drizzle-orm";
import { now } from "../clock.ts";
import overTheAmount from "./answers/posthog/over-the-amount.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { kept, type Store } from "./store.ts";

// The mock PostHog: what the packages send it, and the amount it stops keeping
// things at. It keeps every request, so a test can read what was sent.

export const POSTHOG_URLS = [
  "https://us.i.posthog.com/",
  "https://us-assets.i.posthog.com/",
];

const KIND = "posthog";
const SENT = "posthog-sent";
const MOST_BYTES = 20 * 1024 * 1024;
const NEWER = "/i/v1/analytics/events";
const OLDER = ["/e/", "/i/v0/e/"];

const CALL_FAILURES = [
  "over-the-amount",
  "nothing-left",
  "refused",
  "down",
  "slow",
  "answer-lost",
] as const;

export type Sent = {
  path: string;
  /** What was sent, as text, after it was unpacked. */
  body: string;
  events: Record<string, unknown>[];
};

const UNPACK: Record<string, (data: Uint8Array) => Uint8Array> = {
  gzip: gunzipSync,
  deflate: inflateSync,
  zstd: zstdDecompressSync,
};

/** The events in what was sent, or null when it isn't a list of them. */
function eventsIn(body: string): Record<string, unknown>[] | null {
  try {
    const sent: unknown = JSON.parse(body);
    const list =
      Array.isArray(sent) || !sent || typeof sent !== "object"
        ? sent
        : "batch" in sent
          ? sent.batch
          : [sent];
    if (!Array.isArray(list)) return null;
    const ok = list.every((event: Record<string, unknown> | null) => {
      const properties = (event?.properties ?? {}) as Record<string, unknown>;
      return (
        typeof event?.event === "string" &&
        (event.distinct_id ?? properties.distinct_id)
      );
    });
    return ok ? (list as Record<string, unknown>[]) : null;
  } catch {
    return null;
  }
}

export function createPostHog(store: Store) {
  async function answer(request: Request): Promise<Response> {
    const failure = await store.takeFailure(KIND, CALL_FAILURES);
    if (failure === "slow") return neverAnswer(request);
    if (failure === "down") return json(500, { status: 0 });
    const { pathname } = new URL(request.url);

    // The package asks for the project's settings before it sends taps.
    if (request.method === "GET" && /^\/array\/[^/]+\/config$/.test(pathname))
      return json(200, {
        autocapture_opt_out: false,
        elementsChainAsString: true,
      });
    if (request.method !== "POST" || ![NEWER, ...OLDER].includes(pathname))
      throw new Error(
        `The mock PostHog doesn't know ${request.method} ${pathname}. Teach it what PostHog's documentation says.`,
      );

    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MOST_BYTES) return json(413, { status: 0 });
    const unpack = UNPACK[request.headers.get("content-encoding") ?? ""];
    const body = Buffer.from(unpack ? unpack(raw) : raw).toString();
    const events = eventsIn(body);
    // One broken event refuses the request, the good ones too.
    if (failure === "refused" || !events)
      return json(400, { type: "validation_error", code: "invalid_event" });
    await store.keep(SENT, randomUUID(), now(), {
      path: pathname,
      body,
      events,
    } satisfies Sent);

    const older = OLDER.includes(pathname);
    if (failure === "nothing-left" && !older) return json(402, { status: 0 });
    const response = older
      ? json(200, failure === "over-the-amount" ? overTheAmount : { status: 1 })
      : json(200, {
          results: Object.fromEntries(
            events.map((event) => [
              String(event.uuid),
              failure === "over-the-amount"
                ? { result: "drop", details: "exceptions_over_quota" }
                : { result: "ok" },
            ]),
          ),
        });
    return failure === "answer-lost" ? loseAnswer() : response;
  }

  return {
    answer,
    has: (url: string) => POSTHOG_URLS.some((start) => url.startsWith(start)),
    /** Every request taken, oldest first. */
    async sent(): Promise<Sent[]> {
      const db = await store.tables();
      const rows = await db
        .select({ data: kept.data })
        .from(kept)
        .where(eq(kept.kind, SENT))
        .orderBy(asc(kept.at));
      return rows.map((row) => row.data as Sent);
    },
  };
}
