"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { onRestored } from "@/lib/navigation";
import type { AuthAnswer } from "@/lib/sign-in";

/** A dialog that asks for the password before a change to how they sign in. */
export function PasswordDialog({
  trigger,
  triggerVariant = "default",
  triggerClassName,
  triggerSize,
  title,
  description,
  confirm,
  busy: busyLabel,
  failed,
  danger = false,
  run,
}: {
  trigger: ReactNode;
  triggerVariant?: "default" | "danger-outline";
  triggerClassName?: string;
  triggerSize?: "small";
  title: string;
  description?: string;
  confirm: string;
  busy: string;
  /** What went wrong, as a sentence: "Couldn't turn off two-step sign-in." */
  failed: string;
  danger?: boolean;
  /** The change, with the typed password; Better Auth's answer. */
  run: (password: string) => Promise<AuthAnswer>;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Back from another site, the browser can show this page as it was left.
  useEffect(() => onRestored(() => setBusy(false)), []);

  const reset = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    setPassword("");
    setError(undefined);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter your password.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    const answer = await run(password);
    setBusy(false);
    if (answer.ok) {
      setOpen(false);
      setPassword("");
      return;
    }
    setPassword("");
    setError(
      answer.status === 429
        ? "Too many tries. Try again in a few minutes."
        : answer.code === "INVALID_PASSWORD"
          ? "That's not your password."
          : answer.status === 0
            ? `${failed} Check your connection and try again.`
            : `${failed} Try again.`,
    );
    input.current?.focus();
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <Button
        variant={triggerVariant}
        size={triggerSize}
        className={triggerClassName}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>
      <DialogContent
        title={title}
        description={description}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="password-dialog"
              variant={danger ? "danger" : "primary"}
              busy={busy}
            >
              {busy ? busyLabel : confirm}
            </Button>
          </>
        }
      >
        <form id="password-dialog" onSubmit={submit} noValidate>
          <Field id="password-dialog-field" label="Password" error={error}>
            {(props) => (
              <input
                {...props}
                ref={input}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
