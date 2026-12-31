"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useParts, useTools } from "./context";
import { inOrder, type ScreenPart, type Tools } from "./part";

// What can be done with a message, around the message itself: the reactions
// above it and the list under it. On phones and tablets it lifts out of the
// faded chat. On a computer the chat stays as it is.

/** Clear of the screen's edges. */
const EDGE = 8;

/** The id of what holds a menu with this one, and the reactions over it. */
const aroundOf = (menuId: string) => `${menuId}-around`;

type At = { chat: ChatView; message: MessageView; mine: boolean };

const optionsOf = (parts: readonly ScreenPart[], at: At, tools: Tools) =>
  inOrder(
    parts.map((part) =>
      (at.message.gone ? part.goneOptions : part.options)?.({
        ...at,
        ...tools,
      }),
    ),
  );

/** A finger held this long opens the options, unless it moves this far. */
export const HOLD_MS = 450;
const STILL_PX = 10;
/** Two taps this close together are one double tap. */
const DOUBLE_MS = 300;

/** Links and buttons in a message do their own thing when they're tapped. */
const isControl = (target: EventTarget) =>
  (target as Element).closest("a, button") !== null;
/**
 * A link has a menu of its own when it's held. Nothing else does, and a finger
 * on the words is given to a reaction just under them, so a held button counts.
 */
const isLink = (target: EventTarget) =>
  (target as Element).closest("a") !== null;

/** Every way a message opens its options, and what a tap on it does. */
export function useMessageOptions(
  at: At | null,
  {
    body,
    more,
    onTap,
  }: {
    /** The message as it's drawn. */
    body: RefObject<HTMLElement | null>;
    /** Its "…" button, which takes the focus back after a right-click. */
    more: RefObject<HTMLButtonElement | null>;
    /** One tap, on a phone or tablet. */
    onTap: () => void;
  },
) {
  const tools = useTools();
  const parts = useParts();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const opener = useRef<HTMLElement>(null);
  const held = useRef<{ x: number; y: number; timer: number } | null>(null);
  /** This press opened the options, so letting go of it does nothing more. */
  const opened = useRef(false);
  /** The last tap on the message, unless it was the second of a double tap. */
  const tapped = useRef<{ time: number; x: number; y: number } | null>(null);
  const has = at !== null && optionsOf(parts, at, tools).length > 0;

  function openFrom(from: HTMLElement | null) {
    opener.current = from;
    setOpen(true);
  }
  function letGo() {
    if (held.current) clearTimeout(held.current.timer);
    held.current = null;
  }
  const isSecond = (e: MouseEvent) =>
    tapped.current !== null && e.timeStamp - tapped.current.time < DOUBLE_MS;
  function tap(e: MouseEvent) {
    const twice = isSecond(e);
    tapped.current = twice
      ? null
      : { time: e.timeStamp, x: e.clientX, y: e.clientY };
    if (twice && at && !at.message.gone)
      for (const part of parts) part.onDoubleTap?.({ ...at, ...tools });
    onTap();
  }
  /**
   * The first tap adds a line under the message, which can bring its Options
   * button under the finger. A second tap in the same place is still the
   * message's; one that went to the button is the button's.
   */
  function isMovedUnder(e: MouseEvent) {
    const from = tapped.current;
    if (!from || !isControl(e.target) || !isSecond(e)) return false;
    return Math.hypot(e.clientX - from.x, e.clientY - from.y) <= STILL_PX;
  }
  return {
    has,
    row: {
      onClickCapture(e: MouseEvent) {
        const isMoved = isMovedUnder(e);
        if (!opened.current && !isMoved) return;
        opened.current = false;
        e.preventDefault();
        e.stopPropagation();
        if (isMoved) tap(e);
      },
      onClick(e: MouseEvent) {
        if (isControl(e.target)) return;
        if (!window.matchMedia("(pointer: coarse)").matches) return;
        tap(e);
      },
      onPointerDown(e: PointerEvent) {
        letGo();
        opened.current = false;
        if (e.pointerType === "mouse" || !has || isLink(e.target)) return;
        const timer = window.setTimeout(() => {
          held.current = null;
          opened.current = true;
          openFrom(null);
        }, HOLD_MS);
        held.current = { x: e.clientX, y: e.clientY, timer };
      },
      onPointerMove(e: PointerEvent) {
        const from = held.current;
        if (!from) return;
        const far = Math.hypot(e.clientX - from.x, e.clientY - from.y);
        if (far > STILL_PX) letGo();
      },
      onPointerUp: letGo,
      onPointerCancel: letGo,
      onContextMenu(e: MouseEvent) {
        // A link's own menu opens it in a new tab.
        if (!has || isLink(e.target)) return;
        e.preventDefault();
        letGo();
        openFrom(more.current);
      },
    },
    button: {
      "aria-haspopup": "dialog",
      "aria-expanded": open,
      // Also while it's closed: a dialog that one of the options or reactions
      // opens finds the button by this, to give the focus back to once it closes.
      "aria-controls": `${menuId} ${aroundOf(menuId)}`,
      onClick: (e: MouseEvent<HTMLElement>) => openFrom(e.currentTarget),
    } as const,
    view: open && at && (
      <MessageOptions
        id={menuId}
        at={at}
        body={body}
        back={opener}
        onClose={() => {
          opened.current = false;
          setOpen(false);
        }}
      />
    ),
  };
}

