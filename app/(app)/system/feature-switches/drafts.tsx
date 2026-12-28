"use client";

import {
  createContext,
  useContext,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { SwitchState } from "@/server/features/store";

// What's been changed on the Feature switches pages and not saved yet, and
// what's ticked. Kept above the list and each feature's own page, so going
// between them loses nothing.

/** Who a feature is set to show to, as the page holds it before saving. */
export type Draft = { state: SwitchState; chosen: string[] };

type Drafts = {
  drafts: Record<string, Draft>;
  setDrafts: Dispatch<SetStateAction<Record<string, Draft>>>;
  ticked: string[];
  setTicked: Dispatch<SetStateAction<string[]>>;
};

const Context = createContext<Drafts | null>(null);

export function DraftsKept({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <Context value={{ drafts, setDrafts, ticked, setTicked }}>
      {children}
    </Context>
  );
}

export function useDrafts(): Drafts {
  return useContext(Context)!;
}
