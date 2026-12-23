"use client";

import { useEffect, useState } from "react";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/**
 * Whether HQ can send email now, read when the page opens and again after each
 * link asked for (`asked`). When it can't be read, the page says nothing.
 */
export function useEmailState(asked: number): "works" | "paused" | "stopped" {
  const [state, setState] = useState<"works" | "paused" | "stopped">("works");
  useEffect(() => {
    // Given up when the page is left, or after 15 seconds.
    const waiting = new AbortController();
    const tooLong = setTimeout(() => waiting.abort(), 15_000);
    fetch("/api/email-state", { signal: waiting.signal })
      .then((answer) => answer.json())
      .then((answer: { email?: unknown }) => {
        const { email } = answer;
        if (email === "works" || email === "paused" || email === "stopped") {
          setState(email);
        }
      })
      .catch(() => {})
      .finally(() => clearTimeout(tooLong));
    return () => waiting.abort();
  }, [asked]);
  return state;
}

export function EmailStoppedFlash() {
  return (
    <Flash variant="attention" className="mt-4">
      HQ can&apos;t send email right now. Try again later.
    </Flash>
  );
}

/** Under "Check your email" while Gmail takes no more. */
export function EmailPausedLine() {
  return (
    <p className={cn("mt-2 text-center text-fg-muted", TYPE.small)}>
      HQ&apos;s email is limited right now. If the link isn&apos;t there in a
      few minutes, try again later.
    </p>
  );
}
