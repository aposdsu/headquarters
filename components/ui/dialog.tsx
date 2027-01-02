"use client";

import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  createContext,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { buttonClass } from "@/components/ui/button";
import { isDialogChanged } from "@/components/signed-out/fields";
import { askOnBack } from "@/lib/leaving-page";
import { useVisualViewportRoom } from "@/lib/use-visual-viewport-room";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { ButtonGroup, plainCancel, type ButtonWeight } from "./button-group";
import { DialogError, KEEPS_ERROR } from "./dialog-error";
import { useReturnFocus } from "./return-focus";

// shadcn/ui's Dialog: a sheet from
// the bottom on phones (12px top corners, a grab handle, at most 90% tall),
// and a centred 480px dialog on tablet and desktop. `--toast-room` is what a
// toast showing with it takes (toast-room.ts).

/** On a field whose open list Escape closes before the dialog it's in. */
export const ESCAPE_CLOSES_LIST = { "data-escape-closes-list": "" };
const OPEN_LIST = "[data-escape-closes-list]";

/** The box dialogs open inside, from its bottom edge, rather than over the page. */
const Inside = createContext<HTMLElement | null>(null);
export const DialogsInside = Inside.Provider;

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  title,
  description,
  footer,
  footerWeight,
  children,
  className,
  hideX = false,
  bodyClassName,
  changed,
  discardBehind,
  onCloseAutoFocus: own,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> & {
  title: string;
  /** Leaves out the corner X, for a dialog whose one button is "Close". */
  hideX?: boolean;
  /** For a body that ends in its own pinned buttons, say. */
  bodyClassName?: string;
  description?: ReactNode;
  /** The buttons; null for a sheet the x closes. */
  footer: ReactNode;
  /** How the footer's buttons share the width on phones (see ButtonGroup). */
  footerWeight?: ButtonWeight;
  /**
   * Something in it isn't saved, so Escape, the x and the backdrop ask before
   * they close it. Its own Cancel (`DialogClose`) doesn't. Left out, the dialog
   * sees for itself whether what's typed or chosen in it differs from how it
   * opened. Give it for what isn't a field, such as a list of people picked, or
   * for a form that goes away for an "Are you sure?" and comes back. Give false
   * for a dialog that applies each choice at once or has nothing to save.
   */
  changed?: boolean;
  /**
   * For an "Are you sure?" in place of a form with unsaved changes: closes the
   * form too. Closing the question brings the form back, so only Back, which
   * would leave the page, asks.
   */
  discardBehind?: () => void;
}) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus(own);
  const [asking, setAsking] = useState(false);
  const id = useId();
  const inside = use(Inside);
  useVisualViewportRoom(!inside);
  const content = useRef<HTMLDivElement>(null);
  /** The control last used, to go back to after "Keep editing". */
  const lastUsed = useRef<HTMLElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  /** The link pressed in it, to follow after "Discard". */
  const leaving = useRef<HTMLAnchorElement>(null);

  function keepEditing() {
    // Shown again first: something hidden can't take focus.
    flushSync(() => setAsking(false));
    leaving.current = null;
    const back = lastUsed.current?.isConnected ? lastUsed : content;
    back.current?.focus();
  }

  /** On the way to closing: asks instead, or takes the question away. */
  function onClosing(e: { defaultPrevented: boolean; preventDefault(): void }) {
    const dialog = content.current;
    if (e.defaultPrevented || !dialog) return;
    if (asking) {
      e.preventDefault();
      keepEditing();
      return;
    }
    if (!hasUnsaved(dialog)) return;
    e.preventDefault();
    setAsking(true);
  }

  function hasUnsaved(dialog: HTMLElement) {
    return !isSaving(dialog) && (changed ?? isDialogChanged(dialog));
  }

  useBack(
    content,
    (dialog) =>
      asking || hasUnsaved(dialog) || (!!discardBehind && !isSaving(dialog)),
    () => setAsking(true),
  );

  /** A link to another page takes the dialog away too. */
  function onLink(e: MouseEvent<HTMLElement>) {
    const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link === leaving.current) return;
    if (!e.currentTarget.contains(link)) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    onClosing(e);
    if (!e.defaultPrevented) return;
    e.stopPropagation();
    leaving.current = link;
  }
  return (
    <DialogPrimitive.Portal container={inside}>
      <DialogPrimitive.Overlay
        // A press here leaves focus where the dialog puts it.
        onMouseDown={(e) => e.preventDefault()}
        className={cn(
          "fixed inset-0 z-50 motion-coming-and-going bg-backdrop data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
          inside && "absolute",
        )}
      />
      <DialogPrimitive.Content
        ref={content}
        {...(description || asking ? {} : { "aria-describedby": undefined })}
        className={cn(
          "fixed inset-x-0 bottom-(--keyboard-inset,0px) z-50 flex max-h-[min(90dvh,calc(var(--visual-viewport-height,100dvh)-var(--toast-room,0px)))] motion-coming-and-going flex-col overflow-y-auto rounded-t-lg border border-border-default bg-canvas pb-[env(safe-area-inset-bottom)] text-[0.9375rem] leading-5.5 shadow-overlay data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom",
          !inside &&
            "md:inset-x-auto md:top-[calc(50%-var(--toast-room,0px)/2)] md:bottom-auto md:left-1/2 md:max-h-[min(90dvh,calc(100dvh-var(--toast-room,0px)-8px))] md:w-[min(480px,calc(100vw-48px))] md:-translate-x-1/2 md:-translate-y-1/2 md:overflow-visible md:rounded-lg md:pb-0 md:data-[state=closed]:slide-out-to-bottom-2 md:data-[state=open]:slide-in-from-bottom-2 lg:left-1/2 lg:w-[480px] lg:text-sm lg:leading-5",
          !asking && className,
          inside &&
            "absolute max-h-[90%] md:max-h-[90%] lg:text-sm lg:leading-5",
        )}
        // A sheet that was open over it hands focus back to the dialog.
        onFocus={(e) => {
          if (e.target === content.current) keep.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus(e);
          setAsking(false);
          leaving.current = null;
        }}
        // Radix hears Escape before the field does, so without this it would
        // close the dialog while the field's list is still open.
        onEscapeKeyDown={(e) => {
          onEscapeKeyDown?.(e);
          const at = e.target;
          if (at instanceof Element && at.matches(OPEN_LIST))
            e.preventDefault();
          onClosing(e);
        }}
        onInteractOutside={(e) => {
          onInteractOutside?.(e);
          onClosing(e);
        }}
        {...props}
      >
        {noteOpener}
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-8 shrink-0 rounded-full bg-border-default md:hidden"
        />
        <div className="flex items-start justify-between gap-2 p-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-base leading-6 font-semibold">
              {asking ? (
                <span id={`${id}-question`}>Discard changes?</span>
              ) : (
                title
              )}
            </DialogPrimitive.Title>
            {(description || asking) && (
              <DialogPrimitive.Description className="mt-1">
                {asking ? (
                  <span id={`${id}-loss`}>
                    Your changes won&apos;t be saved.
                  </span>
                ) : (
                  description
                )}
              </DialogPrimitive.Description>
            )}
          </div>
          {!hideX && !asking && (
            <DialogPrimitive.Close
              {...KEEPS_ERROR}
              aria-label="Close"
              onClick={onClosing}
              className={buttonClass(
                "invisible",
                "icon",
                "-m-0.5 text-fg-muted md:-m-1",
              )}
            >
              <X aria-hidden className="size-4" />
            </DialogPrimitive.Close>
          )}
        </div>
        {/* Outside what's hidden while it asks: an error can come up then too. */}
        <DialogError className="shrink-0 px-4 pb-4" />
        {/* Hidden, not taken away, while it asks: what was typed is kept. */}
        <div
          className={asking ? "hidden" : "contents"}
          onClickCapture={onLink}
          onFocusCapture={(e) => {
            if (e.currentTarget.contains(e.target)) lastUsed.current = e.target;
          }}
        >
          {children && (
            <div
              className={cn(
                "px-4 pb-4",
                // The footer is part of what scrolls on phones, so the body
                // only scrolls by itself where the footer stays put. A body
                // laid out as a column (a picker with a list that scrolls
                // inside it) fills the sheet's height and keeps scrolling by
                // itself, with the footer under it, never over it.
                footer && !COLUMN.test(bodyClassName ?? "")
                  ? "md:min-h-0 md:flex-1 md:overflow-y-auto"
                  : "min-h-0 flex-1 overflow-y-auto",
                bodyClassName,
              )}
            >
              {children}
            </div>
          )}
          {footer && (
            <DialogFooter weight={footerWeight}>
              {plainCancel(footer)}
            </DialogFooter>
          )}
        </div>
        {asking && (
          // Named by the question: a screen reader doesn't read out words that
          // change in a dialog already open, only what focus moves into.
          <DialogFooter
            weight="equal"
            {...KEEPS_ERROR}
            role="group"
            aria-labelledby={`${id}-question`}
            aria-describedby={`${id}-loss`}
          >
            <Button ref={keep} autoFocus onClick={keepEditing}>
              Keep editing
            </Button>
            <DialogPrimitive.Close asChild>
              <Button
                variant="danger"
                onClick={() => {
                  leaving.current?.click();
                  discardBehind?.();
                }}
              >
                Discard
              </Button>
            </DialogPrimitive.Close>
          </DialogFooter>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

const COLUMN = /(^|\s)flex-col(\s|$)/;

/** While it saves, the dialog's own rule says whether it can close. */
const isSaving = (dialog: HTMLElement) =>
  !!dialog.querySelector("button[aria-busy=true]");

/**
 * Calls `ask` in place of the browser's Back while `wouldLose` says leaving the
 * page would lose something, once what's open over the dialog has closed. It's
 * one press for both, because browsers let a page stop Back only once for each
 * click or key press. One that doesn't let a page stop it leaves the page.
 */
function useBack(
  content: RefObject<HTMLElement | null>,
  wouldLose: (dialog: HTMLElement) => boolean,
  ask: () => void,
) {
  const latest = useRef({ wouldLose, ask });
  useEffect(() => {
    latest.current = { wouldLose, ask };
  });
  useEffect(() => {
    const back = (e: Event) => {
      const dialog = content.current;
      // Fading out, it's closed already.
      if (dialog?.dataset.state !== "open") return;
      if (!latest.current.wouldLose(dialog)) return;
      e.preventDefault();
      // A picker's sheet, a menu, or a list open in one of its fields.
      const at = document.activeElement;
      const top = at?.closest("[role=dialog], [role=menu], [role=listbox]");
      if (at?.matches(OPEN_LIST) || (top && !dialog.contains(top))) {
        at?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
      }
      latest.current.ask();
    };
    return askOnBack("dialog", back);
  }, [content]);
}

function DialogFooter({
  className,
  ...props
}: ComponentProps<typeof ButtonGroup>) {
  return (
    <ButtonGroup
      {...props}
      className={cn("border-t border-border-default p-4", className)}
    />
  );
}
