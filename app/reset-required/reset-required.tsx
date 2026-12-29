"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import {
  CantSendFlash,
  NO_LINK_YET,
  readEmailState,
  useEmailState,
} from "@/components/email-state";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Toaster } from "@/components/ui/toaster";
import {
  RESET_REQUIRED_EMAIL_KEY,
  maskEmail,
  postAuth,
  tooManyResets,
} from "@/lib/sign-in";
import { cn } from "@/lib/utils";
import type { EmailState } from "@/server/email/state";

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
  const opened = useEmailState();
  const [latest, setLatest] = useState<EmailState>();
  const emailState = latest ?? opened;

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
    const now = answer.ok ? await readEmailState() : "works";
    setBusy(false);
    setFailed(
      answer.ok
        ? undefined
        : answer.status === 429
          ? tooManyResets(answer.code)
          : answer.status === 0
            ? "Couldn't send the link. Check your connection and try again."
            : "Couldn't send the link. Try again.",
    );
    if (answer.ok) {
      setLatest(now);
      if (now === "stopped") toast.info("HQ will try to send it.");
      else toast.success("Link sent.");
      setWait(WAIT_SECONDS);
    }
  }

  return (
    <AuthScreen
      heading="Set a new password"
      line={
        // Its space is kept until the page knows which line is true.
        <span className={cn(!emailState && "invisible")}>
          {emailState === "stopped"
            ? `An officer reset your password, so you need a link to set a new one.${email ? ` It goes to ${maskEmail(email)}.` : ""}`
            : email
              ? `An officer reset your password. We emailed a link to ${maskEmail(email)} to set a new one.`
              : "An officer reset your password. Use the link we emailed you to set a new one."}
        </span>
      }
    >
      {emailState === "stopped" && <CantSendFlash>{NO_LINK_YET}</CantSendFlash>}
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
      <Toaster />
    </AuthScreen>
  );
}
