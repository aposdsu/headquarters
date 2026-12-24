import { CALLS } from "../../lib/messages/contract.ts";

// What may be shown of an error a job saved. A service can quote anything in
// one: an address, a name, what someone wrote. No pattern finds all of those,
// so this works the other way round: an error is shown up to the first word
// that isn't known to be technical. A word missing here only shortens an error.
const KNOWN = new Set([
  // What the messages service was asked, which its errors name.
  ...CALLS.map((call) => call.name as string),
  ...`
  a after an and answer answered are as at be been but by can can't cannot code
  couldn't did didn't do does doesn't for from has hasn't have in is isn't it
  its kept no not of on or still that the there this to too was wasn't with within without

  google google's gmail calendar neon github qstash upstash r2 hq hq's push pdf
  message messages service service's database server

  aborted access account address allowed api bad body busy calls carries closed
  connect connection daily denied down due error exceeded expired failed fetch
  fit forbidden found gateway get head delete put post host internal invalid
  key keys limit limits list lookup lost match missing network nothing operation
  out permission query quota rate reached read refused request reset response
  retries retry schema send set shares socket status terminated time timed timeout
  token unauthorized unavailable unexpected unknown up used valid while wrong
  many match ms

  econnaborted econnrefused econnreset ehostunreach enetunreach enotfound epipe
  etimedout
  `
    .split(/\s+/)
    .filter(Boolean),
]);

/** An error's own class, which JavaScript puts first: "TypeError:". */
const CLASS =
  /^(?:[A-Z][a-z]+)*(?:Error|Failed|Response|Timeout|Unavailable):$/;

/** A status such as 503, or one digit. "(415) 555-0100" is neither. */
const isNumber = (core: string, next = "") =>
  /^(?:\d|[1-5]\d\d)$/.test(core) && !/^\W*\d/.test(next);

/**
 * The part of a saved error that's safe to show, ending with "…" when
 * something was left out. Null when there's nothing to show.
 */
export function shownError(saved: string | null): string | null {
  // The lines after the first are where it happened, or more of the text.
  const [line = ""] = (saved ?? "").replace(/^Error: /, "").split("\n");
  const all = line.split(/\s+/).filter(Boolean);
  const unknown = all.findIndex((word, i) => {
    if (i === 0 && CLASS.test(word)) return false;
    const core = word
      .replace(/^[("]+|[.,:;)"]+$/g, "")
      .replaceAll("’", "'")
      .toLowerCase();
    return !KNOWN.has(core) && !isNumber(core, all[i + 1]);
  });
  if (all.length === 0) return null;
  if (unknown === -1) return all.join(" ");
  return [...all.slice(0, unknown), "…"].join(" ");
}
