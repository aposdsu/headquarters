/** Opens the device's own picker. Call it from the press itself, or a browser won't. */
export function pick(
  accept: string,
  onPicked: (files: File[]) => void,
  { many = true } = {},
): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = many;
  // Safari only answers one that's on the page.
  input.hidden = true;
  document.body.append(input);
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", () => {
    onPicked([...(input.files ?? [])]);
    input.remove();
  });
  input.click();
}

export const PHOTOS = "image/*";
