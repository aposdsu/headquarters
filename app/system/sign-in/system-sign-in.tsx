"use client";

import { ChevronDown, KeyRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  authLinkClass,
  AuthScreen,
  panelClass,
} from "@/components/auth-screen";
import { BackupCodes, CodeToCopy } from "@/components/codes";
import { QrCode } from "@/components/qr-code";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Toaster } from "@/components/ui/toaster";
import { TYPE } from "@/components/ui/type";
import {
  looksLikeEmail,
  postAuth,
  SYSTEM_LOGIN,
  SYSTEM_LOGIN_HEADER,
} from "@/lib/sign-in";
import { cn } from "@/lib/utils";

// The system admin's sign-in, all on one page: the password, then either the
// two-step code or, at the first sign-in (and after a reset), setting up an
// authenticator app and saving the backup codes. Every step posts to Better
// Auth from the browser, so its limits on tries apply. Until setup is done the
// session opens nothing: the system admin's pages send it back here.

const SYSTEM = { [SYSTEM_LOGIN_HEADER]: SYSTEM_LOGIN };
const WRONG = "Incorrect email or password.";
const WRONG_CODE = "That code didn't work. Try the newest code in the app.";
const TOO_MANY = "Too many tries. Try again in a few minutes.";
// Placeholder copy, not yet worded by the designer.
const OFFLINE = "Couldn't sign in. Check your connection and try again.";

type Step =
  | { name: "password" }
  | { name: "code"; backup: boolean }
  | { name: "setup"; uri: string; codes: string[] }
  | { name: "codes"; codes: string[] };

const failure = (status: number) =>
  status === 429 ? TOO_MANY : status === 0 || status >= 500 ? OFFLINE : null;

export function SystemSignIn({ heading }: { heading: string }) {
  const [step, setStep] = useState<Step>({ name: "password" });
  const [flash, setFlash] = useState<string>();
  const first = useRef(true);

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
    password: { heading, line: undefined },
    code: {
      heading: "Two-step sign-in",
      line:
        step.name === "code" && step.backup
          ? // Placeholder copy, not yet worded by the designer.
            "Enter one of your backup codes."
          : "Enter the 6-digit code from your authenticator app.",
    },
    setup: {
      heading: "Set up two-step sign-in",
      line: "Your account needs it before you continue.",
    },
    codes: { heading: "Save your backup codes", line: undefined },
  }[step.name];

  return (
    <AuthScreen heading={screen.heading} line={screen.line}>
      {flash && (
        <Flash variant="danger" className="mt-4">
          {flash}
        </Flash>
      )}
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
          key={String(step.backup)}
          backup={step.backup}
          onSwitch={() => setStep({ name: "code", backup: !step.backup })}
          onFlash={setFlash}
          onExpired={restart}
        />
      )}
      {step.name === "setup" && (
        <SetupStep
          uri={step.uri}
          onFlash={setFlash}
          onVerified={() => {
            setFlash(undefined);
            setStep({ name: "codes", codes: step.codes });
          }}
          onSignedOut={() => restart()}
        />
      )}
      {step.name === "codes" && <CodesStep codes={step.codes} />}
      <Toaster />
    </AuthScreen>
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
      SYSTEM,
    );
    if (answer.ok) {
      const data = answer.data as { twoFactorRedirect?: boolean } | null;
      if (data?.twoFactorRedirect) {
        onSignedIn({ name: "code", backup: false });
        return;
      }
      // Not set up yet: start setup with the password just typed, so it
      // isn't asked for twice.
      const setup = await postAuth("/two-factor/enable", { password });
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
    // POST, so without JavaScript a password never lands in the address.
    <form method="post" onSubmit={signIn} noValidate className={panelClass}>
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
      <Field id="password" label="Password">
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
      <Button
        type="submit"
        variant="primary"
        busy={busy}
        className="h-10 w-full lg:h-10"
      >
        {/* "Signing in…" is placeholder copy. */}
        {busy ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

/** The two-step step's code field: mono, 16px, filled in by the phone's keyboard. */
function CodeField({
  label,
  backup = false,
  value,
  onChange,
  error,
  input,
}: {
  label: string;
  backup?: boolean;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  input: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <Field id="code" label={label} error={error}>
      {(props) => (
        <input
          {...props}
          ref={input}
          inputMode={backup ? "text" : "numeric"}
          autoComplete={backup ? "off" : "one-time-code"}
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            fieldClass(error),
            "font-mono text-base leading-6 lg:text-base lg:leading-6",
          )}
        />
      )}
    </Field>
  );
}

/**
 * Checks a code with Better Auth. Gives the field's error, or the flash's
 * message, or nothing when the code was right.
 */
async function checkCode(path: string, code: string) {
  const answer = await postAuth(path, { code: code.replace(/\s/g, "") });
  if (answer.ok) return { ok: true as const };
  const general = failure(answer.status);
  if (general) return { ok: false as const, flash: general };
  if (
    answer.code === "INVALID_TWO_FACTOR_COOKIE" ||
    answer.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
  ) {
    return { ok: false as const, expired: true };
  }
  return { ok: false as const, wrong: true };
}

