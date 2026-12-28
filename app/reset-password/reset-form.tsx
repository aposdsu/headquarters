"use client";

import Link from "next/link";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { useRef, useState } from "react";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { postAuth } from "@/lib/sign-in";
import { TYPE } from "@/components/ui/type";
import { useGoogleSwitches } from "@/lib/use-google-sign-in-on";
import { useQuery } from "@/lib/use-query";
import { cn } from "@/lib/utils";
import { checkNewPassword, type NewPasswordErrors } from "@/lib/new-password";

// The emailed link goes to Better
// Auth, which checks the token and sends the browser here with `?token=`, or
// with `?error=INVALID_TOKEN` once it has expired or been used.

export function ResetForm() {
  const query = useQuery();
  const google = useGoogleSwitches();
  const [expired, setExpired] = useState(false);
  const [fields, setFields] = useState({ password: "", confirm: "" });
  const [errors, setErrors] = useState<NewPasswordErrors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  const token = query?.get("token");
  // An officer's reset has a link that works for longer.
  const byOfficer = query?.get("reset") === "officer";
  // Once the address is read: Better Auth's error, or no token at all.
  const linkGone =
    expired || (query !== null && (query.has("error") || !token));

  if (linkGone) {
    return (
      <AuthScreen
        heading="This link has expired"
        line={`Links to set a new password work for ${byOfficer ? "24 hours" : "1 hour"}, and only once.`}
      >
        <Link
          href="/forgot-password"
          className={buttonClass("primary", "page", "mt-4")}
        >
          Email me a new link
        </Link>
      </AuthScreen>
    );
  }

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
    if (!token) {
      setExpired(true);
      return;
    }
    setBusy(true);
    const answer = await postAuth("/reset-password", {
      token,
      newPassword: fields.password,
    });
    if (answer.ok) {
      // Replaces this page in the history, so Back can't reopen the token.
      window.location.replace("/?password=set");
      return;
    }
    setBusy(false);
    if (answer.code === "INVALID_TOKEN") {
      setExpired(true);
      return;
    }
    setFailed(
      answer.status === 429
        ? "Too many tries. Try again in a few minutes."
        : answer.status === 0
          ? "Couldn't set your password. Check your connection and try again."
          : "Couldn't set your password. Try again.",
    );
  }

  const problems = [errors.password, errors.confirm].filter(Boolean).length;
  return (
    <AuthScreen
      heading="Set a new password"
      line={
        byOfficer
          ? "An officer reset your password, so set a new one to sign in."
          : undefined
      }
    >
      {(google.signIn || google.calendar) && (
        <p className={cn("mt-1 text-center text-fg-muted", TYPE.small)}>
          {google.signIn && google.calendar
            ? "A new password disconnects Google sign-in and Google Calendar, if you use them. You can connect them again afterwards, in Settings."
            : google.signIn
              ? "If you sign in with Google, a new password disconnects it. You can connect it again afterwards, in Settings, under Account."
              : "A new password disconnects Google Calendar, if you connected it. You can connect it again afterwards, in Settings, under Google Calendar."}
        </p>
      )}
      {(failed || problems > 1) && (
        <Flash variant="danger" className="mt-4">
          {failed ?? `Fix ${problems} problems before saving.`}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        Setting a new password needs JavaScript. Turn it on in your browser to
        choose one.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={submit} noValidate className={panelClass}>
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
