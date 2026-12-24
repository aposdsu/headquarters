"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EarlyForm } from "@/components/early-form";
import { startsAfresh } from "@/components/starts-afresh";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { Flash } from "@/components/ui/flash";
import { checkNewPassword } from "@/lib/new-password";
import { pushDeviceHeader } from "@/lib/push-device";
import { FORGOT_EMAIL_KEY, postAuth, TOO_MANY_TODAY } from "@/lib/sign-in";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { cn, saved } from "@/lib/utils";
import { setFirstPassword } from "./actions";

// Change password. Better Auth checks the current password and, with
// revokeOtherSessions, signs out every other device while keeping this one.

type Fields = { current: string; password: string; confirm: string };
type Errors = Partial<Record<keyof Fields, string>>;

const ORDER = ["current", "password", "confirm"] as const;
const IDS = {
  current: "current-password",
  password: "new-password",
  confirm: "confirm-password",
};
const BACK = "/settings/account";

function check(fields: Fields, hasPassword: boolean): Errors {
  const { password, confirm } = checkNewPassword(
    fields,
    "The new passwords don't match.",
  );
  return {
    ...(hasPassword &&
      !fields.current && { current: "That's not your current password." }),
    ...(password && { password }),
    ...(confirm && { confirm }),
  };
}

/** It never asks before it's left: a password is typed again anyway. */
export const ChangePasswordForm = startsAfresh(OpenChangePasswordForm);

function OpenChangePasswordForm({
  email,
  hasPassword,
  hasGoogle,
}: {
  email: string;
  /** False for a member who connected Google first: they set a password, with no current one to give. */
  hasPassword: boolean;
  hasGoogle: boolean;
}) {
  const router = useRouter();
  const empty = { current: "", password: "", confirm: "" };
  const [fields, setFields] = useState<Fields>(empty);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const focusWrong = useRefusedField();

  const set = (key: keyof Fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    if (checked) setErrors(check(next, hasPassword));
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    setFailed(undefined);
    const found = check(fields, hasPassword);
    if (Object.keys(found).length) {
      show(found);
      return;
    }
    setBusy(true);
    if (!hasPassword) {
      const set = await saved(setFirstPassword(fields.password));
      setBusy(false);
      if (set) {
        toast.success("Password set.");
        router.push(BACK);
        router.refresh();
      } else {
        // Placeholder copy, not yet worded by the designer.
        setFailed("Couldn't set your password. Try again.");
      }
      return;
    }
    const answer = await postAuth(
      "/change-password",
      {
        currentPassword: fields.current,
        newPassword: fields.password,
        revokeOtherSessions: true,
      },
      // The one device that keeps push.
      await pushDeviceHeader(),
    );
    setBusy(false);
    if (answer.ok) {
      toast.success(
        "Password changed. You're signed out on your other devices.",
      );
      router.push(BACK);
      router.refresh();
      return;
    }
    if (answer.code === "INVALID_PASSWORD") {
      show({ current: "That's not your current password." });
      return;
    }
    setFailed(
      answer.status === 429
        ? answer.code === TOO_MANY_TODAY
          ? "You've reached today's limit for changing your password. Try again tomorrow."
          : "Too many tries. Try again in a few minutes."
        : // Placeholder copy, not yet worded by the designer.
          "Couldn't change your password. Try again.",
    );
  }

  const problems = ORDER.filter((k) => errors[k]);
  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={busy}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {hasPassword
          ? busy
            ? "Changing…"
            : "Change password"
          : busy
            ? "Setting…"
            : "Set password"}
      </Button>
      <Link
        href={BACK}
        className={cn(
          "inline-flex items-center justify-center rounded-md px-4 font-medium hover:bg-control-hover",
          bar ? "h-11 font-semibold" : "h-9 md:h-10 lg:h-8 lg:px-3",
        )}
      >
        Cancel
      </Link>
    </>
  );

  return (
    <EarlyForm onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      <p className={cn("-mt-2 text-fg-muted", TYPE.small)}>
        {hasPassword
          ? "Changing it signs you out of HQ on your other devices."
          : `Then you can sign in with your email and this password${hasGoogle ? ", as well as with Google" : ""}.`}
      </p>
      {(failed || problems.length > 1) && (
        <Flash variant="danger" className="mt-4">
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
      <div className="mt-4 flex flex-col gap-4">
        {/* For password managers, which save the new password with it. */}
        <input
          type="email"
          name="username"
          autoComplete="username"
          value={email}
          readOnly
          hidden
        />
        {hasPassword && (
          <Field
            id={IDS.current}
            label="Current password"
            error={errors.current}
            aside={
              <Link
                href="/forgot-password"
                onClick={() => sessionStorage.setItem(FORGOT_EMAIL_KEY, email)}
                className="text-link hover:underline"
              >
                Forgot password?
              </Link>
            }
          >
            {(props) => (
              <input
                {...props}
                type="password"
                autoComplete="current-password"
                value={fields.current}
                onChange={(e) => set("current")(e.target.value)}
                className={fieldClass(errors.current)}
              />
            )}
          </Field>
        )}
        <Field
          id={IDS.password}
          label="New password"
          hint="At least 8 characters."
          error={errors.password}
        >
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="new-password"
              value={fields.password}
              onChange={(e) => set("password")(e.target.value)}
              className={fieldClass(errors.password)}
            />
          )}
        </Field>
        <Field
          id={IDS.confirm}
          label="Confirm new password"
          error={errors.confirm}
        >
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="new-password"
              value={fields.confirm}
              onChange={(e) => set("confirm")(e.target.value)}
              className={fieldClass(errors.confirm)}
            />
          )}
        </Field>
      </div>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>
    </EarlyForm>
  );
}
