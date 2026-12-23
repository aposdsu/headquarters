// Next can stop a link, but not the browser's Back or a page opened from code.
// Both go through here: whatever has something unsaved says so, dialogs before
// the page behind them, so only one question comes up.

/** The browser's `navigate` event, as far as it's used here. */
export type GoingBack = Event & {
  navigationType: string;
  destination: { url: string; index: number };
};
type AskOnBack = (event: GoingBack) => void;
type Navigation = EventTarget & { currentEntry: { index: number } | null };

const browser = () =>
  (window as unknown as { navigation?: Navigation }).navigation;

const onBack: Record<"dialog" | "page", Set<AskOnBack>> = {
  dialog: new Set(),
  page: new Set(),
};
/** They've been asked and said to go. */
let going = false;

function navigating(event: Event) {
  const back = event as GoingBack;
  if (back.navigationType !== "traverse") return;
  const asked = going;
  going = false;
  // One the browser doesn't let a page stop leaves the page: it allows only
  // one for each click or key press.
  if (asked || !back.cancelable) return;
  for (const ask of [...onBack.dialog, ...onBack.page]) {
    if (back.defaultPrevented) return;
    ask(back);
  }
}

/**
 * Calls `ask` when the browser's Back or Forward is about to leave the page,
 * until the function it returns is called. `ask` stops it with
 * `preventDefault`. Browsers without the Navigation API leave the page. A page
 * of another site, or from before a full load, is `beforeunload`'s to ask about.
 */
export function askOnBack(level: "dialog" | "page", ask: AskOnBack) {
  browser()?.addEventListener("navigate", navigating);
  onBack[level].add(ask);
  return () => void onBack[level].delete(ask);
}

/** Goes where a stopped Back or Forward was going, without asking again. */
export function goAfterAll({ destination }: GoingBack) {
  going = true;
  history.go(destination.index - (browser()?.currentEntry?.index ?? 0));
}

type AskOnOpening = (open: () => void) => boolean;
const onOpening = new Set<AskOnOpening>();

/** Calls `ask` before code opens another page. It answers whether it asked. */
export function askOnOpening(ask: AskOnOpening) {
  onOpening.add(ask);
  return () => void onOpening.delete(ask);
}

/** Opens another page from code, once nothing unsaved is in the way. */
export function openPage(open: () => void) {
  for (const ask of onOpening) if (ask(open)) return;
  open();
}
