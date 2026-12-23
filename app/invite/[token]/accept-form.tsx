"use client";

import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { useRef, useState } from "react";
import { panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/new-password";
import { within15s } from "@/lib/utils";
import { accept } from "./actions";

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const wrong =
      password.length < MIN_PASSWORD_LENGTH
        ? "Use at least 8 characters."
        : password.length > MAX_PASSWORD_LENGTH
          ? // Placeholder copy, not yet worded by the designer.
            "Use 128 characters or fewer."
          : undefined;
    setError(wrong);
    if (wrong) {
      input.current?.focus();
      return;
    }
    setBusy(true);
    setFailed(undefined);
    try {
      const result = await within15s(accept({ token, password }));
      if (result.ok) {
        // A full load, so the new session's cookie is sent; replaces this
        // page, so Back can't return to a used link.
        window.location.replace(result.next);
        return;
      }
      if (result.error === "not-found") {
        // The link stopped working since the page was opened; say why.
        window.location.reload();
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setError(result.fieldErrors.password?.[0]);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      setFailed(
        "Couldn't create your account. Check your connection and try again.",
      );
    }
    setBusy(false);
  }

  return (
    <>
      {failed && (
        <Flash variant="danger" className="mt-4">
          {failed}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        Creating your account needs JavaScript. Turn it on in your browser to
        set a password.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={submit} noValidate className={panelClass}>
        {/* For password managers: which account this password is for. */}
        <input
          type="email"
          autoComplete="username"
          value={email}
          readOnly
          hidden
        />
        <Field
          id="password"
          label="Password"
          hint="At least 8 characters."
          error={error}
        >
          {(props) => (
            <input
              {...props}
              ref={input}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
          {/* "Creating account…" is placeholder copy. */}
          {busy ? "Creating account…" : "Create account"}
        </Button>
      </EarlyForm>
    </>
  );
}
