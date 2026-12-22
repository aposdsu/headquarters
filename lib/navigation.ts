/** The last move to another page, from the moment it started. */
let started: { from: string; to: string } | null = null;

/** Next.js calls this as a link is followed, before the next page has loaded. */
export function navigationStarted(url: string) {
  started = {
    from: window.location.pathname,
    to: new URL(url, window.location.href).pathname,
  };
}

/** Whether the member is on their way to another page that hasn't opened yet. */
const isLeaving = () =>
  started !== null &&
  started.to !== started.from &&
  // The address changes as the next page opens.
  window.location.pathname === started.from;

/**
 * Changes the address of the page that's opening, without the member asking.
 * The router keeps only the latest move, so if they have already followed a
 * link elsewhere this does nothing: it would bring them back.
 */
export function correctAddress(
  router: { replace: (href: string) => void },
  href: string,
) {
  if (!isLeaving()) router.replace(href);
}
