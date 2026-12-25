"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { checkNewPassword } from "@/lib/new-password";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../../../../(shell)/members/form-buttons";
import { changePassword } from "../actions";

// Change password: the current one, then the new one twice. Every other
// device is signed out; this one stays signed in.

type Fields = { current: string; password: string; confirm: string };
type Errors = Partial<Record<keyof Fields, string>>;

const ORDER = ["current", "password", "confirm"] as const;
const IDS = {
  current: "current-password",
  password: "new-password",
  confirm: "confirm-password",
};
const BACK = "/system/settings/account";
const WRONG = "That's not your current password.";
const TOO_MANY = "Too many tries. Try again in a few minutes.";

function check(fields: Fields): Errors {
  const { password, confirm } = checkNewPassword(
    fields,
    "The new passwords don't match.",
  );
  return {
    ...(!fields.current && { current: WRONG }),
    ...(password && { password }),
    ...(confirm && { confirm }),
  };
}

export function ChangePasswordForm({ email }: { email: string }) {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>({
    current: "",
    password: "",
    confirm: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const focusWrong = useRefusedField();

  const set = (key: keyof Fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    if (checked) setErrors(check(next));
  };

  /** Shows the errors, empties the fields that have one and keeps the rest. */
  function show(found: Errors) {
    setErrors(found);
    setFields((f) => {
      const kept = { ...f };
      for (const key of ORDER) if (found[key]) kept[key] = "";
      return kept;
    });
    const first = ORDER.find((k) => found[k]);
    if (first) focusWrong(IDS[first]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    setFailed(undefined);
    const found = check(fields);
    if (Object.values(found).some(Boolean)) return show(found);
    setBusy(true);
    const answer = await within15s(
      changePassword({ current: fields.current, password: fields.password }),
    ).catch(() => null);
    setBusy(false);
    if (answer?.ok) {
      toast.success(
        "Password changed. You were signed out on your other devices.",
      );
      router.push(BACK);
      router.refresh();
      return;
    }
    if (answer?.error === "wrong-password") return show({ current: WRONG });
    if (answer?.error === "too-short")
      return show({ password: "Use at least 8 characters." });
    if (answer?.error === "too-many") return setFailed(TOO_MANY);
    if (answer?.error === "too-many-today") {
      // Placeholder copy, as a member's daily limit on changing it.
      return setFailed(
        "You've reached today's limit for changing your password. Try again tomorrow.",
      );
    }
    toast.error("Couldn't change your password. Try again.");
  }

  const problems = ORDER.filter((k) => errors[k]);
  const field = (
    key: keyof Fields,
    label: string,
    autoComplete: string,
    hint?: string,
  ) => (
    <Field id={IDS[key]} label={label} hint={hint} error={errors[key]}>
      {(props) => (
        <input
          {...props}
          type="password"
          autoComplete={autoComplete}
          value={fields[key]}
          onChange={(e) => set(key)(e.target.value)}
          className={fieldClass(errors[key])}
        />
      )}
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate>
      {(failed || problems.length > 1) && (
        <Flash variant="danger" className="mb-4">
          {failed ?? (
            <>
              Fix {problems.length} problems before saving.
              <ul className="mt-1">
                {problems.map((k) => (
                  <li key={k}>
                    <a
                      href={`#${IDS[k]}`}
                      onClick={(e) => {
                        e.preventDefault();
                        focusField(IDS[k]);
                      }}
                      className="inline-block py-3 text-link underline lg:py-0"
                    >
                      {errors[k]}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Flash>
      )}
      <div className="flex flex-col gap-4">
        {/* For password managers, which save the new password with it. */}
        <input
          type="email"
          name="username"
          autoComplete="username"
          value={email}
          readOnly
          hidden
        />
        {field("current", "Current password", "current-password")}
        {field(
          "password",
          "New password",
          "new-password",
          "At least 8 characters.",
        )}
        {field("confirm", "Confirm new password", "new-password")}
        <p className={cn("text-fg-muted", TYPE.small)}>
          Changing it signs you out on your other devices. Two-step sign-in
          stays as it is.
        </p>
      </div>
      <FormButtons
        submit="Change password"
        busy={busy}
        busyLabel="Changing…"
        onCancel={() => router.push(BACK)}
      />
    </form>
  );
}
