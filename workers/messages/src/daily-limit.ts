/** Cloudflare's daily limits start again at midnight UTC. */
export const nextReset = (now: number): number =>
  new Date(now).setUTCHours(24, 0, 0, 0);

/**
 * What Cloudflare says when a daily limit of the free plan is reached, such as
 * "Exceeded allowed duration in Durable Objects free tier." Its documentation
 * gives no text, so this is what others have reported, and nobody has seen it
 * here yet. If it turns out to say something else, this is the only place to
 * change: until then members see the usual errors in place of the pause.
 *
 * Only what starts again each day: storage that's full doesn't.
 */
const SAYS =
  /^(?:Error: )?Exceeded allowed (?:[a-z]+ )*(?:duration|requests?|rows|reads?|writes?|written)(?: [a-z]+)* in Durable Objects free tier\b/i;

/** Whether something failed because a daily limit is reached. */
export const isDailyLimit = (error: unknown): boolean =>
  error instanceof Error && SAYS.test(error.message);

const LOOKS_LIKE_A_LIMIT = /exceeded|limit|quota|free (?:tier|plan)/i;
/** The words Cloudflare could use for any limit of its own. */
const ITS_WORDS = new Set(
  `a account account's allowed an and are at been by cannot capacity cloudflare
   cpu daily data database day disk do duration durable error exceeded exceeds
   failed for free full has have in invocations is it its limit limited limits
   maximum memory object objects of on operation operations or out over paid
   per plan please quota reached read reads request requests reset resets row
   rows size space sql sqlite sqlite_full sqlite_toobig start storage the this
   tier time to too total until upgrade usage used volume was worker workers
   write writes written your`.split(/\s+/),
);

/**
 * What an error that looks like one of Cloudflare's limits says, for the log, so
 * its real wording can be learned. Any other word is left out, and errors of
 * the language itself are too: those quote what was being read.
 */
export function limitWords(error: unknown): string | null {
  if (!(error instanceof Error) || error.name !== "Error") return null;
  if (!LOOKS_LIKE_A_LIMIT.test(error.message)) return null;
  return error.message
    .slice(0, 300)
    .replace(/[^\s.,:;()]+/g, (word) =>
      ITS_WORDS.has(word.toLowerCase()) ? word : "…",
    );
}
