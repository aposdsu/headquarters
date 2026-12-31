"use client";

import Link from "next/link";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authLinkClass, panelClass } from "@/components/auth-screen";
import { KeptFormsExpiry } from "@/components/signed-out/kept-forms-expiry";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { POPUPS_SHOWN_KEY } from "@/lib/announcements";
import { dropKept } from "@/lib/kept-forms";
import {
  FORGOT_EMAIL_KEY,
  localPath,
  looksLikeEmail,
  postAuth,
  MEMBER_REMOVED,
  RESET_REQUIRED,
  RESET_REQUIRED_EMAIL_KEY,
} from "@/lib/sign-in";
import { useQuery } from "@/lib/use-query";
import { GoogleSignInButton } from "./google-button";

// The form posts to Better Auth from the browser, so Better Auth's limits on
// sign-in attempts apply. A wrong password and an address with no account get
// the same message.

const WRONG = "Incorrect email or password.";

export function SignInForm() {
  const router = useRouter();
  const query = useQuery();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  // Signing in starts a visit, so the news window may open on its first page.
  useEffect(() => sessionStorage.removeItem(POPUPS_SHOWN_KEY), []);
  // The email kept for Forgot password is whoever's was here before.
  useEffect(() => sessionStorage.removeItem(FORGOT_EMAIL_KEY), []);
  // What was typed before being signed out is only for the page signing in
  // goes back to.
  useEffect(() => {
    const next = new URLSearchParams(window.location.search).get("next");
    dropKept(sessionStorage, localPath(next));
  }, []);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!looksLikeEmail(email.trim())) {
      setEmailError("Enter an email address, like name@example.com.");
      emailInput.current?.focus();
      return;
    }
    setEmailError(undefined);
    setBusy(true);
    const answer = await postAuth("/sign-in/email", {
      email: email.trim(),
      password,
    });
    if (answer.ok) {
      const next = localPath(query?.get("next") ?? null);
      const data = answer.data as {
        twoFactorRedirect?: boolean;
        twoStepSetup?: boolean;
      } | null;
      // The rules require two-step sign-in, and it isn't set up yet.
      if (data?.twoStepSetup) {
        window.location.replace("/two-step/setup");
        return;
      }
      // Two-step sign-in asks for a code next.
      if (data?.twoFactorRedirect) {
        // For the code step's link to Forgot password.
        sessionStorage.setItem(FORGOT_EMAIL_KEY, email.trim());
        router.push(
          next === "/"
            ? "/two-step"
            : `/two-step?next=${encodeURIComponent(next)}`,
        );
        return;
      }
      // A full load, so the proxy sees the new cookie and `/` is home.
      window.location.replace(next);
      return;
    }
    if (answer.code === RESET_REQUIRED) {
      sessionStorage.setItem(RESET_REQUIRED_EMAIL_KEY, email.trim());
      router.push("/reset-required");
      return;
    }
    setBusy(false);
    setPassword("");
    setFailed(
      answer.code === MEMBER_REMOVED
        ? "You've been removed from the chapter, so you can't sign in. Ask an officer if this is a mistake."
        : answer.status === 429
          ? // The same wording as the change-password form.
            "Too many tries. Try again in a few minutes."
          : answer.status === 0
            ? // The connection is named only when no answer came back.
              "Couldn't sign in. Check your connection and try again."
            : answer.status >= 500
              ? "Couldn't sign in. Try again."
              : WRONG,
    );
    passwordInput.current?.focus();
  }

  // Back from Google without being signed in: cancelled, or an account HQ
  // doesn't know. It never says which.
  const googleRefused = Boolean(query?.get("error"));

  return (
    <>
      <KeptFormsExpiry signedOut />
      {/* From 1024px up, room for a one-line message is always kept, so the
          fields stay put when one shows. */}
      <div className="lg:mt-4 lg:min-h-[calc(1.625rem+1lh)]">
        {(failed ?? googleRefused) ? (
          <Flash variant="danger" className="mt-4 lg:mt-0">
            {failed ?? (
              <>
                <p>Couldn&apos;t sign in with Google.</p>
                <p>
                  Use your email and password, then connect Google in Settings.
                  If you don&apos;t have a password, Forgot password sets one.
                </p>
              </>
            )}
          </Flash>
        ) : (
          query?.get("password") === "set" && (
            <Flash variant="success" className="mt-4 lg:mt-0">
              Your password is set. Sign in with it now.
            </Flash>
          )
        )}
      </div>
      <NeedsJavaScriptNote>
        This page needs JavaScript. Turn it on in your browser.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={signIn} noValidate className={panelClass}>
        <Field id="email" label="Email" error={emailError}>
          {(props) => (
            <input
              {...props}
              ref={emailInput}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={fieldClass(emailError)}
            />
          )}
        </Field>
        <Field
          id="password"
          label="Password"
          aside={
            <Link href="/forgot-password" className={authLinkClass}>
              Forgot password?
            </Link>
          }
        >
          {(props) => (
            <input
              {...props}
              ref={passwordInput}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldClass()}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" busy={busy} size="page">
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </EarlyForm>
      <GoogleSignInButton
        next={query?.get("next") ?? null}
        onFailed={setFailed}
      />
    </>
  );
}
