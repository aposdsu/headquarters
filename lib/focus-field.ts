const isFile = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "file";

const onScreen = (el: Element) => el.getClientRects().length > 0;

/**
 * The element on screen with this id. Pages left a moment ago stay in the
 * document, hidden, and can have one with the same id.
 */
const shown = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`)].find(
    (el) => onScreen(isFile(el) ? el.parentElement! : el),
  );

const CONTROL =
  "input, textarea, select, button, [contenteditable=true], [tabindex='0']";

/** What takes the focus for a field, a group of them, or a form's message. */
function controlOf(field: HTMLElement): HTMLElement {
  if (isFile(field)) {
    const buttons = field.parentElement!.querySelectorAll("button");
    return [...buttons].find(onScreen) ?? field;
  }
  // A picker showing its choice is a combobox itself, with an x inside.
  if (field.matches(`${CONTROL}, [role=combobox], [role=alert]`)) return field;
  return (
    [...field.querySelectorAll<HTMLElement>(CONTROL)].find(onScreen) ?? field
  );
}

/** Ignores Enter while it's still held from pressing Save. */
function ignoreHeldEnter() {
  const stop = () => {
    document.removeEventListener("keydown", check, true);
    document.removeEventListener("keyup", stop, true);
  };
  const check = (e: KeyboardEvent) => {
    if (!e.repeat) stop();
    else if (e.key === "Enter") e.preventDefault();
  };
  document.addEventListener("keydown", check, true);
  document.addEventListener("keyup", stop, true);
}

/**
 * Moves the focus to the field with this id, or whichever comes first on the
 * page of several, and scrolls its error into view as well. A file input is
 * out of sight, so its field's first button on screen takes the focus instead.
 * For a group of fields, its first control does.
 */
export function focusField(...ids: string[]) {
  const [first] = ids
    .flatMap((id) => shown(id) ?? [])
    .sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  if (!first) return;
  const control = controlOf(first);
  control.focus();
  // What takes it can be a button, such as one that removes the wrong choice.
  ignoreHeldEnter();
  // Focus alone stops the field right above the bar at the bottom of a phone,
  // which then covers its error. A form's own check draws that error only after
  // this, so it waits for the next frame.
  requestAnimationFrame(() => {
    if (document.activeElement !== control) return;
    const error = control
      .closest('[aria-describedby*="-error"]')
      ?.getAttribute("aria-describedby")
      ?.split(" ")
      .find((part) => part.endsWith("-error"));
    if (!error) return;
    shown(error)?.scrollIntoView({ block: "nearest" });
    // With too little room for both, the field stays.
    control.scrollIntoView({ block: "nearest" });
  });
}
