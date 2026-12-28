"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { inviteAdmin } from "./actions";

const FAILED = "Couldn't send the invitation. Try again.";
const SIGNED_OUT = "You've been signed out. Sign in again to continue.";

type Fields = "firstName" | "lastName" | "email";
const EMPTY = { firstName: "", lastName: "", email: "" };

/**
 * A member's invitation, sent by email, that makes them an admin: "Invite the
 * first admin" in a new copy, and "Invite an admin" from Add an admin at any
 * other time. Both ask the same and send the same; only the words differ.
 */
export function InviteAdminDialog({
  open,
  onOpenChange,
  title,
  line,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What happens once it's sent, under the fields. */
  line: string;
}) {
  const formId = useId();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Fields, string>>>({});
  const [busy, setBusy] = useState(false);
  // One id for as long as the dialog is open, so a retry invites once.
  const [id, setId] = useState(() => crypto.randomUUID());
  const inputs = {
    firstName: useRef<HTMLInputElement>(null),
    lastName: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
  };

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await within15s(inviteAdmin({ id, ...values })).catch(
      () => null,
    );
    setBusy(false);
    if (result?.ok) {
      toast.success(`Invitation sent to ${result.data.email}.`);
      onOpenChange(false);
      setValues(EMPTY);
      setId(crypto.randomUUID());
      return;
    }
    if (result && !result.ok && result.error === "invalid-input") {
      const found: Partial<Record<Fields, string>> = {};
      for (const f of ["firstName", "lastName", "email"] as const) {
        const message = result.fieldErrors?.[f]?.[0];
        if (message) found[f] = message;
      }
      const first = (["firstName", "lastName", "email"] as const).find(
        (f) => found[f],
      );
      if (first) {
        setErrors(found);
        inputs[first].current?.focus();
        return;
      }
    }
    // The dialog stays open with what was typed.
    toast.error(
      result && !result.ok && result.error === "not-signed-in"
        ? SIGNED_OUT
        : FAILED,
    );
  }

  const field = (name: Fields, label: string, extra: object) => (
    <Field id={`${formId}-${name}`} label={label} error={errors[name]}>
      {(props) => (
        <input
          {...props}
          {...extra}
          ref={inputs[name]}
          value={values[name]}
          onChange={(e) => {
            setValues((v) => ({ ...v, [name]: e.target.value }));
            setErrors((x) => ({ ...x, [name]: undefined }));
          }}
          className={fieldClass(errors[name])}
        />
      )}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        title={title}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="primary" busy={busy}>
              {busy ? "Sending…" : "Send invitation"}
            </Button>
          </>
        }
      >
        <EarlyForm
          id={formId}
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4"
        >
          {field("firstName", "First name", { autoComplete: "off" })}
          {field("lastName", "Last name", { autoComplete: "off" })}
          {field("email", "Email", { type: "email", autoComplete: "off" })}
          <p className={cn("text-fg-muted", TYPE.small)}>{line}</p>
        </EarlyForm>
      </DialogContent>
    </Dialog>
  );
}

/** "Invite the first admin", in the empty Admins box of a new copy. */
export function InviteFirstAdmin({
  button,
}: {
  button: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {button(() => setOpen(true))}
      <InviteAdminDialog
        open={open}
        onOpenChange={setOpen}
        title="Invite the first admin"
        line="They get an email to join the chapter. Once they've set up their account, they're its first admin and can invite everyone else."
      />
    </>
  );
}
