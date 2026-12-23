"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "./context";
import { inOrder } from "./part";

// What can be done with a message, around the message itself: the reactions
// above it and the list under it. On phones and tablets it lifts out of the
// faded chat. On a computer the chat stays as it is.

/** A press this short after it opened is the end of the one that opened it. */
const SAME_PRESS_MS = 350;
/** Clear of the screen's edges. */
const EDGE = 8;

type At = { chat: ChatView; message: MessageView; mine: boolean };

/** Whether a message has anything to choose. */
export function useHasOptions(at: At | null): boolean {
  const { model, parts, showSheet } = useMessages();
  return (
    at !== null &&
    parts.some((part) => part.options?.({ ...at, model, showSheet }).length)
  );
}

export function MessageOptions({
  at,
  body,
  back,
  onClose,
}: {
  at: At;
  /** The message as it's drawn in the chat. */
  body: RefObject<HTMLElement | null>;
  /** Takes the focus once it closes without anything chosen. */
  back: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { model, parts, showSheet } = useMessages();
  const content = useRef<HTMLDivElement>(null);
  const around = useRef<HTMLDivElement>(null);
  const lifted = useRef<HTMLDivElement>(null);
  const openedAt = useRef(0);
  const chosen = useRef(false);
  const options = inOrder(
    parts.map((part) => part.options?.({ ...at, model, showSheet })),
  );

  useLayoutEffect(() => {
    openedAt.current = Date.now();
    const from = body.current!;
    const [box, copy] = [around.current!, from.cloneNode(true) as HTMLElement];
    lifted.current!.replaceChildren(copy);
    const place = () => {
      const now = from.getBoundingClientRect();
      const { innerWidth: wide, innerHeight: tall } = window;
      lifted.current!.style.width = `${now.width}px`;
      lifted.current!.style.height = `${now.height}px`;
      if (at.mine) box.style.right = `${Math.max(EDGE, wide - now.right)}px`;
      else {
        const most = wide - box.offsetWidth - EDGE;
        box.style.left = `${Math.max(EDGE, Math.min(now.left, most))}px`;
      }
      const top = now.top - lifted.current!.offsetTop;
      const lowest = tall - box.offsetHeight - EDGE;
      box.style.top = `${Math.max(EDGE, Math.min(top, lowest))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [body, at.mine]);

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
          aria-label="Message options"
          aria-describedby={undefined}
          className="fixed inset-0 z-40 outline-none"
          onKeyDown={move}
          onClick={(e) => {
            const outside = !(e.target as Element).closest("button");
            if (outside && Date.now() - openedAt.current > SAME_PRESS_MS)
              onClose();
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
          <div
            ref={around}
            className={cn(
              "absolute flex max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] flex-col gap-2.5",
              at.mine ? "items-end" : "items-start",
            )}
          >
            {parts.map(
              ({ AboveOptions }, i) =>
                AboveOptions && <AboveOptions key={i} {...at} close={close} />,
            )}
            <div
              ref={lifted}
              inert
              className="min-h-0 max-w-full shrink overflow-hidden pointer-fine:invisible [&>*]:max-w-full"
            />
            <div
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
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
