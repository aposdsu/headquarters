"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import { EmailStoppedFlash, useEmailState } from "@/components/email-state";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import {
  RESET_REQUIRED_EMAIL_KEY,
  maskEmail,
  postAuth,
  tooManyResets,
} from "@/lib/sign-in";

const WAIT_SECONDS = 60;
const noChange = () => () => {};

/** "0:45" */
const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function ResetRequired() {
  // Left by the sign-in form, so the address never goes in the page's address.
  const email = useSyncExternalStore(
    noChange,
    () => sessionStorage.getItem(RESET_REQUIRED_EMAIL_KEY),
    () => null,
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [wait, setWait] = useState(0);
  const [sends, setSends] = useState(0);
  const emailState = useEmailState(sends);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function send() {
    if (!email || busy || wait > 0) return;
    setBusy(true);
    const answer = await postAuth("/request-password-reset", {
      email,
      redirectTo: "/reset-password",
    });
    setBusy(false);
    setFailed(
      answer.ok
        ? undefined
        : answer.status === 429
          ? tooManyResets(answer.code)
          : // Placeholder copy, not yet worded by the designer.
            "Couldn't send the link. Check your connection and try again.",
    );
    if (answer.ok) {
      toast.success("Link sent.");
      setWait(WAIT_SECONDS);
      setSends((n) => n + 1);
    }
  }

  return (
    <AuthScreen
      heading="Set a new password"
      line={
        email
          ? `An officer reset your password. We emailed a link to ${maskEmail(email)} to set a new one.`
          : "An officer reset your password. Use the link we emailed you to set a new one."
      }
    >
      {emailState === "stopped" && <EmailStoppedFlash />}
      {failed && (
        <Flash variant="danger" className="mt-4">
          {failed}
        </Flash>
      )}
      {email && (
        <Button
          type="button"
          busy={busy}
          disabled={wait > 0}
          onClick={send}
          size="page"
          className="mt-4"
        >
          {wait > 0 ? `Send it again in ${clock(wait)}` : "Send the link again"}
        </Button>
      )}
      <p className="mt-4 text-center">
        <Link href="/" className={authLinkClass}>
          Back to sign in
        </Link>
      </p>
    </AuthScreen>
  );
}
