"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  ImageOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type TouchEvent,
} from "react";
import { DialogError } from "@/components/ui/dialog-error";
import { TYPE } from "@/components/ui/type";
import { useReturnFocus } from "@/components/ui/return-focus";
import { BIGGER, SMALLER, ZoomImage } from "@/components/ui/zoom-image";
import type { FileItem } from "@/lib/messages/media-items";
import type { FileView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import { useMessages, useModel, useNow } from "../context";
import { clockTime, dayName } from "../words";
import { freshAddresses, saveToDevice, useAddresses } from "./addresses";
import { NO_LONGER, NOT_LOADED } from "./words";

// Photos full size over the whole page, whether the chat is on the page or in
// the small window: a message's, or those listed on the chat's page.

/** A finger this far down closes it. */
const CLOSES_PX = 90;

const calm = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** From the middle of the screen to where the photo is in the chat, for growing out of it and back. */
function wayFrom(fileId: string): CSSProperties {
  const tile = document
    .querySelector(`[data-photo="${CSS.escape(fileId)}"]`)
    ?.getBoundingClientRect();
  const way = tile
    ? {
        "translate-x": `${tile.left + tile.width / 2 - window.innerWidth / 2}px`,
        "translate-y": `${tile.top + tile.height / 2 - window.innerHeight / 2}px`,
        scale: String(tile.width / window.innerWidth),
      }
    : { scale: "0.8" };
  return Object.fromEntries(
    Object.entries(way).flatMap(([name, value]) => [
      [`--tw-enter-${name}`, value],
      [`--tw-exit-${name}`, value],
    ]),
  ) as CSSProperties;
}

type Opened = {
  chatId: string;
  /** As they were when it was opened. */
  photos: readonly FileItem[];
  /** Which of them. */
  first: number;
  /** Whether one has gone out of sight since, for photos of messages that may not be loaded. */
  isAway?: (photo: FileItem) => boolean;
  /** Offers to go to a photo's message, for photos opened somewhere else. */
  onShowInChat?: (messageId: string) => void;
};

export function Viewer(opened: Opened) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black duration-[280ms] data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
        className="group/viewer fixed inset-0 z-50 overflow-hidden text-white outline-none data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=closed]:fade-out-0 motion-reduce:animate-none"
      >
        {noteOpener}
        <Photos {...opened} />
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** On its own, because a dialog's contents are there only after the dialog is. */
function Photos({ chatId, photos, first, isAway, onShowInChat }: Opened) {
  const { model, nav, nameOf, timeZone } = useMessages();
  const today = useNow();
  const [k, setK] = useState(first);
  const [big, setBig] = useState(false);
  const [saving, setSaving] = useState(false);
  const photo = photos[k]!;
  const isGoneHere = useModel((state) => {
    const latest = state.rooms[chatId]?.items.find(
      (item) => item.id === photo.messageId,
    );
    return (
      latest?.kind === "message" && (latest.gone !== null || latest.hidden)
    );
  });
  const isGone = isGoneHere || isAway?.(photo) === true;
  const [way, setWay] = useState(() => wayFrom(photo.file.id));
  const track = useRef<HTMLDivElement>(null);
  /** The photo a button is on its way to, past which the scroll is only going. */
  const goal = useRef<number | null>(null);

  // Opened on the one that was tapped.
  useLayoutEffect(() => {
    const el = track.current;
    if (el) el.scrollLeft = first * el.clientWidth;
  }, [first]);

  function show(next: number) {
    setK(next);
    setBig(false);
    setWay(wayFrom(photos[next]!.file.id));
  }
  function go(by: number) {
    const next = k + by;
    if (isGone || !photos[next]) return;
    show(next);
    goal.current = next;
    const el = track.current;
    el?.scrollTo({
      left: next * el.clientWidth,
      behavior: calm() ? "auto" : "smooth",
    });
  }
  // Turning the phone keeps the photo in the middle.
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const sizes = new ResizeObserver(() => {
      el.scrollLeft = k * el.clientWidth;
    });
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [k]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (big) return;
      const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : null;
      if (by === null) return;
      // Or it would scroll a little on its own as well.
      e.preventDefault();
      go(by);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const swipe = useSwipeDown(!big, () => nav.closeSheet());

  return (
    <>
      <div className="absolute inset-x-0 top-0 z-10">
        <div className="flex items-center gap-1.5 bg-linear-to-b from-black/65 to-transparent px-2 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2">
          <DialogPrimitive.Close asChild>
            <Control label="Close">
              <X aria-hidden className="size-5.5" />
            </Control>
          </DialogPrimitive.Close>
          <div className="min-w-0 flex-1">
            <DialogPrimitive.Title className="truncate text-base leading-5 font-semibold">
              {nameOf(photo.from, chatId)}
            </DialogPrimitive.Title>
            <p aria-live="polite" className={cn("opacity-85", TYPE.small)}>
              {photos.length > 1 && `${k + 1} of ${photos.length} · `}
              {onShowInChat && `${dayName(photo.at, today, timeZone)} `}
              {clockTime(photo.at, timeZone)}
            </p>
            {onShowInChat && !isGone && (
              <button
                type="button"
                onClick={() => onShowInChat(photo.messageId)}
                className={cn(
                  "min-h-11 underline underline-offset-3 focus-visible:outline-white",
                  TYPE.small,
                )}
              >
                Show in chat
              </button>
            )}
          </div>
          {!isGone && (
            <>
              <Control
                label={big ? SMALLER : BIGGER}
                onClick={() => setBig(!big)}
              >
                {big ? (
                  <ZoomOut aria-hidden className="size-5.5" />
                ) : (
                  <ZoomIn aria-hidden className="size-5.5" />
                )}
              </Control>
              <Control
                label="Download"
                aria-busy={saving}
                onClick={() => {
                  if (saving) return;
                  setSaving(true);
                  void saveToDevice(model, chatId, photo.file.id).finally(() =>
                    setSaving(false),
                  );
                }}
              >
                <Download aria-hidden className="size-5.5" />
              </Control>
            </>
          )}
        </div>
        {/* On the page's own background, because its colors are made for it. */}
        <DialogError className="mx-2 rounded-md bg-canvas text-fg-default" />
      </div>
      {isGone ? (
        <p
          role="status"
          className={cn(
            "flex size-full flex-col items-center justify-center gap-2 px-6 text-center",
            TYPE.body,
          )}
        >
          <ImageOff aria-hidden className="size-6" />
          {NO_LONGER}
        </p>
      ) : (
        <div
          ref={track}
          // It scrolls, so the keyboard has to reach it.
          tabIndex={photos.length > 1 ? 0 : undefined}
          role="group"
          aria-label="Photos"
          style={way}
          {...swipe}
          // A finger stops it on its way.
          onPointerDown={() => (goal.current = null)}
          onScroll={({ currentTarget: el }) => {
            const at = Math.round(el.scrollLeft / el.clientWidth);
            if (goal.current === at) goal.current = null;
            if (goal.current === null && at !== k && photos[at]) show(at);
          }}
          className={cn(
            "flex size-full snap-x snap-mandatory [scrollbar-width:none] focus-inside ease-[cubic-bezier(0.32,0.72,0,1)] group-data-[state=closed]/viewer:animate-out group-data-[state=closed]/viewer:duration-200 group-data-[state=open]/viewer:animate-in group-data-[state=open]/viewer:duration-[280ms] focus-visible:outline-white motion-reduce:animate-none",
            big
              ? "overflow-hidden"
              : "touch-pan-x overflow-x-auto overflow-y-hidden",
          )}
        >
          {photos.map((one, i) => (
            <div key={one.file.id} className="size-full shrink-0 snap-center">
              <Full
                chatId={chatId}
                file={one.file}
                // The next ones are there before they're gone to.
                near={Math.abs(i - k) <= 1}
                inert={i !== k}
                big={big && i === k}
                onBig={setBig}
              />
            </div>
          ))}
        </div>
      )}
      {!isGone && photos[k - 1] && <Step by={-1} onGo={go} />}
      {!isGone && photos[k + 1] && <Step by={1} onGo={go} />}
    </>
  );
}

function Control({
  label,
  className,
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/15 focus-visible:outline-white",
        className,
      )}
    />
  );
}

