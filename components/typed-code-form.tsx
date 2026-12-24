"use client";

import { useRef, useState, type FormEvent } from "react";
import { typeCode } from "@/app/check-in/[code]/actions";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { isSignedOut } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";

// The code from an organiser's screen, typed by a member who can't scan it,
// on the event page's sheet and on the typed-code page.

const LENGTH = 6;
const REFUSED = {
  expired: "That code has expired. Type the one on the organiser's screen now.",
  "none-open":
    "No event has check-in open right now. Check the time on the event page, or ask the organiser.",
} as const;

type Answer = Extract<Awaited<ReturnType<typeof typeCode>>, { ok: true }>;
export type TypedResult = Extract<Answer["data"], { id: string }>;

export function TypedCodeForm({
  onResult,
  autoFocus = false,
  inApp = false,
}: {
  /** The event the code was for, and what happened. */
  onResult: (result: TypedResult) => void;
  autoFocus?: boolean;
  /** In a sheet on an event, rather than on a page of its own. */
  inApp?: boolean;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  /** Says what's wrong and puts the member back in the field to retype. */
  const refuse = (message: string) => {
    setError(message);
    input.current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (code.trim().length < LENGTH) {
      return refuse("Type all 6 characters of the code.");
    }
    setBusy(true);
    let answer: Awaited<ReturnType<typeof typeCode>> | null = null;
    try {
      answer = await within15s(typeCode({ code }));
    } catch {
      answer = null;
    }
    setBusy(false);
    // The "You're signed out" dialog says so; the code stays typed.
    if (isSignedOut(answer)) return;
    if (!answer?.ok) {
      // Placeholder copy, not yet worded by the designer.
      return refuse("Couldn't check you in. Try again.");
    }
    const { data } = answer;
    if (!("id" in data)) return refuse(REFUSED[data.outcome]);
    onResult(data);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <Field id="check-in-code" label="Code" error={error}>
        {(props) => (
          <input
            {...props}
            ref={input}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(undefined);
            }}
            maxLength={LENGTH}
            placeholder="6 letters and numbers"
            autoFocus={autoFocus}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className={cn(
              fieldClass(),
              "font-mono uppercase placeholder:normal-case",
            )}
          />
        )}
      </Field>
      <Button
        type="submit"
        variant="primary"
        size={inApp ? "control" : "page"}
        busy={busy}
      >
        {busy ? "Checking…" : "Check in"}
      </Button>
    </form>
  );
}
