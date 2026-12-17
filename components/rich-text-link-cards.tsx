"use client";

import {
  useCallback,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  EditableLinkPreviewCard,
  LinkPreviewSkeleton,
} from "@/components/link-preview-card";
import { MAX_LINK_CARDS } from "@/lib/rich-text";
import type { LinkPreview } from "@/server/links/preview";

// Link preview cards in the Rich-text editor. A link pasted on its own into an
// empty paragraph gets a card under its paragraph while HQ reads the page; the
// link is marked data-preview="" so readers see the card too. The card sits in
// a box the text can't be typed into, which is never saved: the saved HTML
// has only the marked link.
//
// - No card for a link pasted inside a sentence, with Shift held ("paste as
//   plain text"), past the third card, or when the page can't be read.
// - Backspace straight after the card appears, or its x, takes the card away
//   and leaves a plain link; Ctrl+Z (⌘Z) straight after brings it back. A
//   card taken away never comes back by itself.

/** Reads a link's preview: null when it has none. */
export type ReadPreview = (url: string) => Promise<LinkPreview | null>;

type Card = {
  id: number;
  anchor: HTMLAnchorElement;
  host: HTMLDivElement;
  /** Null while HQ reads the page. */
  preview: LinkPreview | null;
};

const LONE_LINK = /^https?:\/\/\S+$/i;
const MODIFIERS = new Set(["Shift", "Control", "Meta", "Alt"]);
// HQ stops reading a page after 5 seconds; past this the request itself is
// lost, and the link stays plain rather than loading for ever.
const PREVIEW_WAIT_MS = 7_000;

function withinWait(
  request: Promise<LinkPreview | null>,
): Promise<LinkPreview | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PREVIEW_WAIT_MS);
  });
  return Promise.race([request.catch(() => null), late]).finally(() =>
    clearTimeout(timer),
  );
}

/** Puts the caret in an empty paragraph under the card, so writing carries on below it. */
function caretUnder(host: HTMLElement) {
  let line = host.nextElementSibling;
  if (line?.tagName !== "P" || line.textContent) {
    line = Object.assign(document.createElement("p"), { innerHTML: "<br>" });
    host.after(line);
  }
  const caret = document.createRange();
  caret.setStart(line, 0);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(caret);
}

/** The element directly inside the editor that holds `node`, or null. */
function topBlock(area: HTMLElement, node: Node | null): HTMLElement | null {
  let at = node;
  while (at && at.parentNode !== area) at = at.parentNode;
  return at instanceof HTMLElement ? at : null;
}

// What ends a line typed straight into the editor, outside any paragraph.
const LINE_ENDS = new Set(["P", "H3", "UL", "OL", "TABLE", "BR", "DIV"]);

/**
 * The text already on the caret's line: its paragraph's, or the line's when
 * it was typed straight into the editor. Null for a line that can't have a
 * card under it (a heading, a list or a table).
 */
