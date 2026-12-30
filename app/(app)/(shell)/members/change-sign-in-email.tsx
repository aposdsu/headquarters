"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useKeptPage } from "@/components/kept-page";
import { dayLimitOf, RefusalFlash } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { reasonFor } from "@/lib/refusals";
import { cn, failedText, within15s } from "@/lib/utils";
import {
  cancelSignInEmail,
  changeSignInEmail,
  resendSignInEmail,
} from "./actions";
import { useMarkEmailWorking } from "./mark-email-working";

// An officer changing a member's sign-in email, from the "…" menu on their
// profile and from Edit profile. Nothing switches until the member opens the
// link sent to the new address.

export type SignInEmail = {
  /** The address they sign in with now. */
  current: string;
  /** The address on their record, when it isn't the one they sign in with. */
  record: string | null;
  /** They can change permissions, so no officer changes it for them. */
  admin: boolean;
  /** Google sign-in is connected; opening the link disconnects it. */
  google: boolean;
  /**
   * Their address bounces: which, since when ("Mar 13"), and whether the
   * viewer can say it works.
   */
  bounce: { email: string; on: string; canMarkWorking: boolean } | null;
  /** A change waiting to be confirmed, and the day its link was sent ("Mar 15"). */
  waiting: { email: string; sentOn: string } | null;
};

/** A link-styled button, with a 44px tap target on touch screens. */
export const LINK =
  "relative text-link before:absolute before:inset-x-0 before:top-1/2 before:min-h-11 before:-translate-y-1/2 hover:underline disabled:opacity-50 lg:before:hidden pointer-coarse:before:block";

export function ChangeSignInEmailDialog({
  open,
  onOpenChange,
  memberId,
  name,
  firstName,
  signIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memberId: string;
  name: string;
  firstName: string;
  signIn: SignInEmail;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [dayLimit, setDayLimit] = useState<string | null>(null);
  const [saving, setBusy] = useState(false);
  const { marking, markEmailWorking } = useMarkEmailWorking();
  const busy = saving || marking;
  // Saved apart from the form, so a page kept by a refused save shows it too.
  const { showLatest } = useKeptPage();

  function close(next: boolean) {
    if (busy) return;
    if (!next) {
      setEmail("");
      setError(undefined);
      setDayLimit(null);
    }
    onOpenChange(next);
  }

  async function send(address = email.trim()) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(
        changeSignInEmail({ memberId, email: address }),
      );
      const limit = dayLimitOf(result);
      if (limit) {
        setDayLimit(limit);
        setBusy(false);
        return;
      }
      if (!result.ok && result.error === "invalid-input") {
        setError(Object.values(result.fieldErrors).flat()[0]);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      showLatest();
      toast.success(
        result.data.waiting ? `Link sent to ${address}.` : "Saved.",
      );
      setBusy(false);
      setEmail("");
      setError(undefined);
      onOpenChange(false);
      return;
    } catch {
      toast.error("Couldn't send the link. Try again.");
    }
    setBusy(false);
  }

  async function act(
    action: (input: {
      memberId: string;
    }) => Promise<{ ok: boolean; fieldErrors?: Record<string, string[]> }>,
    done: string,
    failed: string,
  ) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(action({ memberId }));
      const limit = dayLimitOf(result);
      if (limit) {
        setDayLimit(limit);
        setBusy(false);
        return;
      }
      const why = reasonFor(result);
      if (why) {
        toast.error(why);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error("refused");
      showLatest();
      toast.success(done);
      setBusy(false);
      onOpenChange(false);
      return;
    } catch (error) {
      toast.error(failedText(error, failed));
    }
    setBusy(false);
  }

  const { waiting, bounce } = signIn;
  // The address they already sign in with needs no link.
  const same =
    signIn.record !== null &&
    email.trim().toLowerCase() === signIn.current.toLowerCase();
  const limited = dayLimit !== null && !same;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={`Change ${name}'s sign-in email`}
        description={`${firstName} signs in with this address, and members see it as ${firstName}'s contact email. It changes once ${firstName} opens the link we send to the new address.`}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={saving}
              disabled={limited || (Boolean(waiting) && !email.trim())}
              onClick={() => void send()}
            >
              {same
                ? saving
                  ? "Saving…"
                  : "Save"
                : saving
                  ? "Sending…"
                  : "Send link"}
            </Button>
          </>
        }
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            // React passes events up through the portal: opened from Edit
            // profile, this would also submit that form.
            e.stopPropagation();
            if (!limited && (!waiting || email.trim())) void send();
          }}
          className="flex flex-col gap-4"
        >
          <RefusalFlash>{dayLimit}</RefusalFlash>
          {waiting && (
            <Flash variant="info">
              <p>
                Waiting for {firstName} to confirm {waiting.email}.
              </p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                We sent the link {waiting.sentOn}.
              </p>
              <p className={cn("mt-2 flex gap-4", TYPE.small)}>
                <button
                  type="button"
                  disabled={busy || dayLimit !== null}
                  onClick={() =>
                    act(
                      resendSignInEmail,
                      "Link sent.",
                      "Couldn't send the link again.",
                    )
                  }
                  className={LINK}
                >
                  Send it again
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      cancelSignInEmail,
                      "Change cancelled.",
                      "Couldn't cancel the change.",
                    )
                  }
                  className={LINK}
                >
                  Cancel the change
                </button>
              </p>
            </Flash>
          )}
          {signIn.record && (
            <Flash variant="attention">
              <p>
                {firstName} signs in with {signIn.current}, but {firstName}
                &apos;s profile shows {signIn.record}.
              </p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                To keep the sign-in email, use it on the profile too. It needs
                no link.
              </p>
              <Button
                type="button"
                size="small"
                disabled={busy}
                onClick={() => void send(signIn.current)}
                className="mt-2"
              >
                Use the sign-in email
              </Button>
            </Flash>
          )}
          {signIn.google && (
            <Flash variant="attention">
              <p>
                {firstName} signs in with Google. When {firstName} opens the
                link, Google sign-in is disconnected first, because a connected
                Google account must use the sign-in email.
              </p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                {firstName} can connect a Google account with the new address
                afterwards.
              </p>
            </Flash>
          )}
          {bounce && (
            <Flash variant="attention">
              <p className="wrap-anywhere">
                Emails to {bounce.email} have bounced since {bounce.on}.
              </p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                If {firstName} says the address works, there&apos;s no need to
                change it.
              </p>
              {bounce.canMarkWorking && (
                <Button
                  type="button"
                  size="small"
                  busy={marking}
                  disabled={busy}
                  onClick={async () => {
                    if (!(await markEmailWorking(memberId))) return;
                    setEmail("");
                    setError(undefined);
                    onOpenChange(false);
                  }}
                  className="mt-2"
                >
                  Mark email as working
                </Button>
              )}
            </Flash>
          )}
          <Field
            id="new-sign-in-email"
            label="New email"
            hint={
              waiting
                ? "To use a different address, enter it here. The first link stops working."
                : `Now ${signIn.current}.`
            }
            error={error}
          >
            {(props) => (
              <input
                {...props}
                type="email"
                autoComplete="off"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
