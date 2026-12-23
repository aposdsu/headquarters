"use client";

import { useEffect, useRef, useState } from "react";
import { focusField } from "@/lib/focus-field";

/**
 * Moves focus to the field the server refused, as the form's own checks do, or
 * to the message at the top when it refused the whole form: on a phone that can
 * be far above the save button. Takes the id of either, or of every wrong field
 * for the first of them on the page. It waits until the error shows and the
 * question asked before the save has closed, which would take the focus back.
 */
export function useRefusedField() {
  // Forgotten once used: a page left and come back to runs its effects again.
  const next = useRef<string[]>([]);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!next.current.length) return;
    focusField(...next.current);
    next.current = [];
  }, [asked]);
  return (...ids: string[]) => {
    next.current = ids;
    setAsked((n) => n + 1);
  };
}