function caretLine(area: HTMLElement, node: Node | null): string | null {
  let top = node;
  while (top && top.parentNode !== area) top = top.parentNode;
  if (!top || top === area) return "";
  if (top instanceof HTMLElement && LINE_ENDS.has(top.tagName)) {
    return top.tagName === "P" ? (top.textContent ?? "") : null;
  }
  const ends = (n: Node) =>
    n instanceof HTMLElement && LINE_ENDS.has(n.tagName);
  let text = top.textContent ?? "";
  for (let n = top.previousSibling; n && !ends(n); n = n.previousSibling) {
    text = (n.textContent ?? "") + text;
  }
  for (let n = top.nextSibling; n && !ends(n); n = n.nextSibling) {
    text += n.textContent ?? "";
  }
  return text;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** The editor's HTML without the cards' boxes, or trailing empty lines under them. */
export function htmlWithoutCards(area: HTMLElement): string {
  const copy = area.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[data-link-card]").forEach((n) => n.remove());
  let last = copy.lastElementChild;
  while (
    last?.tagName === "P" &&
    !last.textContent?.trim() &&
    !last.querySelector("img")
  ) {
    last.remove();
    last = copy.lastElementChild;
  }
  return copy.innerHTML;
}

export function useLinkCards(
  area: RefObject<HTMLDivElement | null>,
  readPreview: ReadPreview | undefined,
  changed: () => void,
) {
  const [cards, setCards] = useState<Card[]>([]);
  const [overLimit, setOverLimit] = useState(false);
  const cardsRef = useRef<Card[]>([]);
  const nextId = useRef(0);
  const shiftHeld = useRef(false);
  // The card just added (Backspace takes it away), and the one just taken
  // away (Ctrl+Z brings it back). Anything else the member does clears both.
  const fresh = useRef<number | null>(null);
  const removed = useRef<{
    anchor: HTMLAnchorElement;
    preview: LinkPreview | null;
  } | null>(null);

  const update = useCallback((next: Card[]) => {
    cardsRef.current = next;
    setCards(next);
  }, []);

  /** Keeps each card's box right under its link's paragraph, with a line under the last. */
  const place = useCallback(() => {
    const el = area.current;
    if (!el) return;
    const keep: Card[] = [];
    for (const card of cardsRef.current) {
      const block = el.contains(card.anchor) ? topBlock(el, card.anchor) : null;
      if (!block || !card.host.isConnected || block.tagName !== "P") {
        // Its link or its box was deleted: the other goes too.
        card.host.remove();
        card.anchor.removeAttribute("data-preview");
        continue;
      }
      if (block.nextSibling !== card.host) block.after(card.host);
      keep.push(card);
    }
    // Links in text being edited are words, not tab stops: the caret moves
    // through them. (The sanitiser drops the attribute when it's saved.)
    for (const a of el.querySelectorAll("a")) a.tabIndex = -1;
    // So the caret can always get under the last card.
    const last = el.lastChild;
    if (last instanceof HTMLElement && last.dataset.linkCard !== undefined) {
      el.append(
        Object.assign(document.createElement("p"), { innerHTML: "<br>" }),
      );
    }
    if (keep.length !== cardsRef.current.length) update(keep);
  }, [area, update]);

  const drop = useCallback(
    (id: number) => {
      const card = cardsRef.current.find((c) => c.id === id);
      if (!card) return;
      card.host.remove();
      card.anchor.removeAttribute("data-preview");
      update(cardsRef.current.filter((c) => c.id !== id));
      changed();
    },
    [changed, update],
  );

  const attach = useCallback(
    (anchor: HTMLAnchorElement, known: LinkPreview | null, emit = true) => {
      const el = area.current;
      const block = el ? topBlock(el, anchor) : null;
      if (!block || !readPreview) return null;
      const host = document.createElement("div");
      host.contentEditable = "false";
      host.dataset.linkCard = "";
      host.className = "mt-2";
      block.after(host);
      anchor.setAttribute("data-preview", "");
      const id = nextId.current++;
      update([...cardsRef.current, { id, anchor, host, preview: known }]);
      place();
      if (emit) changed();
      if (!known) {
        void withinWait(readPreview(anchor.href)).then((preview) => {
          if (!cardsRef.current.some((c) => c.id === id)) return;
          // Nothing to show: the bare link stays, with no message.
          if (!preview) return drop(id);
          update(
            cardsRef.current.map((c) => (c.id === id ? { ...c, preview } : c)),
          );
        });
      }
      return id;
    },
    [area, changed, drop, place, readPreview, update],
  );

  const remove = useCallback(
    (id: number) => {
      const card = cardsRef.current.find((c) => c.id === id);
      if (!card) return;
      drop(id);
      fresh.current = null;
      removed.current = { anchor: card.anchor, preview: card.preview };
      area.current?.focus();
    },
    [area, drop],
  );

  /** Cards for the links a saved text already marks, as it opens. */
  const open = useCallback(() => {
    const el = area.current;
    if (!el) return;
    place();
    if (!readPreview) return;
    for (const anchor of el.querySelectorAll<HTMLAnchorElement>(
      "a[data-preview]",
    )) {
      if (cardsRef.current.length >= MAX_LINK_CARDS) {
        anchor.removeAttribute("data-preview");
      } else attach(anchor, null, false);
    }
  }, [area, attach, place, readPreview]);

  /** Handles a pasted link; false when the paste isn't one. */
  const paste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>): boolean => {
      const el = area.current;
      const text = e.clipboardData.getData("text/plain").trim();
      if (!el || !LONE_LINK.test(text)) return false;
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        return false;
      }
      e.preventDefault();
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const line = range ? caretLine(el, range.startContainer) : "";
      const onItsOwn =
        line !== null &&
        !line.replace(selection?.toString() ?? "", "").trim() &&
        !shiftHeld.current &&
        Boolean(readPreview);

      document.execCommand(
        "insertHTML",
        false,
        `<a href="${escapeHtml(url.href)}" data-pasting="">${escapeHtml(text)}</a>`,
      );
      const anchor = el.querySelector<HTMLAnchorElement>("a[data-pasting]");
      anchor?.removeAttribute("data-pasting");
      if (anchor && onItsOwn) {
        // A link typed straight into the empty editor has no paragraph yet.
        if (anchor.parentNode === el) {
          const p = document.createElement("p");
          anchor.before(p);
          p.append(anchor);
          const caret = document.createRange();
          caret.setStartAfter(anchor);
          selection?.removeAllRanges();
          selection?.addRange(caret);
        }
        if (cardsRef.current.length >= MAX_LINK_CARDS) setOverLimit(true);
        else {
          const id = attach(anchor, null);
          const card = cardsRef.current.find((c) => c.id === id);
          if (card) caretUnder(card.host);
          removed.current = null;
          fresh.current = id;
          return true;
        }
      }
      changed();
      return true;
    },
    [area, attach, changed, readPreview],
  );

  /** Backspace and Ctrl+Z straight after a card comes or goes; true when handled. */
  const keyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>): boolean => {
      if (e.key === "Shift") shiftHeld.current = true;
      if (MODIFIERS.has(e.key)) return false;
      const justAdded = fresh.current;
      if (
        e.key === "Backspace" &&
        justAdded !== null &&
        cardsRef.current.some((c) => c.id === justAdded)
      ) {
        e.preventDefault();
        remove(justAdded);
        return true;
      }
      const undo =
        (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z";
      const back = removed.current;
      fresh.current = null;
      removed.current = null;
      if (undo && back && back.anchor.isConnected) {
        e.preventDefault();
        attach(back.anchor, back.preview);
        return true;
      }
      return false;
    },
    [attach, remove],
  );

  const keyUp = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Shift") shiftHeld.current = false;
  }, []);

  /** Typing or clicking ends the moment Backspace and Ctrl+Z work on a card. */
  const interrupted = useCallback(() => {
    fresh.current = null;
    removed.current = null;
  }, []);

  const portals: ReactNode[] = cards.map((card) =>
    createPortal(
      card.preview ? (
        <EditableLinkPreviewCard
          preview={card.preview}
          onRemove={() => remove(card.id)}
        />
      ) : (
        <LinkPreviewSkeleton onRemove={() => remove(card.id)} />
      ),
      card.host,
      String(card.id),
    ),
  );

  return {
    portals,
    overLimit,
    place,
    open,
    paste,
    keyDown,
    keyUp,
    interrupted,
  };
}
