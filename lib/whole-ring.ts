import type { FocusEvent } from "react";

/**
 * For a link whose focus ring shows on the box around it: reached by keyboard,
 * the browser scrolls only the link's own words into view, so this brings the
 * rest of the box, and its ring, clear of the bars too. Never for a press,
 * which mustn't move what's under the finger.
 */
export function showWholeRing(event: FocusEvent, box: string) {
  if (!event.currentTarget.matches(":focus-visible")) return;
  event.currentTarget.closest(box)?.scrollIntoView({ block: "nearest" });
}
