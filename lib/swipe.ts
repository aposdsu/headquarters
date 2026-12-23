// What a finger on a calendar means: a tap, a scroll or a swipe, and whether
// letting go moves on. Distances are in pixels, speeds in pixels a millisecond.

/** A finger that moves less than this is a tap. */
const TAP = 10;
/** A swipe goes this many times as far along as across. */
const ALONG = 1.5;
/** A flick is at least this fast, once it has gone this far. */
const FLICK = 0.4;
const FLICK_FROM = 25;
/** The speed is that of the last tenth of a second. */
const RECENT_MS = 100;

/** What a touch is, from how far it has gone the way a swipe goes, and across it. */
export function gestureOf(along: number, across: number) {
  if (Math.hypot(along, across) < TAP) return "tap";
  return Math.abs(along) >= ALONG * Math.abs(across) ? "swipe" : "scroll";
}

export type Sample = { at: number; offset: number };

/** The finger's speed as it let go; 0 when it held still first. */
export function speedAt(samples: Sample[], now: number) {
  const last = samples.at(-1);
  if (!last || now - last.at > RECENT_MS) return 0;
  const recent = samples.findIndex((s) => now - s.at <= RECENT_MS);
  // A busy phone can report only one move in that time. Then it's the speed
  // since the move before, unless the finger was still in between.
  const alone = samples[recent] === last;
  const first = samples[alone ? recent - 1 : recent];
  if (!first || last.at - first.at > RECENT_MS) return 0;
  return (last.offset - first.offset) / Math.max(1, last.at - first.at);
}

/**
 * Where a drag ends: 1 for the next one, -1 for the previous, 0 to spring back.
 * An offset below 0 is toward the next.
 */
export function stepFor(
  offset: number,
  size: number,
  speed: number,
): -1 | 0 | 1 {
  const flick = speed * Math.sign(offset);
  const moves =
    (Math.abs(offset) >= FLICK_FROM && flick >= FLICK) ||
    (Math.abs(offset) > size / 2 && flick > -FLICK);
  if (!moves) return 0;
  return offset < 0 ? 1 : -1;
}

/** How long the rest of the way takes. The curve starts at 4 times its average speed. */
export function settleMs(rest: number, speed: number, moves: boolean) {
  if (!moves) return 200;
  if (Math.abs(speed) < 0.05) return 250;
  return Math.max(120, Math.min(300, (4 * rest) / Math.abs(speed)));
}
