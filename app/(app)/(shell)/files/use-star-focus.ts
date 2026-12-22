"use client";

import { useEffect, useRef, type FocusEvent, type RefObject } from "react";

const starsIn = (box: Element | null | undefined) => [
  ...(box?.querySelectorAll<HTMLElement>("[data-star]") ?? []),
];

/** The star whose menu this is in, if it's in one. */
const starOfMenu = (inMenu: Element | null) => {
  const menu = inMenu?.closest('[role="menu"]');
  const button = document.getElementById(
    menu?.getAttribute("aria-labelledby") ?? "",
  );
  return button?.dataset.star ? button : null;
};

/**
 * Taking a star off removes its row from the Starred box, and the focused
 * button with it. Focus then goes to the star that takes its place, or the
 * box's last one. With the box gone too, it goes to the same thing's star in
 * the main box, or that box's heading when it isn't listed there.
 */
export function useStarFocus(
  starred: RefObject<HTMLElement | null>,
  main: RefObject<HTMLElement | null>,
  heading: RefObject<HTMLElement | null>,
) {
  /** The thing whose star has focus, also while that star's menu is open. */
  const focused = useRef<string | null>(null);
  const order = useRef<string[]>([]);
  const byKeyboard = useRef(false);

  useEffect(() => {
    const stars = starsIn(starred.current);
    const before = order.current;
    order.current = stars.map((star) => star.dataset.star!);
    const id = focused.current;
    if (!id || document.activeElement !== document.body) return;
    const same = (star: HTMLElement) => star.dataset.star === id;
    const next =
      // It can also move within the box, which draws it again.
      stars.find(same) ??
      stars[Math.min(before.indexOf(id), stars.length - 1)] ??
      starsIn(main.current).find(same) ??
      heading.current;
    focused.current = null;
    // After a click the page stays where it is.
    next?.focus({ preventScroll: !byKeyboard.current });
  });

  return {
    onFocus(e: FocusEvent<HTMLElement>) {
      const opened = starOfMenu(e.target);
      if (opened) {
        // A click opens a star's menu without the star getting focus.
        if (opened.dataset.star === focused.current) return;
        focused.current = opened.dataset.star!;
        byKeyboard.current = false;
        return;
      }
      const star = e.target.closest<HTMLElement>("[data-star]");
      if (!star) return;
      focused.current = star.dataset.star!;
      byKeyboard.current = star.matches(":focus-visible");
    },
    // React doesn't call this for a button it removes itself.
    onBlur(e: FocusEvent<HTMLElement>) {
      const opened = starOfMenu(e.relatedTarget);
      const own =
        opened?.dataset.star === focused.current &&
        e.currentTarget.contains(opened);
      if (!own) focused.current = null;
    },
  };
}
