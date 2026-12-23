const isFile = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "file";

/**
 * Moves the focus to the field with this id. A file input is out of sight, so
 * its field's first button on screen takes the focus instead.
 */
export function focusField(id: string) {
  // Pages left a moment ago stay in the document, hidden, and can have a field
  // with the same id.
  const field = [
    ...document.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`),
  ].find((el) => (isFile(el) ? el.parentElement! : el).getClientRects().length);
  if (field && isFile(field)) {
    const buttons = field.parentElement?.querySelectorAll("button") ?? [];
    [...buttons].find((button) => button.offsetParent)?.focus();
  } else {
    field?.focus();
  }
}