function CodeStep({
  backup,
  onSwitch,
  onFlash,
  onExpired,
}: {
  backup: boolean;
  onSwitch: () => void;
  onFlash: (message: string | undefined) => void;
  onExpired: (message: string) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await checkCode(
      backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp",
      code,
    );
    if (result.ok) {
      // A full load, so the system admin's pages read the new session.
      window.location.replace("/system");
      return;
    }
    setBusy(false);
    if (result.expired) {
      // Placeholder copy, not yet worded by the designer: the step lasts 10
      // minutes and allows 5 tries.
      onExpired("Sign in again to get a new code.");
      return;
    }
    onFlash(result.flash);
    if (result.wrong) {
      // Better Auth doesn't say whether a backup code was used or mistyped.
      setError(backup ? "That code has already been used." : WRONG_CODE);
      setCode("");
    }
    input.current?.focus();
  }

  return (
    <>
      <form method="post" onSubmit={verify} noValidate className={panelClass}>
        <CodeField
          label={backup ? "Backup code" : "Code"}
          backup={backup}
          value={code}
          onChange={setCode}
          error={error}
          input={input}
        />
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          className="h-10 w-full lg:h-10"
        >
          Verify
        </Button>
      </form>
      <p className={cn("mt-4 text-center", TYPE.small)}>
        <button type="button" onClick={onSwitch} className={authLinkClass}>
          {backup
            ? // Placeholder copy, not yet worded by the designer.
              "Use your authenticator app"
            : "Use a backup code"}
        </button>
      </p>
    </>
  );
}

function SetupStep({
  uri,
  onFlash,
  onVerified,
  onSignedOut,
}: {
  uri: string;
  onFlash: (message: string | undefined) => void;
  onVerified: () => void;
  onSignedOut: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const key = new URL(uri).searchParams.get("secret") ?? "";

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await checkCode("/two-factor/verify-totp", code);
    if (result.ok) {
      onVerified();
      return;
    }
    setBusy(false);
    onFlash(result.flash);
    if (!result.flash) {
      setError(WRONG_CODE);
      setCode("");
    }
    input.current?.focus();
  }

  async function signOut() {
    const ended = await postAuth("/sign-out", {});
    if (ended.ok) onSignedOut();
    else onFlash(OFFLINE);
  }

  return (
    <>
      <form method="post" onSubmit={verify} noValidate className={panelClass}>
        {/* Phones and tablets: the authenticator app is usually on this
              device, which can't scan its own screen. */}
        <p className="lg:hidden">
          <strong>1.</strong> Add HQ to your authenticator app, such as Google
          Authenticator.
        </p>
        <p className="hidden lg:block">
          <strong>1.</strong> Scan this code with an authenticator app, such as
          Google Authenticator.
        </p>
        <a
          href={uri}
          className={buttonClass("default", "control", "w-full lg:hidden")}
        >
          <KeyRound aria-hidden />
          Add to authenticator app
        </a>
        <QrCode value={uri} className="mx-auto hidden lg:block" />
        <div className="flex flex-col gap-2">
          <p className={cn("text-fg-muted", TYPE.small)}>
            <span className="lg:hidden">Or enter this key in the app:</span>
            <span className="hidden lg:inline">
              Can&apos;t scan it? Enter this key in the app:
            </span>
          </p>
          <CodeToCopy code={key} label="Copy key" />
        </div>
        <div className="lg:hidden">
          <button
            type="button"
            aria-expanded={showQr}
            onClick={() => setShowQr(!showQr)}
            className={cn(authLinkClass, "flex items-center gap-1 text-left")}
          >
            Setting up on another device? Show QR code
            <ChevronDown
              aria-hidden
              className={cn("size-4 shrink-0", showQr && "rotate-180")}
            />
          </button>
          {showQr && <QrCode value={uri} className="mx-auto mt-4" />}
        </div>
        <hr className="border-border-default" />
        <p>
          <strong>2.</strong> Enter the 6-digit code the app shows.
        </p>
        <CodeField
          label="Code"
          value={code}
          onChange={setCode}
          error={error}
          input={input}
        />
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          className="h-10 w-full lg:h-10"
        >
          Verify
        </Button>
      </form>
      <p className={cn("mt-4 text-center", TYPE.small)}>
        <button type="button" onClick={signOut} className={authLinkClass}>
          Sign out
        </button>
      </p>
    </>
  );
}

function CodesStep({ codes }: { codes: string[] }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className={panelClass}>
      <p>
        If you lose your phone, each code signs you in once. Keep them somewhere
        safe, like a password manager.
      </p>
      <BackupCodes codes={codes} />
      <CheckboxRow checked={saved} onCheckedChange={setSaved}>
        I&apos;ve saved my backup codes
      </CheckboxRow>
      <Button
        variant="primary"
        disabled={!saved}
        // A full load, so the system admin's pages read the new session.
        onClick={() => window.location.replace("/system")}
        className="h-10 w-full lg:h-10"
      >
        Continue
      </Button>
    </div>
  );
}
