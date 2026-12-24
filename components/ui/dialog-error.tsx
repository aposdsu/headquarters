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
 * Where a dialog shows an error raised while it's open: above its body, so it's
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
    const its: Place = {
      isOpen: () => dialog.dataset.state !== "closed",
      show: setError,
    };
    place.current = its;
    const remove = addPlace(its);
    const clear = () => clearError(its);
    // A button that does something, not one that ticks, chooses or opens a list.
    const pressed = ({ target }: Event) => {
      const button =
        target instanceof Element && target.closest("button:not([role])");
      if (button && !el.contains(button)) clear();
    };
    const notice = () => noticeError(its);
    dialog.addEventListener("click", pressed, true);
    dialog.addEventListener("submit", clear, true);
    document.addEventListener("pointerdown", notice, true);
    document.addEventListener("keydown", notice, true);
    return () => {
      remove();
      dialog.removeEventListener("click", pressed, true);
      dialog.removeEventListener("submit", clear, true);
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
