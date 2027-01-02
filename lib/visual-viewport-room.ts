// Keeps fixed boxes in the part of the screen a phone's keyboard leaves free.
// iPhone lays the page out behind the keyboard and, to show the field, pans or
// scrolls the page instead of resizing it, so a box sized to the screen or
// pinned to its bottom ends up behind the keyboard or far down the screen. The
// visual viewport says what is really in sight; this publishes it as CSS
// variables on the page for a box to use:
//   --visual-viewport-height  the height in sight
//   --visual-viewport-top     how far down the layout the sight starts
//   --keyboard-inset          how far up a box pinned to the bottom must sit

const HEIGHT = "--visual-viewport-height";
const TOP = "--visual-viewport-top";
const INSET = "--keyboard-inset";

/** A page zoomed in is meant to be bigger than what is in sight. */
const ZOOMED = 1.01;

/** The keyboard finishes sliding some time after focus moves. */
const SETTLE_MS = [100, 300, 600];

type Listener = () => void;
type Target = {
  addEventListener(type: string, fn: Listener): void;
  removeEventListener(type: string, fn: Listener): void;
};

export type ViewportWindow = Target & {
  visualViewport:
    (Target & { height: number; offsetTop: number; scale: number }) | null;
  scrollX: number;
  scrollY: number;
  scrollTo(x: number, y: number): void;
  document: Target & {
    documentElement: {
      clientHeight: number;
      style: {
        setProperty(name: string, value: string): void;
        removeProperty(name: string): void;
      };
    };
  };
};

const watching = new WeakMap<object, number>();

/**
 * Publishes the visible area until the returned function is called. Several
 * watchers share the variables; the last to leave removes them.
 * `resetScroll` is for a box that covers the whole page: the page is held
 * where it was, not scrolled behind the box as the phone does to bring a field
 * into sight.
 */
export function watchVisualViewport(
  win: ViewportWindow,
  { resetScroll = false }: { resetScroll?: boolean } = {},
): () => void {
  const view = win.visualViewport;
  if (!view) return () => {};
  const doc = win.document;
  const root = doc.documentElement;
  watching.set(root, (watching.get(root) ?? 0) + 1);

  const x = win.scrollX;
  const y = win.scrollY;
  const fit = () => {
    if (resetScroll && (win.scrollX !== x || win.scrollY !== y)) {
      win.scrollTo(x, y);
    }
    if (view.scale > ZOOMED) return;
    root.style.setProperty(HEIGHT, `${view.height}px`);
    root.style.setProperty(TOP, `${view.offsetTop}px`);
    const inset = Math.max(0, root.clientHeight - view.height - view.offsetTop);
    root.style.setProperty(INSET, `${inset}px`);
  };

  let timers: ReturnType<typeof setTimeout>[] = [];
  const settle = () => {
    timers.forEach(clearTimeout);
    timers = SETTLE_MS.map((ms) => setTimeout(fit, ms));
  };

  fit();
  view.addEventListener("resize", fit);
  view.addEventListener("scroll", fit);
  if (resetScroll) win.addEventListener("scroll", fit);
  doc.addEventListener("focusin", settle);
  doc.addEventListener("focusout", settle);

  return () => {
    timers.forEach(clearTimeout);
    view.removeEventListener("resize", fit);
    view.removeEventListener("scroll", fit);
    win.removeEventListener("scroll", fit);
    doc.removeEventListener("focusin", settle);
    doc.removeEventListener("focusout", settle);
    const left = (watching.get(root) ?? 1) - 1;
    watching.set(root, left);
    if (left === 0) {
      root.style.removeProperty(HEIGHT);
      root.style.removeProperty(TOP);
      root.style.removeProperty(INSET);
    }
  };
}
