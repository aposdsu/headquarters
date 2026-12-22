/** The last move to another page, from the moment it started. */
let started: { from: string; to: string } | null = null;

const pathOf = (href: string) => new URL(href, window.location.href).pathname;

/** Next.js calls this as a link is followed, before the next page has loaded. */
export function navigationStarted(url: string) {
  started = { from: window.location.pathname, to: pathOf(url) };
}

/**
 * Whether a page may change its own address to this one without the member
 * asking, as it opens. The router keeps only the latest move, so if they're
 * already on their way to another page, the change would bring them back.
 */
export function mayCorrectAddress(href: string): boolean {
  const here = window.location.pathname;
  // Back and Forward change the address before the page they open is drawn.
  if (pathOf(href) !== here) return false;
  // A link changes it only as the next page opens.
  const leaving =
    started !== null && started.from === here && started.to !== here;
  return !leaving;
}
