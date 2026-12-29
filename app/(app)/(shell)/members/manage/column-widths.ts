// How wide the officer table's columns are, and how wide text is in them.

export const MAX_WIDTH = 640;
export const minWidth = (desktop: boolean) => (desktop ? 80 : 120);
export const STEP = 16;

/** The room left in the box, shared out until the officer resizes a column. */
const SHARES: Record<string, number> = {
  status: 1,
  name: 2,
  position: 3,
  email: 3,
};

/**
 * Each column's width in pixels. `starts` are the columns shown, in order, with
 * the width each starts at; `saved` is what the officer set, if anything.
 */
export function columnWidths(
  starts: readonly { id: string; width: number }[],
  saved: Record<string, number> | null,
  /** The box's width less the checkbox and "…" columns. */
  room: number,
): Record<string, number> {
  if (saved && Object.keys(saved).length) {
    return Object.fromEntries(
      starts.map((c) => [c.id, saved[c.id] ?? c.width]),
    );
  }
  const spare = Math.max(0, room - starts.reduce((n, c) => n + c.width, 0));
  // Name always shows, so it alone doesn't count as having somewhere to go.
  const some = starts.some((c) => c.id !== "name" && SHARES[c.id]);
  const share = (id: string) => (some ? (SHARES[id] ?? 0) : 1);
  const total = starts.reduce((n, c) => n + share(c.id), 0);
  return Object.fromEntries(
    starts.map((c) => [
      c.id,
      c.width + Math.floor((spare * share(c.id)) / total),
    ]),
  );
}

/** Kept within what a column may be; the first also within half the box. */
export function limit(
  width: number,
  desktop: boolean,
  most: number = MAX_WIDTH,
) {
  return Math.round(
    Math.max(minWidth(desktop), Math.min(width, most, MAX_WIDTH)),
  );
}

let context: CanvasRenderingContext2D | null = null;
const measured = new Map<string, number>();

/** How wide text is in a font, such as "14px Inter". */
export function textWidth(text: string, font: string): number {
  const key = `${font}|${text}`;
  const known = measured.get(key);
  if (known !== undefined) return known;
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return text.length * 8;
  context.font = font;
  const width = context.measureText(text).width;
  measured.set(key, width);
  return width;
}
