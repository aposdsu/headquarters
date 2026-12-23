"use client";

import Link from "next/link";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AuthScreen,
  authLinkClass,
  panelClass,
} from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import {
  EmailPausedLine,
  EmailStoppedFlash,
  useEmailState,
} from "@/components/email-state";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { Flash } from "@/components/ui/flash";
import {
  FORGOT_EMAIL_KEY,
  looksLikeEmail,
  maskEmail,
  postAuth,
  tooManyResets,
} from "@/lib/sign-in";
import { cn } from "@/lib/utils";

// Better Auth answers the same whether
// or not the address has an account, so this screen never says which.

const WAIT_SECONDS = 60;

const noChange = () => () => {};

export function ForgotForm({ app }: { app: string }) {
  // Filled in when it came from Settings; kept out of the address.
  const saved = useSyncExternalStore(
    noChange,
    () => sessionStorage.getItem(FORGOT_EMAIL_KEY),
    () => null,
  );
  const [typed, setEmail] = useState<string>();
  const email = typed ?? saved ?? "";
  const [error, setError] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string>();
  // Counts the links sent, so each one starts its own wait.
  const [sends, setSends] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const emailState = useEmailState(sends);

  async function send(address: string) {
    setBusy(true);
    const answer = await postAuth("/request-password-reset", {
      email: address,
      redirectTo: "/reset-password",
    });
    setBusy(false);
    if (answer.ok) {
      setFailed(undefined);
      setSentTo(address);
      setSends((n) => n + 1);
      return;
    }
    setFailed(
      answer.status === 429
        ? tooManyResets(answer.code)
        : // Placeholder copy, not yet worded by the designer.
          "Couldn't send the link. Check your connection and try again.",
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    if (!looksLikeEmail(address)) {
      setError("Enter an email address, like name@example.com.");
      input.current?.focus();
      return;
    }
    setError(undefined);
    // It stays in the field, in case sending fails.
    setEmail(address);
    sessionStorage.removeItem(FORGOT_EMAIL_KEY);
    await send(address);
  }

  if (sentTo) {
    return (
      <AuthScreen
        heading="Check your email"
        line={`If ${maskEmail(sentTo)} has an ${app} account, a link to set a new password is on its way. It works for 1 hour.`}
      >
        {emailState === "stopped" && <EmailStoppedFlash />}
        {emailState === "paused" && <EmailPausedLine />}
        {failed && (
          <Flash variant="danger" className="mt-4">
            {failed}
          </Flash>
        )}
        <SendAgain key={sends} busy={busy} onSend={() => void send(sentTo)} />
        <p className="mt-4 text-center">
          <Link href="/" className={authLinkClass}>
            Back to sign in
          </Link>
        </p>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      heading="Reset your password"
      line="Enter the email you sign in with. HQ emails you a link to set a new password."
    >
      {emailState === "stopped" && <EmailStoppedFlash />}
      {failed && (
        <Flash variant="danger" className="mt-4">
          {failed}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        Resetting your password needs JavaScript. Turn it on in your browser to
        get a link by email.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={submit} noValidate className={panelClass}>
        <Field id="email" label="Email" error={error}>
          {(props) => (
            <input
              {...props}
              ref={input}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={fieldClass(error)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          className="h-10 w-full lg:h-10"
        >
          {busy ? "Sending…" : "Email me a link"}
        </Button>
      </EarlyForm>
      <p className="mt-4 text-center">
        <Link href="/" className={authLinkClass}>
          Back to sign in
        </Link>
      </p>
    </AuthScreen>
  );
}

/** "Send it again", which waits 60 seconds after each send. */
function SendAgain({ busy, onSend }: { busy: boolean; onSend: () => void }) {
  // Mounted as each link is sent (keyed by the count), so the wait starts full.
  const [seconds, setSeconds] = useState(WAIT_SECONDS);
  useEffect(() => {
    const timer = setInterval(() => {
      setSeconds((left) => {
        if (left <= 1) clearInterval(timer);
        return Math.max(0, left - 1);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="mt-4 text-center">
      {seconds > 0 ? (
        <span className={cn("text-fg-muted", TYPE.small)}>
          You can send it again in {seconds}s
        </span>
      ) : (
        <button
          type="button"
          onClick={onSend}
          disabled={busy}
          className={cn(authLinkClass, "disabled:opacity-50")}
        >
          Send it again
        </button>
      )}
    </p>
  );
}
