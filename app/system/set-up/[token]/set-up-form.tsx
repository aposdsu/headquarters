"use client";

import { useRef, useState } from "react";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { checkNewPassword, type NewPasswordErrors } from "@/lib/new-password";
import { within15s } from "@/lib/utils";
import { setPassword } from "./actions";

// Placeholder copy throughout, still to be worded by the Designer Agent; the
// fields are worded as the members' page to set a new password.

const EXPIRED =
  "This link has expired or was already used. Ask another system admin for a new one.";

export function SetUpForm({ token, email }: { token: string; email: string }) {
  const [fields, setFields] = useState({ password: "", confirm: "" });
  const [errors, setErrors] = useState<NewPasswordErrors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  const set = (key: keyof typeof fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    if (checked) setErrors(checkNewPassword(next));
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = checkNewPassword(fields);
    setChecked(true);
    setErrors(found);
    if (found.password || found.confirm) {
      (found.password ? passwordInput : confirmInput).current?.focus();
      return;
    }
    setBusy(true);
    const answer = await within15s(setPassword(token, fields.password)).catch(
      () => null,
    );
    if (answer?.ok) {
      // Replaces this page in the history, so Back can't reopen the link.
      window.location.replace("/system/sign-in");
      return;
    }
    setBusy(false);
    setFailed(
      answer?.ok === false && answer.error === "expired"
        ? EXPIRED
        : "Couldn't set your password. Check your connection and try again.",
    );
  }

  return (
    <AuthScreen
      heading="Set your password"
      line={`For the system admin ${email}. Then sign in and set up two-step sign-in.`}
    >
      {failed && (
        <Flash variant="danger" className="mt-4">
          {failed}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        Setting your password needs JavaScript. Turn it on in your browser to
        choose one.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={submit} noValidate className={panelClass}>
        <input
          type="email"
          name="username"
          autoComplete="username"
          value={email}
          readOnly
          hidden
        />
        <Field
          id="new-password"
          label="New password"
          hint="At least 8 characters."
          error={errors.password}
        >
          {(props) => (
            <input
              {...props}
              ref={passwordInput}
              type="password"
              autoComplete="new-password"
              value={fields.password}
              onChange={(e) => set("password")(e.target.value)}
              className={fieldClass(errors.password)}
            />
          )}
        </Field>
        <Field
          id="confirm-password"
          label="Confirm new password"
          error={errors.confirm}
        >
          {(props) => (
            <input
              {...props}
              ref={confirmInput}
              type="password"
              autoComplete="new-password"
              value={fields.confirm}
              onChange={(e) => set("confirm")(e.target.value)}
              className={fieldClass(errors.confirm)}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" busy={busy} size="page">
          {busy ? "Saving…" : "Set password"}
        </Button>
      </EarlyForm>
    </AuthScreen>
  );
}
