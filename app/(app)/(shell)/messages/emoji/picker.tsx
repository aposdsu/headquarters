"use client";

import {
  EmojiPicker,
  useActiveEmoji,
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  type EmojiPickerListRowProps,
  type SkinTone,
} from "frimousse";
import { Search } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { fieldClass, fieldTap } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { keepSkinTone, readSkinTone } from "@/lib/messages/skin-tone";
import { cn } from "@/lib/utils";
import { inTime } from "../event-cards/store";
import { LIST, loadEmoji } from "./list";
import { LoadingEmoji } from "./loading";

// Every emoji, with a search. It's loaded only when the picker first opens
// (choose.tsx), so nothing else may import this file.

/** How wide a finger needs each to be. */
const CELL_PX = 44;

const TONES: readonly SkinTone[] = [
  "none",
  "light",
  "medium-light",
  "medium",
  "medium-dark",
  "dark",
];

function keptTone(): SkinTone {
  try {
    const kept = readSkinTone(localStorage);
    return TONES.find((tone) => tone === kept) ?? "none";
  } catch {
    // Storage is turned off.
    return "none";
  }
}

export type PickerProps = {
  onChoose: (emoji: string) => void;
  onFailed: () => void;
  /** Between the search and the emoji. */
  children?: ReactNode;
};

export function Picker({ onChoose, onFailed, children }: PickerProps) {
  const [tone] = useState(keptTone);
  const viewport = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(8);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const fit = () => {
      setColumns(Math.max(1, Math.floor(el.clientWidth / CELL_PX)));
      // Laid out again, the list goes back to its first emoji.
      noteMovedBy("back");
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <EmojiPicker.Root
      emojibaseUrl={LIST}
      resolveEmojiData={(locale, options) => {
        const late = inTime();
        return Promise.race([
          loadEmoji(locale, options),
          new Promise<never>((_, stop) =>
            late.addEventListener("abort", () => stop(late.reason)),
          ),
        ]).catch((error: unknown) => {
          // Closed before it came.
          if (!options?.signal?.aborted) onFailed();
          throw error;
        });
      }}
      columns={columns}
      skinTone={tone}
      onEmojiSelect={({ emoji }) => onChoose(emoji)}
      onPointerMove={noteMouse}
      onKeyDown={({ key }) => {
        // Words typed in the search go back to the first emoji.
        noteMovedBy(
          key === "ArrowDown" || key === "ArrowRight" ? "on" : "back",
        );
        if (key.startsWith("Arrow")) backToActive(viewport.current!);
      }}
      className="flex min-h-0 flex-col"
    >
      <div className="mb-2 flex items-center gap-1">
        <label className={cn(fieldTap, "min-w-0 flex-1")}>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
          />
          <EmojiPicker.Search
            aria-label="Search emoji"
            placeholder="Search emoji"
            // On a phone or tablet the keyboard would cover the emoji.
            autoFocus={!window.matchMedia("(pointer: coarse)").matches}
            className={cn(
              fieldClass(),
              "pl-9 placeholder-shown:[&::-webkit-search-cancel-button]:hidden",
            )}
          />
        </label>
        <SkinToneButton />
      </div>
      {children}
      <FollowKeys viewport={viewport} />
      <EmojiPicker.Viewport
        ref={viewport}
        // It scrolls, so the keyboard can reach it.
        tabIndex={0}
        // Focus takes the list to its top, so a press on a kind's name or a
        // gap leaves it be. One on the list itself may be on its scroll bar.
        onMouseDown={(e) => e.target !== e.currentTarget && e.preventDefault()}
        className="h-88 min-h-0 focus-inside"
      >
        <EmojiPicker.Loading className="block">
          <LoadingEmoji />
        </EmojiPicker.Loading>
        <EmojiPicker.Empty
          role="status"
          className="block py-6 text-center text-fg-muted"
        >
          {({ search }) => `No emoji match "${search}".`}
        </EmojiPicker.Empty>
        <EmojiPicker.List
          aria-label="Emoji"
          components={{ CategoryHeader, Row, Emoji }}
        />
      </EmojiPicker.Viewport>
    </EmojiPicker.Root>
  );
}

/**
 * Goes through the tones, one at each press. A stand-in: the design gives this
 * button no look, place or words.
 */
