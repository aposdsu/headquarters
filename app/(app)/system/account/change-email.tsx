"use client";

import { now } from "@/server/clock";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { ConfirmYourIdentity, TOO_MANY_CODES } from "../confirm-your-identity";
import { changeEmail } from "./actions";

// "Change email": after Confirm your identity, a new address. A link goes to
// it and a notice to the old one; the email changes once the link is opened.

const SIGNED_OUT = "You've been signed out. Sign in again to continue.";
const FAILED = "Couldn't send the link. Try again.";

export function ChangeEmail({
  confirmedUntil,
}: {
  /** Until when this session skips Confirm your identity, if it does now. */
  confirmedUntil: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Confirm your identity comes first, then the dialog; or after Send link,
  // when the server says the 15 minutes since the last one have passed.
  const [asking, setAsking] = useState<"first" | "send" | null>(null);
  const [confirmedHere, setConfirmedHere] = useState<string | null>(null);
  const until =
    [confirmedHere, confirmedUntil]
      .filter((x): x is string => Boolean(x))
      .sort()
      .at(-1) ?? null;
  const input = useRef<HTMLInputElement>(null);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await within15s(changeEmail({ email })).catch(() => null);
    setBusy(false);
    if (result && !result.ok && result.error === "not-confirmed") {
      setAsking("send");
      return;
    }
    if (result?.ok) {
      setOpen(false);
      toast.success(`Link sent to ${result.data.email}.`);
      return;
    }
    const field =
      result && !result.ok && result.error === "invalid-input"
        ? result.fieldErrors?.email?.[0]
        : null;
    if (field) {
      setError(field);
      input.current?.focus();
      return;
    }
    // The dialog stays open with what was typed.
    toast.error(
      result && !result.ok && result.error === "not-signed-in"
        ? SIGNED_OUT
        : FAILED,
    );
  }

  return (
    <>
      <Button
        size="small"
        onClick={() => {
          setEmail("");
          setError(undefined);
          if (until && new Date(until).getTime() > now().getTime())
            setOpen(true);
          else setAsking("first");
        }}
      >
        Change email
      </Button>
      <Dialog
        open={open && !asking}
        onOpenChange={(next) => !busy && setOpen(next)}
      >
        <DialogContent
          title="Change email"
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="change-email"
                variant="primary"
                busy={busy}
              >
                {busy ? "Sending…" : "Send link"}
              </Button>
            </>
          }
        >
          <EarlyForm id="change-email" onSubmit={submit} noValidate>
            <Field id="new-email" label="New email" error={error}>
              {(props) => (
                <input
                  {...props}
                  ref={input}
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(undefined);
                  }}
                  className={fieldClass(error)}
                />
              )}
            </Field>
            <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
              You sign in with this address. It changes once you open the link
              we send to the new one, and your old address gets a notice.
            </p>
          </EarlyForm>
        </DialogContent>
      </Dialog>
      {asking && (
        <ConfirmYourIdentity
          onConfirmed={(confirmed) => {
            setConfirmedHere(confirmed);
            setAsking(null);
            if (asking === "first") setOpen(true);
            else void submit();
          }}
          onTooMany={() => {
            setAsking(null);
            setOpen(false);
            toast.error(TOO_MANY_CODES);
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}
