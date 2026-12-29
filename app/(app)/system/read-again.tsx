"use client";

import { RotateCcw } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { useFreshPage } from "./fresh-on-visit";

// Rechecking the System page: Refresh in its header and Try again on a number
// that couldn't be read both read the whole page again, and while they do the
// check line says so. The page also reads again when someone comes back to it
// after more than a minute. It never reads on a timer, since a page left open all day would use up the limits it shows.

const Checking = createContext<{ pending: boolean; check: () => void }>({
  pending: false,
  check: () => {},
});

/** Shares one recheck between the header's line, its button and Try again. */
export function CheckingProvider({ children }: { children: ReactNode }) {
  // Neon's usage is asked again past its 30 seconds before the page reads.
  const { checking, refresh } = useFreshPage(["neon"]);
  return (
    <Checking value={{ pending: checking, check: refresh }}>
      {children}
    </Checking>
  );
}

/**
 * The check line under the title: "Checked at 9:41 AM." and what it says of
 * the last backup. A live region, so a screen reader hears the new time once
 * a recheck has answered; "Checking now." stands in for the time meanwhile.
 */
export function CheckLine({
  checkedAt,
  children,
}: {
  /** "Checked at 9:41 AM." */
  checkedAt: string;
  /** What follows it, about the last backup. */
  children?: ReactNode;
}) {
  const { pending } = useContext(Checking);
  return (
    <span role="status" className={cn("block", TYPE.small)}>
      <span>{pending ? "Checking now." : checkedAt}</span>
      {children}
    </span>
  );
}

/**
 * "Refresh", in the page's header: rechecks the whole page, problems
 * included. The icon button on phones.
 */
export function Refresh() {
  const { pending, check } = useContext(Checking);
  const label = pending ? "Refreshing…" : "Refresh";
  return (
    <>
      <Button
        type="button"
        disabled={pending}
        onClick={check}
        className="max-md:hidden"
      >
        <RotateCcw aria-hidden />
        {label}
      </Button>
      <Button
        type="button"
        size="icon"
        aria-label={label}
        disabled={pending}
        onClick={check}
        className="md:hidden"
      >
        <RotateCcw aria-hidden />
      </Button>
    </>
  );
}

/** "Try again", on a number that couldn't be read: the same recheck. */
export function ReadAgain({ label }: { label: string }) {
  const { pending, check } = useContext(Checking);
  return (
    <Button type="button" size="small" busy={pending} onClick={check}>
      {label}
    </Button>
  );
}
