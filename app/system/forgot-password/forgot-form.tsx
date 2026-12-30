"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  AuthScreen,
  authLinkClass,
  panelClass,
} from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import {
  looksLikeEmail,
  postAuth,
  SYSTEM_AUTH_PATH,
  TOO_MANY_TODAY,
  tooManyResets,
} from "@/lib/sign-in";
import { cn } from "@/lib/utils";

// Forgot password for the system admin login. Better Auth answers the same
// whether or not the address is a system admin's, and so does this screen.

export function ForgotForm({ app }: { app: React.ReactNode }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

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
    setBusy(true);
    const answer = await postAuth(
      "/request-password-reset",
      { email: address, redirectTo: "/system/reset-password" },
      {},
      SYSTEM_AUTH_PATH,
    );
    setBusy(false);
    if (answer.ok) {
      setFailed(undefined);
      setSent(true);
      return;
    }
    setFailed(
      answer.status === 429
        ? answer.code === TOO_MANY_TODAY
          ? "Too many tries today. Try again tomorrow, or ask another system admin to reset you from System admins."
          : tooManyResets(answer.code)
        : answer.status === 0
          ? "Couldn't send the link. Check your connection and try again."
          : "Couldn't send the link. Try again.",
    );
  }

  const back = (
    <p className="mt-4 text-center">
      <Link href="/system/sign-in" className={authLinkClass}>
        Back to sign in
      </Link>
    </p>
  );

  return (
    <AuthScreen
      heading="Reset your password"
      line={<>For system admins of {app}.</>}
    >
      {sent && (
        <>
          <Flash variant="success" className="mt-4">
            If that&apos;s a system admin&apos;s email, a link is on its way. It
            works for 1 hour.
          </Flash>
          <p className={cn("mt-4 text-center text-fg-muted", TYPE.small)}>
            The link sets a new password only. You still enter a code from your
            authenticator app to sign in. No email? Ask another system admin to
            reset you from System admins.
          </p>
          {back}
        </>
      )}
      {!sent && (
        <>
          {failed && (
            <Flash variant="danger" className="mt-4">
              {failed}
            </Flash>
          )}
          <NeedsJavaScriptNote>
            Resetting your password needs JavaScript. Turn it on in your browser
            to get a link by email.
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
          {back}
        </>
      )}
    </AuthScreen>
  );
}
