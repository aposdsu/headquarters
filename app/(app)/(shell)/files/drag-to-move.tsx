"use client";

import { Folder, GripVertical } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ManagedItem } from "./file-actions";
import { KindIcon } from "./kind-icon";

// Moving a file or folder by dragging its handle with a mouse, on desktop. A
// chip follows the pointer, and whatever it can be dropped on lights up: a
// folder, the way back or a step of the breadcrumb path. Those carry the
// folder's id in `data-drop` ("" is the top level); the way back, which the
// page's header draws, carries `data-way-back` and leads to `parentId`.
// "Move to…" in the "…" menu does the same for touch and the keyboard.

type Drag = { item: ManagedItem; x: number; y: number; allowed: boolean };

// Within this many pixels of the window's top or bottom, the page scrolls.
const EDGE = 48;
const PIXELS_PER_MS = 0.8;

/** What lights up while something can be dropped on it. */
export const DROP_TARGET =
  "data-[drop-over]:bg-accent-muted data-[drop-over]:outline data-[drop-over]:-outline-offset-1 data-[drop-over]:outline-accent-emphasis";

export function useDragToMove({
  parentId,
  canGo,
  onDrop,
}: {
  /** The folder the way back leads to; null is the top level. */
  parentId: string | null;
  canGo: (item: ManagedItem, to: string | null) => boolean;
  onDrop: (item: ManagedItem, to: string | null) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const over = useRef<{ element: HTMLElement; to: string | null } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function light(next: typeof over.current) {
    if (over.current?.element !== next?.element) {
      over.current?.element.removeAttribute("data-drop-over");
      next?.element.setAttribute("data-drop-over", "");
    }
    over.current = next;
  }

  /** The place under the pointer, whether or not the item can go there. */
  function placeAt(x: number, y: number) {
    for (const el of document.elementsFromPoint(x, y)) {
      const element = el.closest<HTMLElement>("[data-drop], [data-way-back]");
      if (!element) continue;
      const to =
        element.dataset.drop === undefined
          ? parentId
          : element.dataset.drop || null;
      return { element, to };
    }
    return null;
  }

  function start(e: ReactPointerEvent, item: ManagedItem) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    e.preventDefault();
    stop.current?.();

    let pointer: { x: number; y: number } | null = null;
    const show = ({ x, y }: { x: number; y: number }) => {
      const place = placeAt(x, y);
      const allowed = place !== null && canGo(item, place.to);
      light(allowed ? place : null);
      setDrag({
        item,
        x,
        y,
        // Over nothing at all is no refusal, just nowhere to drop yet.
        allowed: allowed || place === null,
      });
    };
    const move = (at: PointerEvent) => {
      pointer = { x: at.clientX, y: at.clientY };
      show(pointer);
    };
    // Brings a folder further up or down a long list under the pointer.
    let last = performance.now();
    const scroll = (time: number) => {
      const by = Math.max(0, time - last) * PIXELS_PER_MS;
      last = time;
      frame = requestAnimationFrame(scroll);
      if (!pointer) return;
      const from = window.scrollY;
      if (pointer.y < EDGE) window.scrollBy({ top: -by, behavior: "instant" });
      else if (pointer.y > window.innerHeight - EDGE)
        window.scrollBy({ top: by, behavior: "instant" });
      if (window.scrollY !== from) show(pointer);
    };
    let frame = requestAnimationFrame(scroll);
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      light(null);
      setDrag(null);
    };
    const drop = () => {
      const target = over.current;
      end();
      if (target) onDrop(item, target.to);
    };
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  }

  return {
    start,
    draggedId: drag?.item.id ?? null,
    chip: drag && <DragChip drag={drag} />,
  };
}

function DragChip({ drag: { item, x, y, allowed } }: { drag: Drag }) {
  return createPortal(
    // Covers the page, so nothing under it changes the cursor or shows a hover.
    <div
      aria-hidden
      className={cn(
        "fixed inset-0 z-50",
        allowed ? "cursor-grabbing" : "cursor-not-allowed",
      )}
    >
      <span
        style={{ left: x + 12, top: y + 12 }}
        className={cn(
          "absolute flex max-w-60 items-center gap-2 rounded-md border border-border-default bg-canvas px-2 py-1 font-semibold text-fg-default shadow-overlay",
          TYPE.small,
          "font-semibold",
        )}
      >
        {item.type === "folder" ? (
          <Folder className="size-4 shrink-0 text-fg-muted" />
        ) : (
          <KindIcon kind={item.kind} className="size-4 shrink-0" />
        )}
        <span className="truncate">{item.name}</span>
      </span>
    </div>,
    document.body,
  );
}

/** The grip a row or tile is dragged by. The keyboard's way is "Move to…". */
export function DragHandle({
  item,
  onStart,
  className,
}: {
  item: ManagedItem;
  onStart: (e: ReactPointerEvent, item: ManagedItem) => void;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      onPointerDown={(e) => onStart(e, item)}
      className={cn(
        "flex cursor-grab touch-none items-center justify-center text-fg-muted",
        className,
      )}
    >
      <GripVertical className="size-4" />
    </span>
  );
}
