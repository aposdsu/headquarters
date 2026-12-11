"use client";

/**
 * Loads the page again; the service worker shows it if the connection is
 * back. A default button, with a 44px tap area on phones and tablets.
 */
export function TryAgain() {
  return (
    <button
      type="button"
      onClick={() => location.reload()}
      className="relative mt-2 h-9 rounded-md border border-border-default bg-secondary px-3 font-medium text-secondary-foreground before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] hover:bg-control-hover md:h-10 md:px-4 lg:h-8 lg:px-3 lg:before:content-none"
    >
      Try again
    </button>
  );
}
