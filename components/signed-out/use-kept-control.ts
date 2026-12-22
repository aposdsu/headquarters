"use client";

import { useEffect, type RefObject } from "react";
import { registerControl, type Control } from "./fields";

/**
 * Lets what's chosen in a picker come back after signing in again. For a
 * control the page's own elements can't be read from or typed into; a plain
 * text field, checkbox or radio group needs nothing.
 */
export function useKeptControl(
  ref: RefObject<Element | null>,
  control: Control,
) {
  // After every render, so it reads and sets what's on the page now.
  useEffect(() => {
    if (ref.current) registerControl(ref.current, control);
  });
}
