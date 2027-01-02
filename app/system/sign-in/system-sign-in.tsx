"use client";

import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  AuthScreen,
  authLinkClass,
  panelClass,
} from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import {
  AuthenticatorSetup,
  AuthPath,
  BackupCodesStep,
  codeLine,
  CodeStep,
  failure,
  OFFLINE,
  openCode,
  SignOutLink,
  type CodeMode,
} from "@/components/two-step";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Toaster } from "@/components/ui/toaster";
import { useQuery } from "@/lib/use-query";
import { dropKept } from "@/lib/kept-forms";
import {
  localPath,
  looksLikeEmail,
  postAuth,
  SYSTEM_AUTH_PATH,
} from "@/lib/sign-in";
import { rememberTimeZone } from "./remember-time-zone";

// The system admin's sign-in, all on one page: the password, then either the
// two-step code or, at the first sign-in (and after a reset), setting up an
// authenticator app and saving the backup codes. Every step posts to Better
// Auth from the browser (the system admins' own, apart from members'), so its
// limits on tries apply. Until setup is done the
// session opens nothing: the system admin's pages send it back here.

const WRONG = "Incorrect email or password.";
/** The system admin's only kind: an authenticator app, always. */
const METHODS = { app: true, backup: true, email: false };

type Step =
  | { name: "password" }
  | { name: "code"; mode: CodeMode }
  | { name: "setup"; uri: string; codes: string[] }
  | { name: "codes"; codes: string[] };

/** The system page to open after signing in: `next`, or the first one. */
function nextPage(): string {
  const next = localPath(
    new URLSearchParams(window.location.search).get("next"),
  );
  return next.startsWith("/system/") ? next : "/system";
}

// A full load, so the system admin's pages read the new session. A new copy
// takes this browser's time zone first; signing in never waits on it long.
async function open() {
  await Promise.race([
    rememberTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(
      () => undefined,
    ),
    new Promise((done) => setTimeout(done, 3000)),
  ]);
  window.location.replace(nextPage());
}

export function SystemSignIn({ heading }: { heading: React.ReactNode }) {
  const query = useQuery();
  const [step, setStep] = useState<Step>({ name: "password" });
  const [flash, setFlash] = useState<React.ReactNode>();
  const first = useRef(true);

  // What was typed before being signed out is only for the page signing in
  // goes back to.
  useEffect(() => dropKept(sessionStorage, nextPage()), []);

  // Each new step is announced from its heading.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById("page-title")?.focus();
  }, [step.name]);

  const restart = (message?: string) => {
    setFlash(message);
    setStep({ name: "password" });
  };

  const screen = {
    password: {
      heading,
      line: (
        <>
          For system admins. Members and officers use the{" "}
          <Link href="/" className="text-link underline">
            main sign-in page
          </Link>
          .
        </>
      ),
    },
    code: {
      heading: "Two-step sign-in",
      line: step.name === "code" ? codeLine(openCode(step.mode)) : undefined,
    },
    setup: {
      heading: "Set up two-step sign-in",
      line: "Required for your account.",
    },
    codes: { heading: "Save your backup codes", line: undefined },
  }[step.name];

  return (
    <AuthPath value={SYSTEM_AUTH_PATH}>
      <AuthScreen heading={screen.heading} line={screen.line}>
        {flash ? (
          <Flash variant="danger" className="mt-4">
            {flash}
          </Flash>
        ) : (
          step.name === "password" &&
          query?.get("password") === "set" && (
            <Flash variant="success" className="mt-4">
              Your password is set. Sign in with it now.
            </Flash>
          )
        )}
        <NeedsJavaScriptNote>
          This page needs JavaScript. Turn it on in your browser.
        </NeedsJavaScriptNote>
        {step.name === "password" && (
          <PasswordStep
            onFlash={setFlash}
            onSignedIn={(next) => {
              setFlash(undefined);
              setStep(next);
            }}
          />
        )}
        {step.name === "code" && (
          <CodeStep
            step={openCode(step.mode)}
            methods={METHODS}
            onMode={(mode) => setStep({ name: "code", mode })}
            onDone={open}
            onFlash={setFlash}
            onExpired={restart}
          />
        )}
        {step.name === "setup" && (
          <>
            <AuthenticatorSetup
              uri={step.uri}
              onFlash={setFlash}
              onVerified={() => {
                setFlash(undefined);
                setStep({ name: "codes", codes: step.codes });
              }}
            />
            <SignOutLink onFlash={setFlash} onSignedOut={() => restart()} />
          </>
        )}
        {step.name === "codes" && (
          <BackupCodesStep codes={step.codes} button="Continue" onDone={open} />
        )}
        <Toaster />
      </AuthScreen>
    </AuthPath>
  );
}

function PasswordStep({
  onFlash,
  onSignedIn,
}: {
  onFlash: (message: string) => void;
  onSignedIn: (next: Step) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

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
    const answer = await postAuth(
      "/sign-in/email",
      { email: email.trim(), password },
      {},
      SYSTEM_AUTH_PATH,
    );
    if (answer.ok) {
      const data = answer.data as { twoFactorRedirect?: boolean } | null;
      if (data?.twoFactorRedirect) {
        onSignedIn({ name: "code", mode: "app" });
        return;
      }
      // Not set up yet: start setup with the password just typed, so it
      // isn't asked for twice.
      const setup = await postAuth(
        "/two-factor/enable",
        { password },
        {},
        SYSTEM_AUTH_PATH,
      );
      if (setup.ok) {
        const { totpURI, backupCodes } = setup.data as {
          totpURI: string;
          backupCodes: string[];
        };
        onSignedIn({ name: "setup", uri: totpURI, codes: backupCodes });
        return;
      }
      setBusy(false);
      onFlash(failure(setup.status) ?? OFFLINE);
      return;
    }
    setBusy(false);
    setPassword("");
    onFlash(failure(answer.status) ?? WRONG);
    passwordInput.current?.focus();
  }

  return (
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
          <Link href="/system/forgot-password" className={authLinkClass}>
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
        {/* "Signing in…" is placeholder copy. */}
        {busy ? "Signing in…" : "Sign in"}
      </Button>
    </EarlyForm>
  );
}
