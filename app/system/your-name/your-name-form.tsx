"use client";

import { useRef, useState } from "react";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import {
  checkName,
  NameFields,
  type NameErrors,
} from "@/components/system-admin-name-fields";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { saveYourName } from "./actions";

export function YourNameForm() {
  const [values, setValues] = useState({ firstName: "", lastName: "" });
  const [errors, setErrors] = useState<NameErrors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const last = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = checkName(values);
    setChecked(true);
    setErrors(found);
    if (found.firstName || found.lastName) {
      (found.firstName ? first : last).current?.focus();
      return;
    }
    setBusy(true);
    const answer = await within15s(saveYourName(values)).catch(() => null);
    if (answer?.ok) {
      window.location.replace("/system");
      return;
    }
    setBusy(false);
    if (answer?.ok === false && answer.error === "not-signed-in") {
      window.location.replace("/system/sign-in");
      return;
    }
    if (answer?.ok === false && answer.error === "invalid-input") {
      setErrors({
        firstName: answer.fieldErrors.firstName?.[0],
        lastName: answer.fieldErrors.lastName?.[0],
      });
      return;
    }
    setFailed(true);
  }

  return (
    <AuthScreen
      heading="What's your name?"
      line="System admins now show by name, so others know who changed what. You'll only be asked once."
    >
      {failed && (
        <Flash variant="danger" className="mt-4">
          {/* Placeholder copy: the design doesn't word this failure yet. */}
          Couldn&apos;t save your name. Check your connection and try again.
        </Flash>
      )}
      <NeedsJavaScriptNote>
        {/* Placeholder copy, as the setup page's. */}
        Giving your name needs JavaScript. Turn it on in your browser to
        continue.
      </NeedsJavaScriptNote>
      <EarlyForm onSubmit={submit} noValidate className={panelClass}>
        <NameFields
          values={values}
          errors={errors}
          onChange={(next) => {
            setValues(next);
            if (checked) setErrors(checkName(next));
          }}
          firstRef={first}
          lastRef={last}
        />
        <Button type="submit" variant="primary" busy={busy} size="page">
          Continue
        </Button>
      </EarlyForm>
    </AuthScreen>
  );
}