/** To the photo before or after, on a computer: a finger swipes. */
function Step({ by, onGo }: { by: -1 | 1; onGo: (by: number) => void }) {
  const Icon = by < 0 ? ChevronLeft : ChevronRight;
  return (
    <Control
      label={by < 0 ? "Previous photo" : "Next photo"}
      onClick={() => onGo(by)}
      className={cn(
        "absolute top-1/2 hidden -translate-y-1/2 bg-black/50 lg:flex",
        by < 0 ? "left-2" : "right-2",
      )}
    >
      <Icon aria-hidden className="size-6" />
    </Control>
  );
}

/** One photo: its small copy at once, and the full one over it. */
function Full({
  chatId,
  file,
  near,
  inert,
  big,
  onBig,
}: {
  chatId: string;
  file: FileView;
  near: boolean;
  inert: boolean;
  big: boolean;
  onBig: (big: boolean) => void;
}) {
  const { model } = useMessages();
  const addresses = useAddresses(chatId, file);
  /** The address that didn't load, and whether a new one has been asked for. */
  const [failed, setFailed] = useState<string | null>(null);
  const url = addresses && model.fileUrl(addresses.full);
  if (!url || failed === url) {
    return (
      <div
        inert={inert}
        className={cn(
          "flex size-full flex-col items-center justify-center gap-2 px-6 text-center",
          TYPE.body,
        )}
      >
        <ImageOff aria-hidden className="size-6" />
        {url ? (
          <button
            type="button"
            className="underline underline-offset-3 focus-visible:outline-white"
            onClick={() => {
              setFailed(null);
              void freshAddresses(model, chatId, file.id);
            }}
          >
            {NOT_LOADED}
          </button>
        ) : (
          NO_LONGER
        )}
      </div>
    );
  }
  const small = addresses.small && model.fileUrl(addresses.small);
  return (
    <ZoomImage
      src={near ? url : (small ?? undefined)}
      // The dialog says whose it is and which. Nobody is asked to describe one.
      alt=""
      width={file.width ?? undefined}
      height={file.height ?? undefined}
      onError={() => {
        if (!near) return;
        setFailed(url);
        // One whose address has ended loads again by itself with a new one.
        if (addresses.until < now().getTime())
          void freshAddresses(model, chatId, file.id);
      }}
      style={
        small
          ? {
              background: `url("${small}") center / contain no-repeat`,
            }
          : undefined
      }
      big={big}
      onBig={onBig}
    />
  );
}

