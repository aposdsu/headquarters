/**
 * Moves the focus to the field with this id. A file input is out of sight, so
 * its field's first button on screen takes the focus instead.
 */
export function focusField(id: string) {
  const field = document.getElementById(id);
  if (field instanceof HTMLInputElement && field.type === "file") {
    const buttons = field.parentElement?.querySelectorAll("button") ?? [];
    [...buttons].find((button) => button.offsetParent)?.focus();
  } else {
    field?.focus();
  }
}
