import type { CaptureResult, PostHogConfig } from "posthog-js";
import { isMeasured, onlyMeasured } from "./messages/measure.ts";
import { ROUTES } from "./routes.generated.ts";

// What leaves the browser for PostHog, with nothing in it that a member typed
// or that says who someone is. An address can hold both: a search is in its
// query string, and an id or a private link's token in its path. PostHog puts
// addresses in many properties and adds more over time, so every string of an
// event is cleaned, not a list of known ones.

/**
 * What a query string may keep, and only with a plain word as its value: which
 * tab or view is open. Never what was typed (`q`) or whose record it is.
 */
const KEPT_IN_QUERY = new Set(["tab", "view", "status", "sort", "dir"]);
const PLAIN_WORD = /^[a-z]+(-[a-z]+)*$/;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ONLY_UUID = new RegExp(`^${UUID.source}$`, "i");
/** As it's written, or as an address holds it (`%40`). */
const EMAIL =
  /[\w.+%-]{1,64}(?:@|%40)[\w-]{1,63}(?:\.[\w-]{1,63}){0,4}\.[a-z]{2,24}/gi;

const isDynamic = (part: string) => part.startsWith("[");

/** The page's route for an address's path, such as "/members/[id]", so no id, token or name is in it. */
export function cleanPath(path: string): string {
  // The app's own built files, which an error's stack trace points to.
  if (path.startsWith("/_next/")) return path;
  const parts = path.split("/").slice(1);
  if (parts.length > 1 && parts.at(-1) === "") parts.pop();
  let best: { route: string; fixed: string } | undefined;
  for (const route of ROUTES) {
    const wanted = route.split("/").slice(1);
    const rest = /^\[\[?\.\.\./.test(wanted.at(-1)!);
    if (rest ? parts.length < wanted.length : parts.length !== wanted.length) {
      continue;
    }
    if (!wanted.every((w, i) => isDynamic(w) || w === parts[i])) continue;
    // As Next.js chooses: the one that names the earliest part itself.
    const fixed = wanted.map((w) => (isDynamic(w) ? "0" : "1")).join("");
    if (!best || fixed > best.fixed) best = { route, fixed };
  }
  return best?.route ?? "/[other]";
}

/** An address with its page's route, and nothing of any other site but its name. */
export function cleanAddress(address: string, origin: string): string {
  let url: URL;
  try {
    // Not URL.parse(), which iPhones before iOS 18 don't have.
    url = new URL(address, origin);
  } catch {
    return "[address]";
  }
  // An email or phone link, a photo held in the page.
  if (!/^https?:$/.test(url.protocol)) return url.protocol;
  if (url.origin !== origin) return url.origin;
  const kept = [...url.searchParams].filter(
    ([name, value]) => KEPT_IN_QUERY.has(name) && PLAIN_WORD.test(value),
  );
  const query = kept.map(([name, value]) => `${name}=${value}`).join("&");
  return `${origin}${cleanPath(url.pathname)}${query && `?${query}`}`;
}

const WHOLE_ADDRESS = /\b[a-z][a-z\d+.-]*:\/\/[^\s"'`<>]+/gi;
const OTHER_LINK = /\b(mailto|tel|sms|data):[^\s"'`<>]+/gi;
const PATH = /(^|[\s"'`(=])(\/[^\s"'`<>]*)/g;

/** A path as text holds it, which stays without the site's name. */
function cleanLocal(path: string, origin: string): string {
  if (path === "/") return path;
  const clean = cleanAddress(path, origin);
  // Two slashes start another site's address.
  return clean.startsWith(origin) ? clean.slice(origin.length) : clean;
}

/** Enough to say what went wrong. Searching a very long text would hold the page up. */
const LONGEST = 4_000;

/** The start of a long text, without the word it's cut in, which could be half an email. */
function shortened(text: string): string {
  if (text.length <= LONGEST) return text;
  let end = LONGEST;
  while (end > 0 && !/\s/.test(text[end - 1]!)) end--;
  return `${text.slice(0, end)}…`;
}

/** Text that may have addresses in it. */
export function cleanText(text: string, origin: string): string {
  if (ONLY_UUID.test(text)) return text;
  return (
    shortened(text)
      // A failed database query's values, which can be anyone's details.
      .split("\nparams:")[0]!
      .replace(WHOLE_ADDRESS, (address) => cleanAddress(address, origin))
      .replace(OTHER_LINK, (_, kind: string) => `${kind}:`)
      .replace(
        PATH,
        (_, before: string, path: string) => before + cleanLocal(path, origin),
      )
      .replace(EMAIL, "[email]")
      .replace(UUID, "[id]")
  );
}

const CLOSING: Record<string, string> = {
  '"': '"',
  "'": "'",
  "`": "`",
  "“": "”",
  "‘": "’",
};
const isWordAt = (text: string, i: number) => /\w/.test(text[i] ?? "");

/** What the browser says just before it quotes a name from the code. */
const NAMES_CODE =
  /(\b(reading|setting|evaluating|property|execute|construct)|'\w+' on) $/;
const CODE = /^[\w$.]{1,60}$/;

/** Whether what's quoted is the code's own: a page's route, or a name such as `fetchedAt`. */
const isCode = (quoted: string, before: string) =>
  /^(https?:\/)?\/\S*$/.test(quoted) ||
  (NAMES_CODE.test(before) && CODE.test(quoted)) ||
  /^[a-z]+[A-Z][A-Za-z]{0,30}$/.test(quoted);

/** How a browser goes on after the piece of JSON it quotes. */
const AFTER_JSON =
  /^(\.{3})?( is not valid JSON| after [a-z ]+ in JSON at position \d+( \(line \d+ column \d+\))?)$/;

/** Without what a message quotes, which can be what someone typed. */
function withoutQuotes(text: string): string {
  // A message about JSON quotes a piece of it, with quotes of its own inside.
  if (/JSON/i.test(text)) {
    const first = text.search(/["'`“‘]/);
    if (first === -1) return text;
    const last = Math.max(...[...`"'\`”’`].map((q) => text.lastIndexOf(q)));
    // Only the browser's own ending stays: after a quote that never closes, or
    // a text cut short, comes more of the piece.
    const after = text.slice(last + 1);
    return `${text.slice(0, first)}[text]${AFTER_JSON.test(after) ? after : ""}`;
  }
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const closing = CLOSING[text[i]!];
    // An apostrophe inside a word opens nothing, and closes nothing below.
    if (!closing || (text[i] === "'" && isWordAt(text, i - 1))) {
      out += text[i];
      continue;
    }
    let end = text.indexOf(closing, i + 1);
    while (end !== -1 && closing === "'" && isWordAt(text, end + 1)) {
      end = text.indexOf(closing, end + 1);
    }
    // One that never closes was cut short, so the rest goes with it.
    if (end === -1) return `${out}[text]`;
    const quoted = text.slice(i + 1, end);
    out += isCode(quoted, out) ? text.slice(i, end + 1) : "[text]";
    i = end;
  }
  return out;
}

const PHONE =
  /\+\d[\d\s().-]{6,18}\d|\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{3}[\s.-]\d{4}\b/g;

/** An error's message, which can also quote or hold what someone typed. */
export const cleanMessage = (message: string, origin: string): string =>
  withoutQuotes(cleanText(message, origin)).replace(PHONE, "[phone]");

/** Where an event keeps an error's message. */
const MESSAGE = /^(value|message|\$exception_message|\$exception_values)$/;

/** A page's title and what someone searched for elsewhere. */
const DROPPED = /^(\$title|title|\$?ph_keyword|\$search_engine)$/;
/** Tags from an advert or a newsletter's link, which are part of its query string. */
const CAMPAIGN = /^(utm_\w+|gad_source|mc_cid|\w*clid|li_fat_id)$/;
/** The recording itself, which the recorder has already masked. */
const RECORDING = "$snapshot_data";

function cleanValue(name: string, value: unknown, origin: string): unknown {
  if (typeof value === "string") {
    if (name.endsWith("pathname")) return cleanPath(value);
    if (MESSAGE.test(name)) return cleanMessage(value, origin);
    // What was tapped and everything around it, one element at a time, since
    // together they're long.
    if (name === "$elements_chain") {
      return value
        .split(";")
        .map((element) => cleanText(element, origin))
        .join(";");
    }
    return cleanText(value, origin);
  }
  if (Array.isArray(value)) {
    return value.map((item) => cleanValue(name, item, origin));
  }
  if (typeof value !== "object" || value === null || value instanceof Date) {
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === RECORDING) {
      clean[key] = item;
      continue;
    }
    const plain = key.replace(/^\$(initial|session_entry)_/, "");
    if (DROPPED.test(plain) || CAMPAIGN.test(plain)) continue;
    // Heat maps are kept by address, and two can be the same page's.
    const to = /^https?:/.test(key) ? cleanAddress(key, origin) : key;
    const cleaned = cleanValue(key, item, origin);
    const there = clean[to];
    clean[to] =
      Array.isArray(there) && Array.isArray(cleaned)
        ? [...there, ...cleaned]
        : cleaned;
  }
  return clean;
}

/** An event as it may be sent. */
export const cleanEvent = (
  event: CaptureResult,
  origin: string,
): CaptureResult => cleanValue("", event, origin) as CaptureResult;

/** An error's kind, when that's a name from code. */
const ERROR_KIND = /^[A-Z][A-Za-z]{0,60}(Error|Exception|Rejection)$/;
/** The app's own built files. */
const BUILT_FILE = /^(https?:\/\/[^/]+)?\/_next\//;

type SentError = {
  type?: unknown;
  mechanism?: unknown;
  stacktrace?: { frames?: { filename?: unknown }[] };
};

/**
 * An error with its kind and where in the app's code it happened, without its
 * message, what led to it or the outside link that was tapped. A message's own
 * lines can look like the stack's, so only those in the app's files stay.
 */
function withoutMessages(event: CaptureResult): CaptureResult {
  const {
    $exception_list: errors,
    $exception_steps: _steps,
    $exception_message: _message,
    $exception_values: _values,
    $exception_types: _types,
    $external_click_url: _link,
    ...properties
  } = event.properties;
  if (event.event !== "$exception") return { ...event, properties };
  const list = Array.isArray(errors) ? (errors as SentError[]) : [];
  return {
    ...event,
    properties: {
      ...properties,
      $exception_list: list.map(({ type, mechanism, stacktrace }) => ({
        type:
          typeof type === "string" && ERROR_KIND.test(type) ? type : "Error",
        value: "",
        mechanism,
        ...(stacktrace && {
          stacktrace: {
            ...stacktrace,
            frames: (stacktrace.frames ?? []).filter(
              ({ filename }) =>
                typeof filename === "string" && BUILT_FILE.test(filename),
            ),
          },
        }),
      })),
    },
  };
}

/**
 * One of the app's own events, with its own values and nothing else: not the
 * page, the visit or the browser's ID, so no two of them can be joined.
 */
function ownEvent(event: CaptureResult): CaptureResult | null {
  const values =
    isMeasured(event.event) && onlyMeasured(event.event, event.properties);
  if (!values) return null;
  return {
    uuid: event.uuid,
    event: event.event,
    ...(event.timestamp && { timestamp: event.timestamp }),
    properties: {
      ...values,
      token: event.properties.token,
      distinct_id: crypto.randomUUID(),
      $process_person_profile: false,
      $geoip_disable: true,
    },
  };
}

/** The attributes that only say how something looks, which a replay needs. */
const LOOKS = new Set(
  `class width height type rel media dir lang tabindex role rows cols colspan
  rowspan xmlns viewbox preserveaspectratio d x y x1 y1 x2 y2 cx cy r rx ry
  points pathlength transform fill fill-rule fill-opacity clip-rule opacity
  stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray
  stroke-dashoffset stroke-opacity vector-effect shape-rendering text-anchor
  dominant-baseline _csstext`.split(/\s+/),
);
/** The recorder's own notes on size and scrolling. */
const RECORDER_LOOKS =
  /^rr_(width|height|left|top|position|transform|display|scroll|media|open)/;
/** What a control's state says, which the styles go by. */
const STATE =
  /^(true|false|mixed|on|off|open|closed|checked|unchecked|indeterminate|active|inactive|horizontal|vertical|top|bottom|left|right|start|center|end|page|step|date)$/;

/**
 * An element's attribute as a recording may keep it. The recorder masks the
 * text between tags, but names, addresses and links to private photos are in
 * attributes too (what a screen reader hears, `href`, `src`), so only how
 * things look is kept.
 */
export function maskAttribute(name: string, value: string): string {
  const key = name.toLowerCase();
  if (LOOKS.has(key) || RECORDER_LOOKS.test(key)) return value;
  if (key === "style") return value.replace(/url\([^)]*\)/gi, "none");
  // The page's stylesheets.
  if (key === "href" && value.startsWith("/_next/static/")) return value;
  if (/^(aria|data)-/.test(key) && STATE.test(value)) return value;
  return "";
}

/** The options that are functions, which the server can't send with the rest. */
export function cleaning(
  options: Partial<PostHogConfig>,
  {
    origin,
    sends,
    hidesMessages = () => false,
  }: {
    origin: string;
    sends: (event: string) => boolean;
    /** Whether errors go without their messages. */
    hidesMessages?: () => boolean;
  },
): Partial<PostHogConfig> {
  return {
    ...options,
    before_send(event) {
      if (!event || !sends(event.event)) return null;
      // PostHog's own events start with "$".
      if (!event.event.startsWith("$")) return ownEvent(event);
      const clean = cleanEvent(event, origin);
      return hidesMessages() ? withoutMessages(clean) : clean;
    },
    // These don't go through the hook above, and PostHog's own settings can
    // turn the browser's log on.
    logs: { ...options.logs, beforeSend: () => null },
    metrics: { ...options.metrics, beforeSend: () => null },
    session_recording: {
      ...options.session_recording,
      maskAttributeFn: maskAttribute,
      // The recorder asks this for the page's own address as well.
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        name: request.name && cleanAddress(request.name, origin),
      }),
    },
  };
}
