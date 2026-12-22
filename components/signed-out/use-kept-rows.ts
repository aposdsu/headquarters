"use client";

import { useState, type RefObject } from "react";
import { mergeRows, type KeptRows } from "@/lib/kept-rows";
import { useKeptControl } from "./use-kept-control";

/**
 * Lets a list the member adds rows to come back whole after signing in again.
 * `ref` goes on an element around the rows that's there even with none; the
 * fields inside it aren't kept on their own. In a dialog, call this from a
 * component inside it: the dialog's contents appear after its owner's effects.
 */
export function useKeptRows<T extends { key: string; id?: string }>(
  ref: RefObject<Element | null>,
  {
    label,
    rows,
    saved,
    nameOf,
    onRestore,
  }: {
    label: string;
    rows: T[];
    /** The rows as saved when the form opened, each with a key that never changes; none for something new. */
    saved: T[];
    /** What the list has only one of, such as a size; "" while it isn't filled in. */
    nameOf: (row: T) => string;
    onRestore: (rows: T[]) => void;
  },
) {
  const [opened] = useState(saved);
  useKeptControl(ref, {
    label,
    get: (): KeptRows<T> => ({ rows, saved: opened }),
    set: (kept) => onRestore(mergeRows(kept as KeptRows<T>, opened, nameOf)),
  });
}
