"use client";

import { Popover as PopoverPrimitive } from "radix-ui";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { TOOLTIP_CLASS } from "@/components/ui/tooltip";
import { CHIP, chipHtml, escapeRegExp, type MergeTag } from "@/lib/merge-tags";

// The editor's side of a merge tag's chip: turning the typed merge tag into
// one, stepping over it with the arrow keys, and its tooltip.

const isChip = (node: Node | null | undefined): node is HTMLElement =>
  node instanceof HTMLElement && node.hasAttribute(CHIP);

/** The chips in `area` now, to find the one an edit adds. */
const chipsIn = (area: HTMLElement) =>
  new Set(area.querySelectorAll<HTMLElement>(`[${CHIP}]`));

function placeCaret(node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Puts a chip in place of the selection, through the browser's own editing so
 * Undo takes it out, and the cursor just after it. The browser leaves the
 * cursor at the chip's edge, where it can't type, paste or delete.
 */
export function insertChip(
  area: HTMLElement,
  tag: MergeTag,
): HTMLElement | null {
  const before = chipsIn(area);
  document.execCommand("insertHTML", false, chipHtml(tag));
  keepChipsInLines(area);
  const added = [...chipsIn(area)].find((chip) => !before.has(chip)) ?? null;
  if (added) moveBeside(added, true);
  return added;
}

/** A line of text, or a list or table holding lines. */
const LINE = "p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote, pre, div";
const HOLDS_LINES = "ul, ol, table, thead, tbody, tfoot, tr";

/**
 * Chrome puts a chip inserted at a line's end, or brought back by Redo, after
 * the line rather than in it, so it's moved back to the end of that line: the
 * last item of a list, or the last cell of a table.
 */
export function keepChipsInLines(area: HTMLElement) {
  for (const chip of chipsIn(area)) {
    let line = chip.previousSibling;
    if (!(line instanceof HTMLElement)) continue;
    if (!line.matches(`${LINE}, ${HOLDS_LINES}`)) continue;
    while (
      line.matches(HOLDS_LINES) &&
      line.lastElementChild instanceof HTMLElement
    ) {
      line = line.lastElementChild;
    }
    line.append(chip);
  }
}

/**
 * Turns the merge tag, typed or pasted as text in any capitals, into a chip,
 * and keeps the cursor where it was in the text. True when it did.
 */
export function chipTypedText(area: HTMLElement, tag: MergeTag): boolean {
  const words = new RegExp(escapeRegExp(tag.text), "i");
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  let caret = range?.collapsed
    ? { node: range.startContainer, offset: range.startOffset }
    : null;
  let changed = false;
  // At most one chip for each merge tag there could be, so it always ends.
  for (let left = area.textContent?.length ?? 0; left > 0; left--) {
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let found: RegExpExecArray | null = null;
    while (node && !(found = words.exec(node.textContent ?? ""))) {
      node = walker.nextNode();
    }
    if (!node || !found) break;
    const end = found.index + found[0].length;
    const typed = document.createRange();
    typed.setStart(node, found.index);
    typed.setEnd(node, end);
    selection?.removeAllRanges();
    selection?.addRange(typed);
    // Where the cursor was, past the merge tag, it stays in the text after it.
    const after =
      caret && caret.node === node && caret.offset >= end
        ? caret.offset - end
        : null;
    const chip = insertChip(area, tag);
    // Chrome refuses the edit when it can't make it, so it's never retried.
    if (!chip) break;
    changed = true;
    if (after !== null) {
      const next = chip.nextSibling;
      caret =
        after > 0 && next?.nodeType === Node.TEXT_NODE
          ? {
              node: next,
              offset: Math.min(after, next.textContent?.length ?? 0),
            }
          : null;
    } else if (caret?.node === node) caret = null;
  }
  if (changed && caret?.node.isConnected) placeCaret(caret.node, caret.offset);
  return changed;
}

/** The chip beside a collapsed cursor, on the side an arrow key moves to. */
function chipBeside(forward: boolean): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.rangeCount) return null;
  const { startContainer: at, startOffset: offset } = selection.getRangeAt(0);
  if (at.nodeType === Node.TEXT_NODE) {
    const text = at.textContent ?? "";
    if (forward ? offset < text.length : offset > 0) return null;
    const next = forward ? at.nextSibling : at.previousSibling;
    return isChip(next) ? next : null;
  }
  const next = at.childNodes[forward ? offset : offset - 1];
  return isChip(next) ? next : null;
}

