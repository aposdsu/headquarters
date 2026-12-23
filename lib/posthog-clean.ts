import type { CaptureResult, PostHogConfig } from "posthog-js";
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
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/gi;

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
const PATH = /(^|[\s"'`(=])(\/[\w\-.~%:@[\]/]*(?:\?[^\s"'`<>)]*)?)/g;

/** Text that may have addresses in it, such as an error's message. */
export function cleanText(text: string, origin: string): string {
  if (ONLY_UUID.test(text)) return text;
  return (
    text
      // A failed database query's values, which can be anyone's details.
      .split("\nparams:")[0]!
      .replace(WHOLE_ADDRESS, (address) => cleanAddress(address, origin))
      .replace(OTHER_LINK, (_, kind: string) => `${kind}:`)
      .replace(PATH, (_, before: string, path: string) =>
        path === "/"
          ? `${before}/`
          : before + cleanAddress(path, origin).slice(origin.length),
      )
      .replace(EMAIL, "[email]")
      .replace(UUID, "[id]")
  );
}

/** A page's title and what someone searched for elsewhere. */
const DROPPED = /^(\$title|title|\$?ph_keyword|\$search_engine)$/;
/** Tags from an advert or a newsletter's link, which are part of its query string. */
const CAMPAIGN = /^(utm_\w+|gad_source|mc_cid|\w*clid|li_fat_id)$/;
/** The recording itself, which the recorder has already masked. */
const RECORDING = "$snapshot_data";

function cleanValue(name: string, value: unknown, origin: string): unknown {
  if (typeof value === "string") {
    return name.endsWith("pathname")
      ? cleanPath(value)
      : cleanText(value, origin);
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
  { origin, sends }: { origin: string; sends: (event: string) => boolean },
): Partial<PostHogConfig> {
  return {
    ...options,
    before_send: (event) =>
      event && sends(event.event) ? cleanEvent(event, origin) : null,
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
