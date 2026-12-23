/**
 * Scrolls a list so the option the arrow keys moved to can be seen. Focus stays
 * in the search field, so the browser doesn't do it by itself.
 */
export function showOption(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: "nearest" });
}
