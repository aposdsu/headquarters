"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  sendingNow,
  startFromSent,
  type Sending,
} from "@/components/signed-out/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { askOnBack, askOnOpening, goAfterAll } from "@/lib/leaving-page";
import { useLeaving } from "@/lib/use-leaving";

const isWithin = (within: string | undefined, pathname: string) =>
  within !== undefined &&
  (pathname === within || pathname.startsWith(`${within}/`));

/**
 * Asks "Leave without saving?" before a link, the browser's Back, Search or
 * closing the tab leaves a form page with something unsaved. Render `question`
 * once, and leave through `go`, such as for Cancel.
 *
 * Give it what's `typed`, as the form would save it: it compares that with how
 * the form opened. Call `saved` once a save has worked, so what was sent counts
 * as saved (`as` what it now shows, where a save changes that). A form that
 * works out for itself whether anything has `changed` gives that instead, and
 * still calls `saved`.
 *
 * What's kept if the session ends is what differs from how the form opens
 * after signing in. A form that opens with what's saved says so with
 * `showsSaved`, and each save moves that on. One that opens empty doesn't: the
 * next thing they make with it would lose whatever matched the last.
 */
export function useAskBeforeLeaving({
  typed,
  changed: own,
  showsSaved = false,
  saving = false,
  loss = "Your changes won't be saved.",
  stay = "Keep editing",
  title = "Leave without saving?",
  leave = "Leave",
  onLeave,
  within,
}: {
  typed?: unknown;
  changed?: boolean;
  /** It opens with what's saved, rather than empty for something new. */
  showsSaved?: boolean;
  /** A save is on its way, so leaving loses nothing. */
  saving?: boolean;
  loss?: string;
  stay?: string;
  /** The question, for a page whose leaving loses the same as its Cancel. */
  title?: string;
  leave?: string;
  /** Lets go of the changes: a page left can be kept for coming back to. */
  onLeave?: () => void;
  /**
   * The address the changes belong to, with the pages under it, when they're
   * kept while moving between those: going there isn't leaving.
   */
  within?: string;
}): {
  go: (href: string) => void;
  /**
   * `waiting` has the ids of fields this save left as they were, or of what's
   * around them, such as a new email that waits for its link.
   */
  saved: (as?: unknown, options?: { waiting?: string[] }) => void;
  question: ReactNode;
} {
  const router = useRouter();
  const now = JSON.stringify(typed);
  const [kept, setKept] = useState(now);
  const changed = own ?? now !== kept;
  const asks = changed && !saving;
  /** What to do after "Leave", while it asks. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  // What's being saved, as it was sent: more can be typed before the answer.
  const sending = useRef<Sending | null>(null);
  useEffect(() => {
    if (saving) sending.current = sendingNow();
  }, [saving]);

  const go = (href: string) => {
    const open = () => router.push(href);
    if (changed) setLeaving({ go: open });
    else open();
  };

  useLeaving((link, click) => {
    // Another site's link leaves the app, which the browser asks about.
    if (!asks || link.origin !== window.location.origin) return;
    if (isWithin(within, link.pathname)) return;
    click.preventDefault();
    const href = link.pathname + link.search + link.hash;
    setLeaving({ go: () => router.push(href) });
  });

  useEffect(() => {
    if (!asks) return;
    const close = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", close);
    const stopBack = askOnBack("page", (back) => {
      // Another view of this same page, such as a tab in its address.
      const { pathname } = new URL(back.destination.url);
      if (pathname === window.location.pathname || isWithin(within, pathname))
        return;
      back.preventDefault();
      setLeaving({ go: () => goAfterAll(back) });
    });
    const stopOpening = askOnOpening((open) => {
      setLeaving({ go: open });
      return true;
    });
    return () => {
      window.removeEventListener("beforeunload", close);
      stopBack();
      stopOpening();
    };
  }, [asks, within]);

  return {
    go,
    saved: (as = typed, { waiting = [] } = {}) => {
      setKept(JSON.stringify(as));
      if (showsSaved && sending.current) {
        startFromSent(sending.current, waiting);
      }
      sending.current = null;
    },
    question: (
      <Dialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
      >
        <DialogContent
          title={title}
          description={loss}
          footerWeight="equal"
          footer={
            <>
              <DialogClose asChild>
                <Button>{stay}</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  // Closed first: coming back shouldn't find it still asking.
                  setLeaving(null);
                  onLeave?.();
                  leaving?.go();
                }}
              >
                {leave}
              </Button>
            </>
          }
        />
      </Dialog>
    ),
  };
}
