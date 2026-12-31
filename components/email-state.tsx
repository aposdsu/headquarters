"use client";

import { useEffect, useState } from "react";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { EmailState } from "@/server/email/state";

// Whether HQ can send email now, for the pages that ask for a link or a code.
// The answer is the same for everyone, so it says nothing about who has an
// account.

/** Longer than this, and the page goes on as if email works. */
const WAIT_MS = 5_000;

/** Reads it now. When it can't be read, the page says nothing about it. */
export async function readEmailState(
  signal: AbortSignal = AbortSignal.timeout(WAIT_MS),
): Promise<EmailState> {
  try {
    const answer = await fetch("/api/email-state", { signal });
    const { email } = (await answer.json()) as { email?: unknown };
    return email === "paused" || email === "stopped" ? email : "works";
  } catch {
    return "works";
  }
}

/** As it was when the page opened; undefined until it's known. */
export function useEmailState(): EmailState | undefined {
  const [state, setState] = useState<EmailState>();
  useEffect(() => {
    let gone = false;
    void readEmailState().then((read) => {
      if (!gone) setState(read);
    });
    return () => {
      gone = true;
    };
  }, []);
  return state;
}

/** While HQ can't send email, with what `may not come` means for this page. */
export function CantSendFlash({ children }: { children: React.ReactNode }) {
  return (
    <Flash variant="attention" className="mt-4">
      <p>The app can&apos;t send email right now.</p>
      <p>{children}</p>
    </Flash>
  );
}

/** For a page that asks for a link to set a new password. */
export const NO_LINK_YET =
  "Until it's working again, a link may not come. Try again later, or ask an officer for help.";

/** Under "Check your email" while Gmail takes no more. */
export function EmailPausedLine() {
  return (
    <p className={cn("mt-2 text-center text-fg-muted", TYPE.small)}>
      The app&apos;s email is limited right now. If the link isn&apos;t there in
      a few minutes, try again later.
    </p>
  );
}
