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
import { AddPersonButton } from "../people";
import { add, type ShownLink } from "./actions";
import { ConfirmYourIdentity, TOO_MANY_CODES } from "../confirm-your-identity";
import { SendSetupLink } from "./send-setup-link";

const FAILED = "Couldn't add them. Try again.";

/**
 * "Add a system admin": the page's main button, its dialog (a sheet on
 * phones) asking for an email, then their setup link to send.
 */
export function AddSystemAdmin({
  confirmedUntil = null,
}: {
  /** Until when this session skips Confirm your identity, if it does now. */
  confirmedUntil?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<ShownLink | null>(null);
  // Confirm your identity comes first, then the dialog; or after Add, when the
  // server says the 15 minutes since the last one have passed.
  const [asking, setAsking] = useState<"first" | "add" | null>(null);
  const [confirmedHere, setUntil] = useState<string | null>(null);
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
    const result = await within15s(add({ email })).catch(() => null);
    setBusy(false);
    // Adding gives someone a full system admin login, so the server wants
    // Confirm your identity from this session first.
    if (result && !result.ok && result.error === "not-confirmed") {
      setAsking("add");
      return;
    }
    if (result?.ok) {
      setOpen(false);
      setMade(result.data);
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
    // Signed out, the page's own dialog says so and brings them back here.
    if (result && !result.ok && result.error === "not-signed-in") return;
    // The dialog stays open with what was typed.
    toast.error(FAILED);
  }

  return (
    <>
      <AddPersonButton
        label="Add a system admin"
        onClick={() => {
          setEmail("");
          setError(undefined);
          if (until && new Date(until).getTime() > now().getTime())
            setOpen(true);
          else setAsking("first");
        }}
      />
      <Dialog
        open={open && !asking}
        onOpenChange={(next) => !busy && setOpen(next)}
      >
        <DialogContent
          title="Add a system admin"
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="add-system-admin"
                variant="primary"
                busy={busy}
              >
                {busy ? "Adding…" : "Add system admin"}
              </Button>
            </>
          }
        >
          <EarlyForm id="add-system-admin" onSubmit={submit} noValidate>
            <Field id="new-system-admin-email" label="Email" error={error}>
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
              They can turn features on and off, change every setting, and add
              or remove admins and system admins, you included. You get a setup
              link to send them yourself. Every system admin gets an email about
              it.
            </p>
          </EarlyForm>
        </DialogContent>
      </Dialog>
      {asking && (
        <ConfirmYourIdentity
          onConfirmed={(confirmed) => {
            setUntil(confirmed);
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
      {made && (
        <SendSetupLink
          shown={made}
          onDone={() => {
            setMade(null);
            toast.success(
              "Added. They show as Not set up yet until they use the link.",
            );
          }}
        />
      )}
    </>
  );
}
