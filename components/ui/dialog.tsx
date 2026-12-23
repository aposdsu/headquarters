"use client";

import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { isDialogChanged } from "@/components/signed-out/fields";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { useReturnFocus } from "./return-focus";

// shadcn/ui's Dialog: a sheet from
// the bottom on phones (12px top corners, a grab handle, at most 90% tall),
// and a centred 480px dialog on tablet and desktop.

/** On a field whose open list Escape closes before the dialog it's in. */
export const ESCAPE_CLOSES_LIST = { "data-escape-closes-list": "" };

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  title,
  description,
  footer,
  children,
  className,
  hideX = false,
  bodyClassName,
  changed,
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
  /**
   * Something in it isn't saved, so Escape, the x and the backdrop ask before
   * they close it. Its own Cancel (`DialogClose`) doesn't. Left out, the dialog
   * sees for itself whether what's typed or chosen in it differs from how it
   * opened. Give it for what isn't a field, such as a list of people picked, or
   * for a form that goes away for an "Are you sure?" and comes back. Give false
   * for a dialog that applies each choice at once or has nothing to save.
   */
  changed?: boolean;
}) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus(own);
  const [asking, setAsking] = useState(false);
  const id = useId();
  const content = useRef<HTMLDivElement>(null);
  /** The control last used, to go back to after "Keep editing". */
  const lastUsed = useRef<HTMLElement>(null);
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
    // While it saves, the dialog's own rule says whether it can close.
    if (dialog.querySelector("button[aria-busy=true]")) return false;
    return changed ?? isDialogChanged(dialog);
  }

  useBack(() => {
    const dialog = content.current;
    return !!dialog && (asking || hasUnsaved(dialog));
  });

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
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        // A press here leaves focus where the dialog puts it.
        onMouseDown={(e) => e.preventDefault()}
        className="fixed inset-0 z-50 bg-backdrop data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none"
      />
      <DialogPrimitive.Content
        ref={content}
        {...(description || asking ? {} : { "aria-describedby": undefined })}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-lg border border-border-default bg-canvas text-[15px] leading-[22px] shadow-overlay duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom motion-reduce:animate-none",
          "md:inset-x-auto md:top-1/2 md:bottom-auto md:left-[calc(50%+48px)] md:w-[min(480px,calc(100vw-96px-48px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:data-[state=closed]:slide-out-to-bottom-2 md:data-[state=open]:slide-in-from-bottom-2 lg:left-1/2 lg:w-[480px] lg:text-sm lg:leading-5",
          !asking && className,
        )}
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
          if (at instanceof Element && at.matches("[data-escape-closes-list]"))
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
                    Your changes to this won&apos;t be saved.
                  </span>
                ) : (
                  description
                )}
              </DialogPrimitive.Description>
            )}
          </div>
          {!hideX && !asking && (
            <DialogPrimitive.Close
              aria-label="Close"
              onClick={onClosing}
              className="-m-1 flex size-10 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover lg:size-8"
            >
              <X aria-hidden className="size-4" />
            </DialogPrimitive.Close>
          )}
        </div>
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
                "min-h-0 flex-1 overflow-y-auto px-4 pb-4",
                bodyClassName,
              )}
            >
              {children}
            </div>
          )}
          {footer && <DialogFooter>{footer}</DialogFooter>}
        </div>
        {asking && (
          // Named by the question: a screen reader doesn't read out words that
          // change in a dialog already open, only what focus moves into.
          <DialogFooter
            role="group"
            aria-labelledby={`${id}-question`}
            aria-describedby={`${id}-loss`}
          >
            <Button autoFocus onClick={keepEditing}>
              Keep editing
            </Button>
            <DialogPrimitive.Close asChild>
              <Button variant="danger" onClick={() => leaving.current?.click()}>
                Discard
              </Button>
            </DialogPrimitive.Close>
          </DialogFooter>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/**
 * Makes the browser's Back do what Escape does while `wouldLose` says leaving
 * the page would lose something: close what's on top, or ask first. Only where
 * the browser lets a page stop Back; elsewhere it leaves the page. Browsers
 * don't let a page stop it twice in a row, so nobody can be kept here.
 */
function useBack(wouldLose: () => boolean) {
  const latest = useRef(wouldLose);
  useEffect(() => {
    latest.current = wouldLose;
  });
  useEffect(() => {
    const back = (e: Event) => {
      const { navigationType } = e as Event & { navigationType?: string };
      if (navigationType !== "traverse" || !e.cancelable) return;
      if (e.defaultPrevented || !latest.current()) return;
      e.preventDefault();
      (document.activeElement ?? document).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    const { navigation } = window as { navigation?: EventTarget };
    navigation?.addEventListener("navigate", back);
    return () => navigation?.removeEventListener("navigate", back);
  }, []);
}

function DialogFooter(props: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className="flex flex-col-reverse gap-2 border-t border-border-default p-4 md:flex-row md:justify-end [&>*]:w-full md:[&>*]:w-auto"
    />
  );
}
