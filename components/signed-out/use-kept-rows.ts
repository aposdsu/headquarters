"use client";

import { useEffect, useState, type RefObject } from "react";
import { mergeRows, type KeptRows } from "@/lib/kept-rows";
import { samePlain } from "@/lib/plain-text";
import { scopeOf, setStart } from "./fields";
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
    /** The rows as they're saved, each with a key that never changes; none for something new. */
    saved: T[];
    /** What the list has only one of, such as a size; "" while it isn't filled in. */
    nameOf: (row: T) => string;
    onRestore: (rows: T[]) => void;
  },
) {
  // The saved rows these were changed from: the ones it opened with, then the
  // ones this form saved itself. Not someone else's under what's changed here,
  // or a row they added would look like one taken off.
  const [from, setFrom] = useState(saved);
  // With nothing of theirs in the list, it starts from what's saved now.
  if (!samePlain(from, saved) && samePlain(rows, saved)) setFrom(saved);
  useKeptControl(ref, {
    label,
    get: (): KeptRows<T> => ({ rows, saved: from }),
    set: (kept) => onRestore(mergeRows(kept as KeptRows<T>, from, nameOf)),
    onSaved: (sent) => setFrom((sent as KeptRows<T>).rows),
  });
  const [opened] = useState(from);
  useEffect(() => {
    if (from === opened) return;
    const scope = ref.current && scopeOf(ref.current);
    if (scope) setStart(scope, label, { rows: from, saved: from });
  }, [ref, label, from, opened]);
}