function SkinToneButton() {
  return (
    <EmojiPicker.SkinTone emoji="✋">
      {({ skinTone, setSkinTone, skinToneVariations: tones }) => {
        const at = tones.findIndex((one) => one.skinTone === skinTone);
        const next = tones[(at + 1) % tones.length]!;
        return (
          <button
            type="button"
            aria-label={`Skin tone: ${skinTone}`}
            aria-live="polite"
            onClick={() => {
              noteMovedBy("back");
              setSkinTone(next.skinTone);
              try {
                keepSkinTone(localStorage, next.skinTone);
              } catch {
                // Storage is full or turned off: it lasts until this closes.
              }
            }}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-xl leading-none hover:bg-control-hover"
          >
            {tones[at]?.emoji}
          </button>
        );
      }}
    </EmojiPicker.SkinTone>
  );
}

/** The kinds, by the list's own names for them. The design has none. */
function CategoryHeader({
  category,
  ...props
}: EmojiPickerListCategoryHeaderProps) {
  return (
    <div
      {...props}
      className={cn("bg-canvas py-1.5 text-fg-muted", TYPE.label)}
    >
      {category.label}
    </div>
  );
}

/** The picker numbers rows and columns from 0. Screen readers count from 1. */
const fromOne = (index: number | undefined) =>
  index === undefined ? undefined : index + 1;

function Row(props: EmojiPickerListRowProps) {
  return <div {...props} aria-rowindex={fromOne(props["aria-rowindex"])} />;
}

/** What last moved to another emoji: the mouse, or a key to one before or after. */
let movedBy: "mouse" | "back" | "on" = "back";
const noteMovedBy = (by: typeof movedBy) => {
  movedBy = by;
};

/** Where the list was scrolled to when the active emoji was last followed. */
let followedTo = 0;

const activeIn = (viewport: HTMLElement) =>
  viewport.querySelector("[data-active]");

/**
 * Undoes scrolling away from the active emoji. A key moves on from that emoji,
 * and from here its row could lie in either direction.
 */
function backToActive(viewport: HTMLElement) {
  if (!activeIn(viewport)) viewport.scrollTop = followedTo;
}

/**
 * Keeps the emoji the keys are on in view. The picker scrolls only to a row
 * that's drawn, and a key held down gets past those, so this goes on until the
 * row is there, or the list ends.
 */
function FollowKeys({ viewport }: { viewport: RefObject<HTMLElement | null> }) {
  const active = useActiveEmoji();
  useEffect(() => {
    const el = viewport.current;
    if (!active || !el) return;
    followedTo = el.scrollTop;
    if (movedBy === "mouse") return;
    let frame = 0;
    const follow = () => {
      const row = activeIn(el);
      const before = el.scrollTop;
      if (row) row.scrollIntoView({ block: "nearest" });
      else el.scrollTop += movedBy === "on" ? CELL_PX : -CELL_PX;
      followedTo = el.scrollTop;
      if (!row && followedTo !== before) frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [active, viewport]);
  return null;
}

/** Where the mouse last moved to. */
let mouse: { x: number; y: number } | null = null;
const noteMouse = ({ screenX: x, screenY: y }: PointerEvent) => {
  mouse = { x, y };
};
/**
 * Whether the mouse went over an emoji, and not the emoji under the mouse. As
 * the arrow keys scroll the list, one that lies still would take their place.
 */
function hasMoved(e: PointerEvent) {
  if (!mouse) noteMouse(e);
  return mouse?.x !== e.screenX || mouse.y !== e.screenY;
}

function Emoji({ emoji, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      type="button"
      {...props}
      role="gridcell"
      onPointerEnter={(e) => {
        if (!hasMoved(e)) return;
        noteMovedBy("mouse");
        props.onPointerEnter?.(e);
      }}
      onPointerLeave={(e) => hasMoved(e) && props.onPointerLeave?.(e)}
      aria-colindex={fromOne(props["aria-colindex"])}
      // Clear of the kind's name, which stays at the top.
      className="flex h-11 w-[calc(100%/var(--frimousse-list-columns))] shrink-0 scroll-mt-8 items-center justify-center rounded-[0.5rem] text-[1.625rem] leading-none hover:bg-control-hover data-active:bg-control-hover"
    >
      {emoji.emoji}
    </button>
  );
}
