"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { dialogErrorIds } from "@/lib/dialog-errors";
import { dropDrafts } from "@/lib/drafts";
import { dropKept, keepForms, readKept } from "@/lib/kept-forms";
import { leaveFor, onSignOutElsewhere } from "@/lib/leave";
import { dropTyped } from "@/lib/messages/drafts";
import { onSaveAnswers, type Refused } from "@/lib/signed-out";
import {
  changedForms,
  dropLate,
  forgetSent,
  isChanged,
  isTouch,
  noteSent,
  noteStart,
  restoreForm,
  restoreLate,
  scopeOf,
  touchForms,
} from "./fields";

/** Every message on screen, or about to be. */
const messagesNow = () => [
  ...toast.getToasts().map((t) => t.id),
  ...dialogErrorIds(),
];

// For a member signed out while a page is open: the next save opens "You're
// signed out". Signing in brings them back to the page with what they typed in
// it, and they save again. Nothing is kept until they choose "Sign in", and
// the copy goes once the form is saved, closed or left.

const WORDS: Record<Refused, string> = {
  save: "Your session ended, so this wasn't saved. Sign in again and you come back here with what you typed.",
  download:
    "Your session ended, so the file didn't download. Sign in again and you come back here to download it.",
  copy: "Your session ended, so nothing was copied. Sign in again and you come back here to try again.",
  check:
    "Your session ended, so the code wasn't checked. Sign in again and you come back here.",
};

const here = () => window.location.pathname + window.location.search;

export function SignedOut({
  owner,
  signIn = "/session-ended",
}: {
  /** Whose page this is; only they get what was typed back. */
  owner: string;
  /** Where to sign in; it opens the page in `next` afterwards. */
  signIn?: "/session-ended" | "/system/sign-in";
}) {
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<Refused>("save");
  useStartingValues();
  useRestoredForms(owner);

  // After a session ends, someone else may sign in here. The system admin's
  // sign-in is apart from the member's, who may still be signed in.
  useEffect(() => {
    if (signIn !== "/session-ended") return;
    try {
      dropDrafts(sessionStorage, owner);
      dropTyped(sessionStorage, owner);
    } catch {
      // Storage is turned off, so nothing was kept.
    }
  }, [owner, signIn]);

  useEffect(
    () =>
      onSignOutElsewhere(
        () => window.location.replace(signIn),
        signIn === "/system/sign-in" ? "system" : "member",
      ),
    [signIn],
  );

  useEffect(
    () =>
      onSaveAnswers({
        saved: forgetSent,
        signedOut: (what) => {
          const before = new Set(messagesNow());
          // The form handles its answer first. The dialog says what happened,
          // so the "Couldn't save" it raised goes, as a toast or in a dialog.
          setTimeout(() => {
            for (const id of messagesNow()) {
              if (!before.has(id)) toast.dismiss(id);
            }
            setRefused(what);
            setOpen(true);
          });
        },
      }),
    [],
  );

  const goToSignIn = () => {
    const page = here();
    keepForms(sessionStorage, page, owner, changedForms());
    // Nothing is lost by leaving: what was typed is kept.
    leaveFor(() =>
      window.location.assign(`${signIn}?next=${encodeURIComponent(page)}`),
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title="You're signed out"
        description={WORDS[refused]}
        footer={
          <>
            <DialogClose asChild>
              <Button>Not now</Button>
            </DialogClose>
            <Button variant="primary" onClick={goToSignIn}>
              Sign in
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

/** Notes each form's values before the member changes them. */
function useStartingValues() {
  useEffect(() => {
    const note = ({ target }: Event) => {
      const scope = target instanceof Element && scopeOf(target);
      if (scope) noteStart(scope);
    };
    const send = ({ target }: SubmitEvent) => {
      if (target instanceof HTMLElement) noteSent(target);
    };
    // A field focused as the page opened was focused before this listened.
    const focused = document.activeElement && scopeOf(document.activeElement);
    if (focused) noteStart(focused);

    const events = ["focusin", "pointerdown", "click", "beforeinput"];
    for (const name of events) document.addEventListener(name, note, true);
    document.addEventListener("submit", send, true);
    return () => {
      for (const name of events) document.removeEventListener(name, note, true);
      document.removeEventListener("submit", send, true);
    };
  }, []);
}

/** Types back what this page kept, and drops the copy when it's done with. */
function useRestoredForms(owner: string) {
  const pathname = usePathname();
  useEffect(() => {
    forgetSent();
    const page = here();
    // Opening another page discards what was typed on the last one.
    dropKept(sessionStorage, page);
    let waiting = readKept(sessionStorage, page, owner);
    if (waiting.length === 0) return;
    let restored: HTMLElement[] = [];

    const dropIfDone = () => {
      if (restored.length > 0 || waiting.length > 0) return;
      dropKept(sessionStorage);
      stop();
    };
    const restore = () => {
      // A form that's gone was closed or left.
      restored = restored.filter((scope) => scope.isConnected);
      restored.forEach(restoreLate);
      waiting = waiting.filter((form) => {
        const scope = restoreForm(form);
        if (scope) restored.push(scope);
        return !scope;
      });
      dropIfDone();
    };
    // Changed back by hand, or by the form's own Cancel.
    const undone = () =>
      setTimeout(() => {
        restored = restored.filter(isChanged);
        dropIfDone();
      });

    const touch = (event: Event) => {
      const { target } = event;
      if (isTouch(event) && target instanceof Element) {
        touchForms(restored, target);
      }
    };

    // The form may arrive after the page, become interactive later, or be in
    // a dialog the member opens.
    const changes = new MutationObserver(restore);
    changes.observe(document.body, { childList: true, subtree: true });
    const retry = setInterval(restore, 250);
    const stopRetrying = setTimeout(() => clearInterval(retry), 10_000);
    document.addEventListener("click", undone);
    const touches = [
      "pointerdown",
      "pointerup",
      "keydown",
      "beforeinput",
      "click",
      // A form's button can be outside it.
      "submit",
    ];
    // On the window, so it's before the form is noted as sent.
    for (const name of touches) window.addEventListener(name, touch, true);
    const stopHearing = onSaveAnswers({
      saved: () => {
        if (restored.length === 0) return;
        dropLate(restored);
        restored = [];
        waiting = [];
        dropIfDone();
      },
    });
    function stop() {
      changes.disconnect();
      clearInterval(retry);
      clearTimeout(stopRetrying);
      document.removeEventListener("click", undone);
      for (const name of touches) window.removeEventListener(name, touch, true);
      stopHearing();
    }
    return () => {
      stop();
      dropLate(restored);
    };
  }, [pathname, owner]);
}
