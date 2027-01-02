"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
  PopupBody,
  PopupFooter,
  PopupHeader,
} from "@/components/announcement-popup";
import { Button, buttonClass } from "@/components/ui/button";
import { POPUPS_SHOWN_KEY } from "@/lib/announcements";
import { cn, noAnswer } from "@/lib/utils";
import { markAnnouncementPopupsSeen } from "./announcement-actions";
import { useShell } from "./nav";

/**
 * "News from the chapter": the announcement pop-ups this member hasn't seen,
 * in one window, latest first. It opens once, on the first page HQ shows in
 * a visit (a new tab or the installed app opening), never on later page
 * loads and never over a form being filled in. The sign-in, two-step and
 * onboarding pages sit outside the shell, so it waits for the first page
 * after them. Closing it marks every pop-up in it seen, on every device.
 */
export function AnnouncementPopups() {
  const { popups } = useShell();
  const first = useSyncExternalStore(
    noSubscription,
    firstPageOfVisit,
    () => false,
  );
  const [closed, setClosed] = useState(false);
  if (!popups.length) return null;
  return (
    <PopupWindow
      open={first && !closed}
      onOpenChange={(open) => setClosed(!open)}
    />
  );
}

const noSubscription = () => () => {};

// Decided once for each page load: the tab's mark says whether an earlier
// page of this visit has loaded, and a page that opens with the cursor in a
// form's field leaves the window for the next visit. Signing out clears the
// mark, so the next sign-in in the same tab decides again.
let firstPage: boolean | null = null;
function firstPageOfVisit(): boolean {
  const started = sessionStorage.getItem(POPUPS_SHOWN_KEY) !== null;
  if (firstPage === null || !started) {
    firstPage = !started && !fillingInAForm();
    sessionStorage.setItem(POPUPS_SHOWN_KEY, "1");
  }
  return firstPage;
}

/** Whether a field of a form on the page has the cursor in it. */
function fillingInAForm(): boolean {
  const el = document.activeElement;
  return (
    el instanceof HTMLElement &&
    (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))
  );
}

function PopupWindow({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { popups } = useShell();
  const [at, setAt] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [shown] = useState(popups);
  const popup = shown[at]!;
  const several = shown.length > 1;

  const step = useCallback(
    (by: number) => {
      setAt((i) => Math.min(shown.length - 1, Math.max(0, i + by)));
      body.current?.scrollTo({ top: 0 });
    },
    [shown.length],
  );

  // The arrow keys page from anywhere in the window, including after a button
  // that has just been disabled at the end of the list lost the focus.
  useEffect(() => {
    if (!open || !several) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, several, step]);

  async function close() {
    onOpenChange(false);
    let failure: unknown;
    try {
      const result = await markAnnouncementPopupsSeen({
        announcementIds: shown.map((p) => p.id),
      });
      if (result.ok || result.error === "not-found") return;
    } catch (error) {
      failure = error;
    }
    toast.error(
      noAnswer(failure)
        ? "Couldn't mark the news as seen, so it may show again. Check your connection."
        : "Couldn't mark the news as seen, so it may show again.",
    );
  }

  return (
    <Dialog.Root
      open={open}
      // Escape and the x go through here; the backdrop is refused below.
      onOpenChange={(next) => !next && void close()}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          // Closing marks every pop-up seen, so a stray click mustn't.
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            title.current?.focus();
          }}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[min(90dvh,calc(100dvh-var(--toast-room,0px)))] flex-col rounded-t-lg border border-border-default bg-canvas pb-[env(safe-area-inset-bottom)] text-[0.9375rem] leading-5.5 shadow-overlay motion-coming-and-going data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom motion-reduce:animate-none",
            "md:inset-x-auto md:pb-0 md:top-[calc(50%-var(--toast-room,0px)/2)] md:bottom-auto md:left-[calc(50%+48px)] md:max-h-[min(90dvh,calc(100dvh-var(--toast-room,0px)-8px))] md:w-[min(560px,calc(100vw-96px-48px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:data-[state=closed]:slide-out-to-bottom-2 md:data-[state=open]:slide-in-from-bottom-2 lg:left-1/2 lg:w-[560px] lg:text-sm lg:leading-5",
          )}
        >
          <PopupHeader
            title={<Dialog.Title>News from the chapter</Dialog.Title>}
            close={
              <Dialog.Close
                aria-label="Close"
                className={buttonClass(
                  "invisible",
                  "icon",
                  "-m-0.5 text-fg-muted md:-m-1",
                )}
              >
                <X aria-hidden className="size-4" />
              </Dialog.Close>
            }
          />
          <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            <PopupBody popup={popup} titleRef={title} />
          </div>
          <PopupFooter
            paging={
              several
                ? {
                    at: at + 1,
                    of: shown.length,
                    onPrevious: () => step(-1),
                    onNext: () => step(1),
                  }
                : undefined
            }
            close={
              <Dialog.Close asChild>
                <Button className="max-md:w-full">Close</Button>
              </Dialog.Close>
            }
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
