"use client";

import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SUMMARY_COOKIE, setCookie } from "@/lib/events-cookies";

// Whether desktop's column of sign-ups and free time is hidden. The button
// that hides it sits in the page header, outside the calendar, so the two
// share the choice through this context.

type Summary = { hidden: boolean; toggle: () => void };

const SummaryContext = createContext<Summary | null>(null);

export function SummaryProvider({
  hidden: initiallyHidden,
  children,
}: {
  hidden: boolean;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(initiallyHidden);
  const toggle = () => {
    setCookie(SUMMARY_COOKIE, hidden ? "shown" : "hidden");
    setHidden(!hidden);
  };
  return <SummaryContext value={{ hidden, toggle }}>{children}</SummaryContext>;
}

export function useSummary() {
  const summary = useContext(SummaryContext);
  if (!summary) throw new Error("Put this inside SummaryProvider.");
  return summary;
}

/** "Hide sign-ups and free time" / "Show sign-ups and free time", desktop only. */
export function SummaryToggle() {
  const { hidden, toggle } = useSummary();
  return (
    <Button className="hidden lg:inline-flex" onClick={toggle}>
      {hidden ? (
        <PanelRightOpen aria-hidden />
      ) : (
        <PanelRightClose aria-hidden />
      )}
      {hidden ? "Show sign-ups and free time" : "Hide sign-ups and free time"}
    </Button>
  );
}
