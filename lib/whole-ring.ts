import type { KeyboardEvent } from "react";

/**
 * For a link whose focus ring shows on the box around it: Tab scrolls only the
 * link's own words into view, so this brings the rest of the box, and its ring,
 * clear of the bars too. It goes on the link's `onKeyUp`, since focus also comes
 * back with the window, and that mustn't move the page.
 */
export function showWholeRing(event: KeyboardEvent, box: string) {
  if (event.key !== "Tab") return;
  event.currentTarget.closest(box)?.scrollIntoView({ block: "nearest" });
}
