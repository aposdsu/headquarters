"use client";

import {
  createContext,
  use,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

// A save's answer can bring the newest page with it, whenever it also renews
// the sign-in cookie. Shown at once, that would replace the ticks of someone
// whose save was just refused, and the message that says why. So the page stays
// as it was from the moment they save until it worked or they ask for the
// latest.

const Kept = createContext<{ keep: () => void; showLatest: () => void }>({
  keep: () => {},
  showLatest: () => {},
});

export const useKeptPage = () => use(Kept);

export function KeptPage({ children }: { children: ReactNode }) {
  const [kept, setKept] = useState<{ page: ReactNode } | null>(null);
  // Left and come back to, it's the latest again.
  useEffect(() => () => setKept(null), []);
  const value = useMemo(
    () => ({
      // Refused twice, it's still the page they first saved from.
      keep: () => setKept((before) => before ?? { page: children }),
      showLatest: () => setKept(null),
    }),
    [children],
  );
  return <Kept value={value}>{kept ? kept.page : children}</Kept>;
}
