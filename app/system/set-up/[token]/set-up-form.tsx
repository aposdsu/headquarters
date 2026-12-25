"use client";

import { useRef, useState } from "react";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import {
  checkName,
  NameFields,
  type NameErrors,
  type NameValues,
} from "@/components/system-admin-name-fields";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { checkNewPassword, type NewPasswordErrors } from "@/lib/new-password";
import { cn, within15s } from "@/lib/utils";
import { setUp } from "./actions";

export const EXPIRED =
  "This setup link has expired or was already used. Ask the system admin who added you for a new one.";

type Fields = NameValues & { password: string; confirm: string };

const check = (fields: Fields): NameErrors & NewPasswordErrors => ({
  ...checkName(fields),
  ...checkNewPassword(fields),
});

export function SetUpForm({
  token,
  email,
  appName,
  name,
}: {
  token: string;
  email: string;
  appName: string;
  /** The name they gave before, if they were reset. */
  name: NameValues;
}) {
  const [fields, setFields] = useState<Fields>({
    ...name,
    password: "",
    confirm: "",
  });
  const [errors, setErrors] = useState<NameErrors & NewPasswordErrors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const firstInput = useRef<HTMLInputElement>(null);
  const lastInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  const change = (next: Fields) => {
    setFields(next);
    if (checked) setErrors(check(next));
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const wrong = (
      [
        [found.firstName, firstInput],
        [found.lastName, lastInput],
        [found.password, passwordInput],
        [found.confirm, confirmInput],
      ] as const
    ).find(([error]) => error);
    if (wrong) {
      wrong[1].current?.focus();
      return;
    }
    setBusy(true);
    const answer = await within15s(
      setUp(token, {
        firstName: fields.firstName,
        lastName: fields.lastName,
        password: fields.password,
      }),
    ).catch(() => null);
    if (answer?.ok) {
      // Replaces this page in the history, so Back can't reopen the link.
      window.location.replace("/system/sign-in");
      return;
    }
    setBusy(false);
    if (answer?.ok === false && answer.error === "name") {
      setErrors({
        firstName: answer.fieldErrors.firstName?.[0],
        lastName: answer.fieldErrors.lastName?.[0],
      });
      return;
    }
    setFailed(
      answer?.ok === false && answer.error === "expired"
        ? EXPIRED
        : // Placeholder copy: the design doesn't word this failure yet.
          "Couldn't set up your account. Check your connection and try again.",
    );
  }

  return (
    <AuthScreen
      heading="Set up your account"
      line={`You're a system admin of ${appName}, as ${email}. Next you'll set up two-step sign-in.`}
    >
      {failed && (
        <Flash variant="danger" className="mt-4">
          {failed}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        {/* Placeholder copy, still to be worded by the Designer Agent. */}
        Setting up your account needs JavaScript. Turn it on in your browser to
        continue.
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
        <div className="flex flex-col gap-2">
          <NameFields
            values={fields}
            errors={errors}
            onChange={(next) => change({ ...fields, ...next })}
            firstRef={firstInput}
            lastRef={lastInput}
          />
          <p className={cn("text-fg-muted", TYPE.small)}>
            Other system admins see it, and so does the audit log next to what
            you change.
          </p>
        </div>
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
              onChange={(e) => change({ ...fields, password: e.target.value })}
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
              onChange={(e) => change({ ...fields, confirm: e.target.value })}
              className={fieldClass(errors.confirm)}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" busy={busy} size="page">
          Set up account
        </Button>
      </EarlyForm>
    </AuthScreen>
  );
}
