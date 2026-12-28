"use client";

import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CodeField } from "@/components/two-step";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { FormButtons } from "../../../../(shell)/members/form-buttons";
import { newCodes } from "../actions";
import { BOX, SaveNewCodes, TOO_MANY, useBackToAccount } from "../new-codes";

// New backup codes: the password and a code from the authenticator app, then
// the new codes. The old ones stop working.

const WRONG_PASSWORD = "That's not your password.";
const WRONG_CODE = "That code didn't work. Try the newest code in your app.";

export function MakeNewCodes() {
  const back = useBackToAccount();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<{ password?: string; code?: string }>(
    {},
  );
  const [flash, setFlash] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  if (codes) return <SaveNewCodes codes={codes} />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFlash(undefined);
    const empty = {
      ...(!password && { password: WRONG_PASSWORD }),
      ...(!code.trim() && { code: WRONG_CODE }),
    };
    if (empty.password || empty.code) return setErrors(empty);
    setBusy(true);
    const answer = await within15s(newCodes({ password, code })).catch(
      () => null,
    );
    setBusy(false);
    if (answer?.ok) return setCodes(answer.codes);
    if (answer?.error === "wrong-password") {
      setErrors({ password: WRONG_PASSWORD });
      setPassword("");
      document.getElementById("your-password")?.focus();
      return;
    }
    if (answer?.error === "wrong-code") {
      setErrors({ code: WRONG_CODE });
      setCode("");
      codeInput.current?.focus();
      return;
    }
    if (answer?.error === "too-many") return setFlash(TOO_MANY);
    // Placeholder copy, not yet worded by the designer.
    toast.error("Couldn't make new codes. Try again.");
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
          Making new codes needs your password and a code from your
          authenticator app.
        </p>
        <div className="flex flex-col gap-4 md:flex-row md:*:flex-1">
          <Field id="your-password" label="Password" error={errors.password}>
            {(props) => (
              <input
                {...props}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass(errors.password)}
              />
            )}
          </Field>
          <div>
            <CodeField
              label="Code"
              value={code}
              onChange={setCode}
              error={errors.code}
              input={codeInput}
            />
          </div>
        </div>
      </div>
      <FormButtons
        submit="Make new codes"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Making…"
        busy={busy}
        onCancel={() => back()}
      />
    </form>
  );
}
