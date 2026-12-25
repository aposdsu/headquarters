import { waitUntil } from "cloudflare:workers";
import type { CallName, CommandType } from "../../../lib/messages/contract.ts";
import type { ServiceSettings } from "../../../lib/messages/shapes.ts";

// Tells PostHog that something in the service broke: where, the error's kind and
// the places in the code. Never its message, or anything of a chat or a member.
// Only the live app gives the service an address to send to, so no other copy of
// it sends anything. Nothing waits for it, and nothing is logged when it fails.

/** Where something broke, in words from the code. */
export type Where =
  | "request"
  | "reach the chapter"
  | "ask for the status"
  | "open a connection"
  | "send to a connection"
  | "close a connection"
  | "tell that a connection closed"
  | "keep how far people have read"
  | "keep the counts of a connection"
  | "alarm"
  | "work on files"
  | "note an upload"
  | "set the alarm again"
  | "push"
  | "read a link"
  | "keep a link's picture"
  | "due"
  | `due ${string}`
  | `command ${CommandType}`
  | `call ${CallName}`;

type Target = NonNullable<ServiceSettings["posthog"]>;

/**
 * The same failure is told once in this long: a fault can repeat many times a
 * second, and PostHog takes a set number of errors a month.
 */
const AGAIN_AFTER = 60 * 60_000;
/** The object can't sleep while it waits for an answer. */
const LONGEST = 3_000;

type Ask = () => Promise<Target | null>;

/** Undefined until this copy of the Worker knows. */
let target: Target | null | undefined;
let ask: Ask | undefined;
/** When it last asked, after something worked and after something broke. */
const askedAt = { worked: -Infinity, broke: -Infinity };
/** When each failure was last told of. */
type ToldAt = Record<string, number>;
let toldAt: ToldAt = {};
/** The object's own storage, which outlasts its sleep. The Worker in front has none. */
let storage: SqlStorage | undefined;

/** Where to send from now on; null for nowhere. */
export function measureTo(next: Target | null): void {
  target = next;
}

/** The object goes by what it has kept. */
export function measureFrom(sql: SqlStorage): void {
  storage = sql;
  measureTo(targetIn(sql));
}

/** How the Worker in front finds out where to send. */
export function askWhereToMeasure(how: Ask): void {
  ask = how;
}

/**
 * Has the Worker in front find out while the object answers, so it can still
 * tell when the object itself breaks. Nothing waits for it.
 */
export function learnWhereToMeasure(): void {
  if (target === undefined) waitUntil(findOut("worked"));
}

/** Not each time: it's a request, and there may be nowhere to send to. */
async function findOut(after: keyof typeof askedAt): Promise<Target | null> {
  if (!ask || Date.now() - askedAt[after] < AGAIN_AFTER) return null;
  askedAt[after] = Date.now();
  const found = await ask().catch(() => null);
  if (found) target = found;
  return found;
}

/** What HQ last said, from the object's own storage. */
export function targetIn(sql: SqlStorage): Target | null {
  const [row] = sql.exec<{ posthog: string | null }>(
    "SELECT posthog FROM settings",
  );
  return row?.posthog ? (JSON.parse(row.posthog) as Target) : null;
}

/** `at` is the stack's own lines, without the message. */
export function crashed(
  where: Where,
  name: string,
  at: readonly string[],
): void {
  try {
    const report = reportOf(where, name, at);
    if (target) return tell(target, report);
    if (target === undefined)
      waitUntil(
        findOut("broke").then((found) => {
          if (found) tell(found, report);
        }),
      );
  } catch {
    // It's in the log.
  }
}

type Report = ReturnType<typeof reportOf>;

const CODE_WORDS = /^[a-z]+(-[a-z]+)*( [a-z]+(-[a-z]+)*){0,6}$/;
const ERROR_KIND = /^[A-Z][A-Za-z]{0,60}(Error|Exception)$/;
const PLACE =
  /^at (?:(?:async |new )*([\w$.<>]{1,100})(?: \[as [\w$]+\])? \()?(?:[^()]*\/)?([\w.-]{1,60}\.[cm]?[jt]s)(?:\?[^:()]*)?:(\d+):(\d+)\)?$/;

/** The last check: what doesn't look like the code's own words is left out. */
function reportOf(where: Where, name: string, at: readonly string[]) {
  const value = CODE_WORDS.test(where) ? where : "somewhere";
  const type = ERROR_KIND.test(name) ? name : "Error";
  const frames = at.flatMap((line) => {
    const place = PLACE.exec(line);
    if (!place) return [];
    return {
      platform: "node:javascript",
      function: place[1] ?? "?",
      filename: place[2]!,
      lineno: Number(place[3]),
      colno: Number(place[4]),
      in_app: true,
    };
  });
  return {
    fingerprint: `messages service: ${value}: ${type}`,
    error: {
      type,
      value,
      mechanism: { type: "generic", handled: true, synthetic: false },
      // PostHog wants where it broke last.
      stacktrace: { type: "raw", frames: frames.reverse() },
    },
  };
}

/** The failures told of lately, with this one added, or null when it's among them. */
function withThis(told: ToldAt, fingerprint: string): ToldAt | null {
  const now = Date.now();
  const lately = Object.fromEntries(
    Object.entries(told).filter(([, at]) => now - at < AGAIN_AFTER),
  );
  return fingerprint in lately ? null : { ...lately, [fingerprint]: now };
}

/** Whether to tell of this failure now, which it then notes. */
function mayTell(fingerprint: string): boolean {
  try {
    const [row] =
      storage?.exec<{ told: string }>("SELECT told FROM settings") ?? [];
    if (row) {
      const next = withThis(JSON.parse(row.told) as ToldAt, fingerprint);
      if (next)
        storage!.exec("UPDATE settings SET told = ?", JSON.stringify(next));
      return next !== null;
    }
  } catch {
    // Storage takes no more today, or it's the object's and this is the Worker
    // in front: what this copy remembers has to do.
  }
  const next = withThis(toldAt, fingerprint);
  toldAt = next ?? toldAt;
  return next !== null;
}

function tell(to: Target, { fingerprint, error }: Report): void {
  if (!mayTell(fingerprint)) return;
  waitUntil(
    post(to, {
      api_key: to.token,
      event: "$exception",
      // A new one each time: it's nobody's.
      distinct_id: crypto.randomUUID(),
      properties: {
        $exception_list: [error],
        $exception_fingerprint: fingerprint,
        $process_person_profile: false,
        $geoip_disable: true,
      },
    }),
  );
}

async function post({ address }: Target, body: unknown): Promise<void> {
  const stop = new AbortController();
  let giveUp = () => {};
  const tooLate = new Promise<null>((resolve) => {
    giveUp = () => {
      stop.abort();
      resolve(null);
    };
  });
  const timer = setTimeout(giveUp, LONGEST);
  try {
    const answer = await Promise.race([
      fetch(new URL("/i/v0/e/", address).href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "manual",
        signal: stop.signal,
      }),
      tooLate,
    ]);
    await answer?.body?.cancel();
  } catch {
    // It's in the log, and trying again would keep the object awake.
  } finally {
    clearTimeout(timer);
  }
}
