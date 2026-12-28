"use client";

import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AuthenticatorKey, CodeField } from "@/components/two-step";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { FormButtons } from "../../../../(shell)/members/form-buttons";
import { finishAgain, startAgain } from "../actions";
import { BOX, SaveNewCodes, TOO_MANY, useBackToAccount } from "../new-codes";

// Setting two-step sign-in up again: the password first, then a new
// authenticator app and its first code, then new backup codes. Leaving before
// Verify keeps the old app and codes.

const WRONG_CODE =
  "That code didn't work. Check the time on your phone is set automatically, then try the newest code.";
// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't set up two-step sign-in. Try again.";

type Step =
  | { at: "password" }
  | { at: "app"; uri: string }
  | { at: "codes"; codes: string[] };

// Placeholder copy: five wrong codes for the new key start again from the
// password.
const CODES_RAN_OUT =
  "Too many wrong codes. Enter your password to start again.";

export function SetUpAgain() {
  const [step, setStep] = useState<Step>({ at: "password" });
  // Why it went back to the password, when it did.
  const [again, setAgain] = useState<string>();
  if (step.at === "password")
    return (
      <PasswordStep
        flash={again}
        onDone={(uri) => {
          setAgain(undefined);
          setStep({ at: "app", uri });
        }}
      />
    );
  if (step.at === "app")
    return (
      <AppStep
        uri={step.uri}
        onDone={(codes) => setStep({ at: "codes", codes })}
        onTooMany={() => {
          setAgain(CODES_RAN_OUT);
          setStep({ at: "password" });
        }}
        onExpired={() => setStep({ at: "password" })}
      />
    );
  return <SaveNewCodes codes={step.codes} />;
}

function PasswordStep({
  flash: shown,
  onDone,
}: {
  /** A flash it opens with. */
  flash?: string;
  onDone: (uri: string) => void;
}) {
  const back = useBackToAccount();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [flash, setFlash] = useState(shown);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFlash(undefined);
    if (!password) return setError("That's not your password.");
    setBusy(true);
    const answer = await within15s(startAgain({ password })).catch(() => null);
    setBusy(false);
    if (answer?.ok) return onDone(answer.uri);
    if (answer?.error === "wrong-password") {
      setError("That's not your password.");
      setPassword("");
      document.getElementById("your-password")?.focus();
      return;
    }
    if (answer?.error === "too-many") return setFlash(TOO_MANY);
    toast.error(FAILED);
  }

  return (
    <form onSubmit={submit} noValidate>
      {flash && (
        <Flash variant="danger" className="mb-4">
          {flash}
        </Flash>
      )}
      <div className={BOX}>
        <p>
          To set up two-step sign-in again, enter your password first. Your old
          authenticator app and backup codes keep working until you finish.
        </p>
        <Field id="your-password" label="Password" error={error}>
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={fieldClass(error)}
            />
          )}
        </Field>
      </div>
      <FormButtons
        submit="Continue"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Checking…"
        busy={busy}
        onCancel={() => back()}
      />
    </form>
  );
}

function AppStep({
  uri,
  onDone,
  onTooMany,
  onExpired,
}: {
  uri: string;
  onDone: (codes: string[]) => void;
  onTooMany: () => void;
  onExpired: () => void;
}) {
  const back = useBackToAccount();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const answer = await within15s(finishAgain({ code })).catch(() => null);
    setBusy(false);
    if (answer?.ok) return onDone(answer.codes);
    if (answer?.error === "wrong-code") {
      setError(WRONG_CODE);
      setCode("");
      input.current?.focus();
      return;
    }
    if (answer?.error === "too-many") return onTooMany();
    if (answer?.error === "expired") {
      // Placeholder copy, not yet worded by the designer.
      toast.error("That took too long. Enter your password to start again.");
      return onExpired();
    }
    toast.error(FAILED);
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className={BOX}>
        <AuthenticatorKey uri={uri} inApp />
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
      </div>
      <FormButtons
        submit="Verify"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Verifying…"
        busy={busy}
        onCancel={() => back()}
      />
    </form>
  );
}
