const isFile = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "file";

/**
 * The element on screen with this id. Pages left a moment ago stay in the
 * document, hidden, and can have one with the same id.
 */
const shown = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`)].find(
    (el) => (isFile(el) ? el.parentElement! : el).getClientRects().length,
  );

/**
 * Moves the focus to the field with this id, and scrolls the error under it
 * into view as well. A file input is out of sight, so its field's first button
 * on screen takes the focus instead.
 */
export function focusField(id: string) {
  const field = shown(id);
  const control =
    field && isFile(field)
      ? [...field.parentElement!.querySelectorAll("button")].find(
          (button) => button.offsetParent,
        )
      : field;
  if (!control) return;
  control.focus();
  // Focus alone stops the field right above the bar at the bottom of a phone,
  // which then covers its error. A form's own check draws that error only after
  // this, so it waits for the next frame.
  requestAnimationFrame(() => {
    if (document.activeElement !== control) return;
    const error = control
      .getAttribute("aria-describedby")
      ?.split(" ")
      .find((part) => part.endsWith("-error"));
    if (!error) return;
    shown(error)?.scrollIntoView({ block: "nearest" });
    // With too little room for both, the field stays.
    control.scrollIntoView({ block: "nearest" });
  });
}
