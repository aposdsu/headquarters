"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { cn, within15s } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { requestNewEmail } from "../actions";

// Change email: the new address and the password. HQ emails a link to the
// new address; nothing changes until it's opened.

type Fields = { email: string; password: string };
type Errors = Partial<Record<keyof Fields, string>>;

const ORDER = ["email", "password"] as const;
const IDS = { email: "new-email", password: "password" };
const BACK = "/settings/account";

export const ChangeEmailForm = startsAfresh(OpenChangeEmailForm);

function OpenChangeEmailForm() {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>({ email: "", password: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // The password alone isn't worth keeping.
  const leaving = useAskBeforeLeaving({
    typed: fields.email.trim(),
    saving: busy,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setBusy(false));
  const focusRefused = useRefusedField();

  const set = (key: keyof Fields) => (value: string) =>
    setFields((f) => ({ ...f, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await within15s(requestNewEmail(fields));
      if (result.ok) {
        toast.success(result.data.waiting ? "Link sent." : "Saved.");
        leaving.saved();
        router.push(BACK);
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      const found: Errors = {
        email: result.fieldErrors.email?.[0],
        password: result.fieldErrors.password?.[0],
      };
      setErrors(found);
      // A wrong password is emptied; the address stays as typed.
      if (found.password) set("password")("");
      const first = ORDER.find((k) => found[k]);
      if (first) focusRefused(IDS[first]);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={busy}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {busy ? "Sending…" : "Send link"}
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
      {leaving.question}
      <p className={cn("-mt-2 text-fg-muted", TYPE.small)}>
        You sign in with this address. It changes once you open the link we send
        to the new one.
      </p>
      {failed && (
        <Flash variant="danger" className="mt-4">
          {/* Placeholder copy, not yet worded by the designer. */}
          Couldn&apos;t send the link. Try again.
        </Flash>
      )}
      <div className="mt-4 flex flex-col gap-4">
        <Field id={IDS.email} label="New email" error={errors.email}>
          {(props) => (
            <input
              {...props}
              type="email"
              autoComplete="email"
              value={fields.email}
              onChange={(e) => set("email")(e.target.value)}
              className={fieldClass(errors.email)}
            />
          )}
        </Field>
        <Field id={IDS.password} label="Password" error={errors.password}>
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="current-password"
              value={fields.password}
              onChange={(e) => set("password")(e.target.value)}
              className={fieldClass(errors.password)}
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