/** A finger going down takes what this is on with it, and far enough closes it. */
function useSwipeDown(enabled: boolean, close: () => void) {
  const from = useRef<{ x: number; y: number } | null>(null);
  const down = useRef(0);
  type Touch = TouchEvent<HTMLElement>;
  const move = ({ currentTarget }: Touch, px: number) => {
    down.current = px;
    currentTarget.style.translate = px ? `0 ${px}px` : "";
  };
  return {
    onTouchStart({ touches }: Touch) {
      const one = touches[0]!;
      from.current =
        enabled && touches.length === 1
          ? { x: one.clientX, y: one.clientY }
          : null;
    },
    onTouchMove(e: Touch) {
      if (!from.current) return;
      const { touches } = e;
      if (touches.length > 1) {
        from.current = null;
        return move(e, 0);
      }
      const x = Math.abs(touches[0]!.clientX - from.current.x);
      const y = touches[0]!.clientY - from.current.y;
      // Going sideways is for the next photo.
      if (!down.current && (x > y || y < 8)) return;
      move(e, Math.max(0, y));
    },
    onTouchEnd(e: Touch) {
      from.current = null;
      if (down.current > CLOSES_PX) close();
      else move(e, 0);
    },
    onTouchCancel(e: Touch) {
      from.current = null;
      move(e, 0);
    },
  };
}
