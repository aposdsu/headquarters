"use client";

import { useEffect } from "react";

const GAP = 1.5;
const LEAST_MAIN = 15;

/**
 * Says on <html> whether a tablet page's side column still leaves its main
 * column 15rem, for the `tablet-side` and `tablet-photo` variants in
 * globals.css. Measured here because a media query doesn't see text enlarged
 * on the page alone, and a container query would hold the action bar that
 * sticks to the window in some browsers.
 */
export function SideColumnRoom() {
  useEffect(() => {
    const main = document.querySelector("main")!;
    const root = document.documentElement;
    const measure = () => {
      const page = getComputedStyle(main);
      const width =
        main.clientWidth -
        parseFloat(page.paddingLeft) -
        parseFloat(page.paddingRight);
      const rem = parseFloat(getComputedStyle(root).fontSize);
      const room = width - (GAP + LEAST_MAIN) * rem;
      root.toggleAttribute("data-no-side-column", room < 256);
      root.toggleAttribute("data-no-side-photo", room < 296);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    return () => {
      observer.disconnect();
      root.removeAttribute("data-no-side-column");
      root.removeAttribute("data-no-side-photo");
    };
  }, []);
  return null;
}