/** The chip that's selected whole, if one is. */
function selectedChip(): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const { startContainer, startOffset, endContainer, endOffset } = range;
  if (startContainer !== endContainer || endOffset !== startOffset + 1) {
    return null;
  }
  const node = startContainer.childNodes[startOffset];
  return isChip(node) ? node : null;
}

function select(tag: HTMLElement) {
  const range = document.createRange();
  range.selectNode(tag);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function moveBeside(tag: HTMLElement, forward: boolean) {
  const range = document.createRange();
  if (forward) range.setStartAfter(tag);
  else range.setStartBefore(tag);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * The chip's keys: an arrow key reaching it selects the whole chip, and the
 * next one steps past it. True when it handled the key.
 */
export function chipKeyDown(e: KeyboardEvent): boolean {
  // Backspace or Delete beside a chip selects it, so the browser's own delete
  // takes all of it and Undo brings it back.
  if (e.key === "Backspace" || e.key === "Delete") {
    const beside = chipBeside(e.key === "Delete");
    if (beside) select(beside);
    return false;
  }
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
  const forward = e.key === "ArrowRight";
  const selected = selectedChip();
  if (selected) {
    e.preventDefault();
    moveBeside(selected, forward);
    return true;
  }
  const beside = chipBeside(forward);
  if (!beside) return false;
  e.preventDefault();
  select(beside);
  return true;
}

/** Pressing the chip selects it whole, rather than putting the cursor inside. */
export function chipMouseDown(e: MouseEvent): boolean {
  const target =
    e.target instanceof Element ? e.target.closest(`[${CHIP}]`) : null;
  if (!isChip(target)) return false;
  e.preventDefault();
  select(target);
  return true;
}

/**
 * The chip's tooltip, over `area`: for the chip pointed at, or the one
 * selected (the editor's) or focused (a page's).
 */
export function ChipTooltip({
  area,
  explains,
}: {
  area: RefObject<HTMLElement | null>;
  explains: string;
}) {
  const [shown, setShown] = useState<HTMLElement | null>(null);
  const anchor = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let pointed: HTMLElement | null = null;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const marked = new Set<HTMLElement>();
    // The chip selected or focused now, which keeps its ring.
    const current = () => {
      const focused = document.activeElement;
      if (isChip(focused) && el.contains(focused)) return focused;
      const tag = selectedChip();
      return tag && el.contains(tag) ? tag : null;
    };
    const update = () => {
      const chosen = current();
      for (const tag of marked) {
        if (tag !== chosen) tag.removeAttribute("data-selected");
      }
      marked.clear();
      if (chosen) {
        chosen.setAttribute("data-selected", "");
        marked.add(chosen);
      }
      // The tooltip's anchor is set before it's shown, so it opens in place.
      anchor.current = chosen ?? pointed;
      setShown(anchor.current);
    };
    const over = (e: Event) => {
      const tag =
        e.target instanceof Element ? e.target.closest(`[${CHIP}]`) : null;
      if (!isChip(tag) || tag === pointed) return;
      pointed = tag;
      clearTimeout(wait);
      // As the app's other tooltips, after a moment's pointing.
      wait = setTimeout(update, 400);
    };
    const out = (e: Event) => {
      const tag =
        e.target instanceof Element ? e.target.closest(`[${CHIP}]`) : null;
      if (!isChip(tag)) return;
      pointed = null;
      clearTimeout(wait);
      update();
    };
    el.addEventListener("mouseover", over);
    el.addEventListener("mouseout", out);
    el.addEventListener("focusin", update);
    el.addEventListener("focusout", update);
    document.addEventListener("selectionchange", update);
    return () => {
      clearTimeout(wait);
      el.removeEventListener("mouseover", over);
      el.removeEventListener("mouseout", out);
      el.removeEventListener("focusin", update);
      el.removeEventListener("focusout", update);
      document.removeEventListener("selectionchange", update);
      for (const tag of marked) tag.removeAttribute("data-selected");
    };
  }, [area]);

  return (
    <PopoverPrimitive.Root open={shown !== null}>
      <PopoverPrimitive.Anchor virtualRef={anchor} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          role="tooltip"
          side="bottom"
          sideOffset={4}
          // It's read, never used, so the cursor stays where it is.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={() => setShown(null)}
          className={TOOLTIP_CLASS}
        >
          {explains}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
