import type { Part } from "./notices.ts";

// HQ goes only by the delivery failure notices Google writes. It reads who one
// is from, and Gmail's own check in the Authentication-Results header
// (RFC 8601).

/** Google writes them from mailer-daemon@googlemail.com. */
const GOOGLE = new Set(["googlemail.com", "google.com"]);
const GMAILS_CHECK = "mx.google.com";
const NOTICES_FROM = "mailer-daemon";
const LONGEST_HEADER = 10_000;

/** Why a notice is left out, for the count that's reported. */
export type LeftOut =
  /** Its From isn't one address that notices come from. */
  | "sender"
  /** From another system than Google's. */
  | "other-system"
  /** The topmost check isn't Gmail's, or can't be read for sure. */
  | "check-unread"
  /** More than one check has Gmail's name on it. */
  | "two-checks"
  /** Google's rule for email from its address didn't pass. */
  | "dmarc"
  /** Google's signature didn't pass. */
  | "google-dkim"
  /** The email it returns has no Message-ID. */
  | "no-message-id"
  /** That email isn't in Sent, or didn't go to the address that failed. */
  | "not-sent-by-hq";

/** Null for a notice Google wrote, or why HQ can't tell that it is. */
export function whyNotGoogles(message: Part): LeftOut | null {
  const from = senderOf(message);
  if (!from) return "sender";
  if (!GOOGLE.has(from)) return "other-system";
  const checks = headersOf(message, "Authentication-Results");
  const [check] = checks;
  if (check === undefined) return null;
  const gmails = checks.filter((c) => c.toLowerCase().includes(GMAILS_CHECK));
  if (gmails.length > 1) return "two-checks";
  const results = resultsOf(check);
  if (!results) return "check-unread";
  const dmarc = results.filter((r) => r.method === "dmarc");
  if (
    dmarc.some(
      (r) => r.result !== "pass" || r.properties.get("header.from") !== from,
    )
  ) {
    return "dmarc";
  }
  const signed = results.some((r) => {
    const domains = ["header.d", "header.i"].flatMap((name) => {
      const value = r.properties.get(name);
      return value === undefined ? [] : [value.replace(/^.*@/, "")];
    });
    return (
      r.method === "dkim" &&
      r.result === "pass" &&
      domains.length > 0 &&
      domains.every((domain) => domain === from)
    );
  });
  return signed ? null : "google-dkim";
}

/** The domain of its one From address, when that's an address notices come from. */
function senderOf(message: Part): string | null {
  const [from, ...others] = headersOf(message, "From");
  if (from === undefined || others.length > 0) return null;
  if (from.length > LONGEST_HEADER) return null;
  const plain = withoutComments(from.replace(/"(?:[^"\\]|\\.)*"/g, " "));
  const address =
    plain && /^(?:[^<>,]*<([^<>]*)>|([^<>,]*))$/.exec(plain.trim());
  if (!address) return null;
  const [name, domain, ...more] = (address[1] ?? address[2]!)
    .trim()
    .toLowerCase()
    .split("@");
  return name === NOTICES_FROM && domain && more.length === 0 ? domain : null;
}

type Result = {
  method: string;
  result: string;
  properties: Map<string, string>;
};

/** What Gmail checked, or null when the header isn't Gmail's or can't be read for sure. */
function resultsOf(header: string): Result[] | null {
  if (header.length > LONGEST_HEADER) return null;
  // The first letters of a signature come in quotes when they hold a "/".
  const plain = header.replace(
    /(?<=\s)header\.b="[a-z\d+/=]*"(?=[\s;]|$)/gi,
    "header.b=quoted",
  );
  if (/["\\]/.test(plain)) return null;
  const [checkedBy, ...parts] = (withoutComments(plain) ?? "")
    .toLowerCase()
    .split(";")
    .map((part) => part.trim().split(/\s+/));
  if (checkedBy?.[0] !== GMAILS_CHECK) return null;
  const results: Result[] = [];
  for (const [first = "", ...rest] of parts) {
    const [method = "", result = ""] = first.split("=");
    const properties = new Map<string, string>();
    for (const property of rest) {
      const at = property.indexOf("=");
      const name = property.slice(0, at);
      if (properties.has(name)) return null;
      properties.set(name, property.slice(at + 1));
    }
    results.push({ method, result, properties });
  }
  return results;
}

/**
 * Without the comments in brackets, or null when one doesn't close or touches
 * what's beside it.
 */
function withoutComments(text: string): string | null {
  if (/[^\s]\(|\)[^\s;]/.test(text)) return null;
  let depth = 0;
  let plain = "";
  for (const letter of text) {
    if (letter === "(") depth++;
    else if (letter === ")") {
      if (--depth < 0) return null;
    } else if (depth === 0) plain += letter;
  }
  return depth === 0 ? plain : null;
}

const headersOf = (part: Part, name: string) =>
  (part.headers ?? [])
    .filter((h) => h.name.toLowerCase() === name.toLowerCase())
    .map((h) => h.value);
