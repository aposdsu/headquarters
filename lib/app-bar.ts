/**
 * How much of the top of the window the app bar covers: its height while it
 * sticks there, and nothing on desktop or in a short window. Measured, since a
 * long name in its back link wraps.
 */
export function appBarHeight() {
  const bar = document.querySelector("[data-app-bar]");
  return bar && getComputedStyle(bar).position === "sticky"
    ? bar.getBoundingClientRect().height
    : 0;
}
