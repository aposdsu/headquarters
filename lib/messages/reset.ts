const QUARTER = 15 * 60_000;

/** Cloudflare's daily limits start again at midnight UTC. */
export const nextReset = (now: number): number =>
  new Date(now).setUTCHours(24, 0, 0, 0);

/**
 * Until when messages are paused once a daily limit stops them. Just after
 * midnight UTC it's only a little while: Cloudflare is late to start again, and
 * the next midnight would pause them for a whole day.
 */
export const pauseEnds = (now: number): number =>
  now - new Date(now).setUTCHours(0, 0, 0, 0) < QUARTER
    ? now + QUARTER
    : nextReset(now);
