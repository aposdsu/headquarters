/** Cloudflare's daily limits start again at midnight UTC. */
export const nextReset = (now: number): number =>
  new Date(now).setUTCHours(24, 0, 0, 0);

/**
 * What Cloudflare says when a daily limit of the free plan is reached, such as
 * "Exceeded allowed duration in Durable Objects free tier." Its documentation
 * gives no text, so this is what others have reported, and nobody has seen it
 * here yet. If it turns out to say something else, this is the only place to
 * change: until then members see the usual errors in place of the pause.
 */
const SAYS = /exceeded allowed .+ free tier/i;

/** Whether something failed because a daily limit is reached. */
export const isDailyLimit = (error: unknown): boolean =>
  error instanceof Error && SAYS.test(error.message);
