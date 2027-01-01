// A merge tag, such as "{first name}", which the app fills in for each
// member, shown on screen as a chip that says what it is. The saved HTML keeps
// the merge tag's text, so the chip lives only on screen: in the editor, where
// it can't be typed into, and on a page that shows the message.

export type MergeTag = {
  /** What the saved HTML holds in its place, such as "{first name}". */
  text: string;
  /** The chip's words. */
  chip: string;
  /** What pointing at it, tapping it or reaching it with the arrow keys says. */
  explains: string;
  /** What screen readers hear. */
  spoken: string;
  /** The toolbar button's words, which say it inserts the chip. */
  button: string;
};

export const CHIP = "data-merge-tag-chip";

/** The chip's look: a filled-in field, in the line's own type. */
const CHIP_CLASS =
  "rounded-[4px] border border-link bg-accent-muted px-1 whitespace-nowrap text-link data-selected:outline-2 data-selected:outline-offset-1 data-selected:outline-focus-ring";

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The chip's HTML; in the editor it can't be typed into. */
export function chipHtml(tag: MergeTag, { editable = true } = {}): string {
  return `<mark ${CHIP}="" role="img" aria-label="${escapeHtml(tag.spoken)}"${
    editable ? ' contenteditable="false"' : ' tabindex="0"'
  } class="${CHIP_CLASS}">${escapeHtml(tag.chip)}</mark>`;
}

/** Each `{first name}` outside the markup, in any capitals, as a chip. */
export function withChips(
  html: string,
  tag: MergeTag,
  options?: { editable?: boolean },
): string {
  const words = new RegExp(`(<[^>]*>)|${escapeRegExp(tag.text)}`, "gi");
  return html.replace(words, (match, markup?: string) =>
    markup ? markup : chipHtml(tag, options),
  );
}

/** The saved HTML: each chip back to the text it stands for. */
export function withoutChips(html: string, tag: MergeTag): string {
  return html.replace(
    new RegExp(`<(\\w+)\\b[^>]*\\b${CHIP}\\b[^>]*>[^<]*</\\1>`, "g"),
    () => tag.text,
  );
}