function MessageOptions({
  id,
  at,
  body,
  back,
  onClose,
}: {
  /** The menu's, which the buttons that open it name. */
  id: string;
  at: At;
  /** The message as it's drawn in the chat. */
  body: RefObject<HTMLElement | null>;
  /** Takes the focus once it closes without anything chosen. */
  back: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const tools = useTools();
  const parts = useParts();
  const content = useRef<HTMLDivElement>(null);
  /** A press began since it opened: the end of the one that opened it does nothing. */
  const pressed = useRef(false);
  const chosen = useRef(false);
  const options = optionsOf(parts, at, tools);

  function close() {
    chosen.current = true;
    onClose();
  }

  /** Every arrow goes through the reactions and the list as one. */
  function move(e: KeyboardEvent) {
    const all = [
      ...content.current!.querySelectorAll<HTMLElement>("button:enabled"),
    ];
    const now = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: now + 1,
      ArrowRight: now + 1,
      ArrowUp: now - 1,
      ArrowLeft: now - 1,
      Home: 0,
      End: all.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all.at(to % all.length)?.focus();
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 animate-in bg-canvas/90 duration-150 fade-in-0 motion-reduce:animate-none pointer-fine:bg-transparent" />
        <DialogPrimitive.Content
          ref={content}
          id={aroundOf(id)}
          aria-label="Message options"
          aria-describedby={undefined}
          className="fixed inset-0 z-40 outline-none"
          onKeyDown={move}
          onPointerDownCapture={() => {
            pressed.current = true;
          }}
          onClickCapture={(e) => {
            // The finger that opened it lets go over whatever is under it now,
            // which can be an option. A click from the keyboard has no detail.
            if (pressed.current || e.detail === 0) return;
            pressed.current = true;
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            if (!(e.target as Element).closest("button")) onClose();
          }}
          onContextMenu={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current
              ?.querySelector<HTMLElement>('[role="menuitem"]')
              ?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // What was chosen puts the focus where it belongs.
            if (!chosen.current) back.current?.focus({ preventScroll: true });
          }}
        >
          <DialogPrimitive.Title className="sr-only">
            Message options
          </DialogPrimitive.Title>
          <Around
            body={body}
            mine={at.mine}
            above={parts.map(
              ({ AboveOptions }, i) =>
                AboveOptions &&
                !at.message.gone && (
                  <AboveOptions key={i} {...at} close={close} />
                ),
            )}
          >
            <div
              id={id}
              role="menu"
              aria-label="Message options"
              className="max-h-full w-56 max-w-full shrink-0 animate-in overflow-y-auto rounded-xl border border-border-default bg-popover p-1.5 text-popover-foreground shadow-overlay duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] fade-in-0 zoom-in-95 motion-reduce:animate-none"
            >
              {options.map(({ label, icon: Icon, danger, choose }) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    choose();
                  }}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-[0.625rem] px-3 text-left text-base focus-inside hover:bg-control-hover",
                    danger && "text-danger-fg",
                  )}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-4.5 shrink-0",
                      !danger && "text-fg-muted",
                    )}
                  />
                  {label}
                </button>
              ))}
            </div>
          </Around>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * The message where it is in the chat, or as near as fits, with what goes above
 * and under it. It's drawn only once it's on the page, so it can be measured.
 */
function Around({
  body,
  mine,
  above,
  children,
}: {
  body: RefObject<HTMLElement | null>;
  mine: boolean;
  above: ReactNode;
  children: ReactNode;
}) {
  const around = useRef<HTMLDivElement>(null);
  const lifted = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const from = body.current;
    const [box, copy] = [around.current!, lifted.current!];
    if (!from) return;
    copy.replaceChildren(from.cloneNode(true));
    const place = () => {
      const now = from.getBoundingClientRect();
      const { innerWidth: wide, innerHeight: tall } = window;
      copy.style.width = `${now.width}px`;
      copy.style.height = `${now.height}px`;
      if (mine) box.style.right = `${Math.max(EDGE, wide - now.right)}px`;
      else {
        const most = wide - box.offsetWidth - EDGE;
        box.style.left = `${Math.max(EDGE, Math.min(now.left, most))}px`;
      }
      const top = now.top - copy.offsetTop;
      const lowest = tall - box.offsetHeight - EDGE;
      // A toast still showing makes itself room after this has run.
      box.style.top = `max(${EDGE}px, min(${top}px, ${lowest}px - var(--toast-room, 0px)))`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [body, mine]);

  return (
    <div
      ref={around}
      className={cn(
        "absolute flex max-h-[calc(100dvh-1rem-var(--toast-room,0px))] max-w-[calc(100vw-1rem)] flex-col gap-2.5",
        mine ? "items-end" : "items-start",
      )}
    >
      {above}
      <div
        ref={lifted}
        inert
        className="min-h-0 max-w-full shrink overflow-hidden pointer-fine:invisible [&>*]:max-w-full"
      />
      {children}
    </div>
  );
}
