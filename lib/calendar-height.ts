// How tall the Events calendar is: its toolbar, and the view under it.

/**
 * The least a view keeps, in rem, on tablet and desktop: Month's weekday row,
 * then a week's dates and titles. Under a week's own 6rem, so a taller week
 * still scrolls in the box.
 */
const LEAST_VIEW_REM = 7;

/** Nothing is shorter than this, whatever the text size. */
const LEAST_PX = 240;

/**
 * The calendar fills the height left on the screen. With large text the
 * toolbar can take all of that, so the view keeps a least height that grows
 * with the text, and the page scrolls to it. A phone's toolbar is one row that
 * always leaves the view room.
 */
export function fillHeight({
  left,
  aboveView,
  rem,
  phone,
}: {
  /** The px left on the screen under the calendar's top. */
  left: number;
  /** The px its toolbar takes, above the view. */
  aboveView: number;
  /** The page's text size in px, 16 at the normal one. */
  rem: number;
  phone: boolean;
}): number {
  const least = phone ? 0 : aboveView + LEAST_VIEW_REM * rem;
  return Math.max(LEAST_PX, left, least);
}
