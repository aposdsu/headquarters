import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchVisualViewport } from "./visual-viewport-room.ts";

type Listeners = Map<string, Set<() => void>>;

/** A visual viewport and window that can shrink and pan as a keyboard opens. */
function fakeBrowser(layoutHeight = 800) {
  const styles = new Map<string, string>();
  const viewL: Listeners = new Map();
  const winL: Listeners = new Map();
  const docL: Listeners = new Map();
  const add = (all: Listeners) => (type: string, fn: () => void) => {
    all.set(type, (all.get(type) ?? new Set()).add(fn));
  };
  const remove = (all: Listeners) => (type: string, fn: () => void) => {
    all.get(type)?.delete(fn);
  };
  const fire = (all: Listeners, type: string) =>
    all.get(type)?.forEach((fn) => fn());
  const view = {
    height: layoutHeight,
    offsetTop: 0,
    scale: 1,
    addEventListener: add(viewL),
    removeEventListener: remove(viewL),
  };
  const win = {
    visualViewport: view as typeof view | null,
    scrollX: 0,
    scrollY: 0,
    scrollTo: vi.fn((x: number, y: number) => {
      win.scrollX = x;
      win.scrollY = y;
    }),
    addEventListener: add(winL),
    removeEventListener: remove(winL),
    document: {
      documentElement: {
        clientHeight: layoutHeight,
        style: {
          setProperty: (k: string, v: string) => void styles.set(k, v),
          removeProperty: (k: string) => void styles.delete(k),
        },
      },
      addEventListener: add(docL),
      removeEventListener: remove(docL),
    },
  };
  return {
    win,
    view,
    styles,
    fireView: (type: "resize" | "scroll") => fire(viewL, type),
    fireWin: (type: string) => fire(winL, type),
    fireDoc: (type: string) => fire(docL, type),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("sizes to the part of the screen the keyboard leaves", () => {
  const b = fakeBrowser();
  watchVisualViewport(b.win);
  expect(b.styles.get("--visual-viewport-height")).toBe("800px");
  expect(b.styles.get("--keyboard-inset")).toBe("0px");
  b.view.height = 450;
  b.fireView("resize");
  expect(b.styles.get("--visual-viewport-height")).toBe("450px");
  expect(b.styles.get("--keyboard-inset")).toBe("350px");
});

it("follows the page when the phone pans it behind the keyboard", () => {
  const b = fakeBrowser();
  watchVisualViewport(b.win);
  b.view.height = 450;
  b.view.offsetTop = 120;
  b.fireView("scroll");
  expect(b.styles.get("--visual-viewport-top")).toBe("120px");
  expect(b.styles.get("--keyboard-inset")).toBe("230px");
});

it("holds the page where it was while a full-screen pane covers it", () => {
  const b = fakeBrowser();
  b.win.scrollY = 300;
  watchVisualViewport(b.win, { resetScroll: true });
  expect(b.win.scrollTo).not.toHaveBeenCalled();
  b.win.scrollY = 350;
  b.fireWin("scroll");
  expect(b.win.scrollTo).toHaveBeenCalledWith(0, 300);
  const other = fakeBrowser();
  watchVisualViewport(other.win);
  other.win.scrollY = 200;
  other.fireWin("scroll");
  expect(other.win.scrollTo).not.toHaveBeenCalled();
});

it("fits again once the keyboard has settled after focus moves", () => {
  const b = fakeBrowser();
  watchVisualViewport(b.win);
  b.fireDoc("focusin");
  b.view.height = 450;
  vi.advanceTimersByTime(400);
  expect(b.styles.get("--visual-viewport-height")).toBe("450px");
});

it("leaves a zoomed-in page alone", () => {
  const b = fakeBrowser();
  watchVisualViewport(b.win);
  b.view.scale = 2;
  b.view.height = 300;
  b.fireView("resize");
  expect(b.styles.get("--visual-viewport-height")).toBe("800px");
});

it("removes its sizes when the last watcher goes", () => {
  const b = fakeBrowser();
  const first = watchVisualViewport(b.win);
  const second = watchVisualViewport(b.win);
  first();
  expect(b.styles.has("--visual-viewport-height")).toBe(true);
  second();
  expect(b.styles.size).toBe(0);
});

it("does nothing where there is no visual viewport", () => {
  const b = fakeBrowser();
  b.win.visualViewport = null;
  watchVisualViewport(b.win)();
  expect(b.styles.size).toBe(0);
});
