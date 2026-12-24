"use client";

import {
  EmojiPicker,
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
    const fit = () =>
      setColumns(Math.max(1, Math.floor(el.clientWidth / CELL_PX)));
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
      <EmojiPicker.Viewport
        ref={viewport}
        // It scrolls, so the keyboard can reach it.
        tabIndex={0}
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
  const button = useRef<HTMLButtonElement>(null);
  // The picker finds the row to scroll to by the number it gave it.
  useEffect(() => {
    const el = button.current!;
    if (emoji.isActive && !el.matches(":hover"))
      el.scrollIntoView({ block: "nearest" });
  }, [emoji.isActive]);
  return (
    <button
      type="button"
      {...props}
      role="gridcell"
      ref={button}
      onPointerEnter={(e) => hasMoved(e) && props.onPointerEnter?.(e)}
      onPointerLeave={(e) => hasMoved(e) && props.onPointerLeave?.(e)}
      aria-colindex={fromOne(props["aria-colindex"])}
      // Clear of the kind's name, which stays at the top.
      className="flex h-11 w-[calc(100%/var(--frimousse-list-columns))] shrink-0 scroll-mt-8 items-center justify-center rounded-[0.5rem] text-[1.625rem] leading-none hover:bg-control-hover data-active:bg-control-hover"
    >
      {emoji.emoji}
    </button>
  );
}
