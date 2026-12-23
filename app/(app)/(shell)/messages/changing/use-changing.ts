"use client";

import { useSyncExternalStore } from "react";
import { useMessages } from "../context";
import { changingOf, type Changing } from "./model";

/** Something about what's being changed, drawn again when it does. It must answer the same thing for the same state. */
export function useChanging<T>(pick: (state: Changing) => T): T {
  const changing = changingOf(useMessages().model);
  return useSyncExternalStore(
    changing.subscribe,
    () => pick(changing.state),
    () => pick(changing.state),
  );
}
