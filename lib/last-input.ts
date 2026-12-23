"use client";

import { useEffect } from "react";

let byPointer = false;

/**
 * Whether the last thing used was a mouse, pen or finger, not the keyboard. The
 * browser's own `:focus-visible` misses a press that opened a menu, which never
 * takes focus.
 */
export const lastInputWasPointer = () => byPointer;

/** Keeps `lastInputWasPointer` up to date while mounted. */
export function useLastInput() {
  useEffect(() => {
    // Made here: two components can use this, and one going mustn't end it.
    const pressed = () => void (byPointer = true);
    const typed = () => void (byPointer = false);
    window.addEventListener("pointerdown", pressed, true);
    window.addEventListener("keydown", typed, true);
    return () => {
      window.removeEventListener("pointerdown", pressed, true);
      window.removeEventListener("keydown", typed, true);
    };
  }, []);
}
