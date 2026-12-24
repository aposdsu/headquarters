"use client";

import { useEffect, useRef, useState } from "react";
import {
  addPlace,
  clearError,
  noticeError,
  type Place,
  type RaisedError,
} from "@/lib/dialog-errors";
import { Button } from "./button";
import { Flash } from "./flash";

/**
 * On a dialog's buttons that try nothing again, such as "Keep editing": its
 * error stays when they're pressed.
 */
export const KEEPS_ERROR = { "data-keeps-error": "" };

/** What does something when it's pressed, by click or key. */
const PRESSED = "button, a, label, select, [role=button]";
/** Of those, the ones that try again, not ones that tick, choose or open a list. */
const TRIES_AGAIN =
  "button:not([role]):not([data-keeps-error] *, [data-keeps-error])";

/**
 * Where a dialog shows an error raised by something done in it: above its body, so it's
 * in sight however far that is scrolled. Focus stays on the button that was
 * pressed, and the flash is an alert, so a screen reader reads it out from
 * there. It goes when they try again, so a second failure is read out too.
 */
export function DialogError({ className }: { className?: string }) {
  const here = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<RaisedError | null>(null);
  const place = useRef<Place>(null);
  useEffect(() => {
    const el = here.current!;
    const dialog = el.closest<HTMLElement>("[role=dialog], [role=alertdialog]");
    if (!dialog) return;
    // Until something in it is pressed or sent, an error is the page's: a save
    // or an Undo from before it opened.
    let isUsed = false;
    const its: Place = {
      takesErrors: () => isUsed && dialog.dataset.state !== "closed",
      show: setError,
    };
    place.current = its;
    const remove = addPlace(its);
    const clear = () => clearError(its);
    const pressed = ({ target }: Event) => {
      if (!(target instanceof Element) || el.contains(target)) return;
      if (target.closest(PRESSED)) isUsed = true;
      if (target.closest(TRIES_AGAIN)) clear();
    };
    const sent = () => {
      isUsed = true;
      clear();
    };
    const typed = (e: KeyboardEvent) => {
      if (e.key === "Enter") isUsed = true;
    };
    const notice = () => noticeError(its);
    dialog.addEventListener("click", pressed, true);
    dialog.addEventListener("submit", sent, true);
    dialog.addEventListener("drop", sent, true);
    dialog.addEventListener("keydown", typed, true);
    document.addEventListener("pointerdown", notice, true);
    document.addEventListener("keydown", notice, true);
    return () => {
      remove();
      dialog.removeEventListener("click", pressed, true);
      dialog.removeEventListener("submit", sent, true);
      dialog.removeEventListener("drop", sent, true);
      dialog.removeEventListener("keydown", typed, true);
      document.removeEventListener("pointerdown", notice, true);
      document.removeEventListener("keydown", notice, true);
    };
  }, []);
  const action = error?.action;
  return (
    <div ref={here} className={error ? className : "hidden"}>
      {error && (
        <Flash
          key={error.id}
          variant="danger"
          action={
            action && (
              <Button
                size="small"
                onClick={() => {
                  clearError(place.current!);
                  action.onClick();
                }}
              >
                {action.label}
              </Button>
            )
          }
        >
          <span className="whitespace-pre-line">{error.message}</span>
        </Flash>
      )}
    </div>
  );
}
