"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { reportSignedOut } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";
import { confirm } from "./system-admins/actions";

// "Confirm your identity": a code from your authenticator app, or a backup code,
// before adding a system admin or changing another one's sign-in. Never your
// password, which could be mistaken for one being set for the other person.

export const TOO_MANY_CODES =
  "Too many wrong codes. Wait 15 minutes and try again.";

// The same line before every action it guards: the dialog's title and the
// button pressed already say which.
const WHY =
  "System admins can change anything in the app, so this needs a code from your authenticator app first.";

type Kind = "app" | "backup";

const WORDS = {
  app: {
    label: "6-digit code",
    hint: "From your authenticator app.",
    empty: "Enter the 6-digit code.",
    wrong: "That code didn't work. Try the newest code in your app.",
    other: "Use a backup code instead",
  },
  backup: {
    label: "Backup code",
    hint: "One of the codes you saved when you set up two-step sign-in. Each works once.",
    empty: "Enter a backup code.",
    wrong:
      "That backup code didn't work. Check it, or use your authenticator app.",
    other: "Use your authenticator app instead",
  },
} satisfies Record<Kind, unknown>;

function check(kind: Kind, code: string): string | undefined {
  const typed = code.trim();
  if (!typed) return WORDS[kind].empty;
  if (kind === "app" && !/^\d{6}$/.test(typed.replace(/\s/g, ""))) {
    return "Enter all 6 digits.";
  }
}

export function ConfirmYourIdentity({
  onConfirmed,
  onTooMany,
  onClose,
}: {
  /** The code was right: until when it isn't asked again. */
  onConfirmed: (until: string) => void;
  /** Every code is refused for now: the page says why. */
  onTooMany: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>("app");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [wrongOnce, setWrongOnce] = useState(false);
  const [busy, setBusy] = useState(false);
  const words = WORDS[kind];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = check(kind, code);
    setError(found);
    if (found) return;
    setBusy(true);
    const result = await within15s(confirm({ code: code.trim(), kind })).catch(
      () => null,
    );
    setBusy(false);
    if (!result) {
      toast.error("Couldn't check the code. Try again.");
      return;
    }
    if (result.ok) return onConfirmed(result.until);
    if (result.error === "too-many") return onTooMany();
    if (result.error === "signed-out") {
      reportSignedOut("check");
      return onClose();
    }
    setError(words.wrong);
    setWrongOnce(true);
    setCode("");
    document.getElementById("confirm-code")?.focus();
  }

  function swap() {
    setKind(kind === "app" ? "backup" : "app");
    setCode("");
    setError(undefined);
    requestAnimationFrame(() =>
      document.getElementById("confirm-code")?.focus(),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title="Confirm your identity"
        description={WHY}
        changed={false}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="confirm-its-you"
              variant="primary"
              busy={busy}
            >
              {busy ? "Checking…" : "Confirm"}
            </Button>
          </>
        }
      >
        <form
          id="confirm-its-you"
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-3"
        >
          <Field
            id="confirm-code"
            label={words.label}
            hint={words.hint}
            error={error}
          >
            {(props) => (
              <input
                {...props}
                // The dialog opens for this one field.
                autoFocus
                inputMode={kind === "app" ? "numeric" : "text"}
                autoComplete={kind === "app" ? "one-time-code" : "off"}
                autoCapitalize="off"
                spellCheck={false}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={cn(fieldClass(error), "font-mono")}
              />
            )}
          </Field>
          <p className={TYPE.small}>
            <button
              type="button"
              onClick={swap}
              className="text-link hover:underline"
            >
              {words.other}
            </button>
          </p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            You won&apos;t be asked again for 15 minutes.
            {wrongOnce &&
              " After 10 wrong codes in a row, every code is refused for 15 minutes, as at sign-in."}
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
