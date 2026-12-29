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
  CantSendFlash,
  EmailPausedLine,
  NO_LINK_YET,
  readEmailState,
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
import type { EmailState } from "@/server/email/state";

// Better Auth answers the same whether
// or not the address has an account, so this screen never says which.

const WAIT_SECONDS = 60;

const noChange = () => () => {};

export function ForgotForm({ app }: { app: React.ReactNode }) {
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
  /** Where the last one was asked to go, and whether HQ could send it then. */
  const [asked, setAsked] = useState<{ to: string; email: EmailState }>();
  // Counts the links sent, so each one starts its own wait.
  const [sends, setSends] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const emailState = useEmailState();

  async function send(address: string) {
    setBusy(true);
    const answer = await postAuth("/request-password-reset", {
      email: address,
      redirectTo: "/reset-password",
    });
    // Read before the next screen shows, so it never turns into the other one.
    const email = answer.ok ? await readEmailState() : "works";
    setBusy(false);
    if (answer.ok) {
      setFailed(undefined);
      setAsked({ to: address, email });
      setSends((n) => n + 1);
      return;
    }
    setFailed(
      answer.status === 429
        ? tooManyResets(answer.code)
        : answer.status === 0
          ? "Couldn't send the link. Check your connection and try again."
          : "Couldn't send the link. Try again.",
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

  if (asked) {
    const stopped = asked.email === "stopped";
    const whose = (
      <>
        If {maskEmail(asked.to)} has an {app} account, a link
      </>
    );
    return (
      <AuthScreen
        heading={stopped ? "HQ can't send email right now" : "Check your email"}
        line={
          stopped ? (
            <>
              {whose} may still come. It works for 1 hour from when you asked.
              If it doesn&apos;t come, try again later, or ask an officer for
              help.
            </>
          ) : (
            <>
              {whose} to set a new password is on its way. It works for 1 hour
              from when you asked.
            </>
          )
        }
      >
        {asked.email === "paused" && <EmailPausedLine />}
        {failed && (
          <Flash variant="danger" className="mt-4">
            {failed}
          </Flash>
        )}
        <SendAgain key={sends} busy={busy} onSend={() => void send(asked.to)} />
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
      {emailState === "stopped" && <CantSendFlash>{NO_LINK_YET}</CantSendFlash>}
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
        <Button type="submit" variant="primary" busy={busy} size="page">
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
