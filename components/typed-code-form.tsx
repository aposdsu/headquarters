"use client";

import { useState, type FormEvent } from "react";
import { typeCode } from "@/app/check-in/[code]/actions";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { cn, within15s } from "@/lib/utils";

// The code from the organiser's screen, typed by a member who can't scan it.

const EXPIRED =
  "That code has expired. Type the one on the organiser's screen now.";
const REFUSED = {
  "not-signed-up":
    "You're not signed up for this event. Ask the organiser to add you to the list.",
  closed: "Check-in has closed. Ask the organiser to check you in.",
} as const;

export function TypedCodeForm({
  eventId,
  onDone,
}: {
  eventId: string;
  onDone: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    let answer: Awaited<ReturnType<typeof typeCode>> | null = null;
    try {
      answer = await within15s(typeCode({ eventId, code }));
    } catch {
      answer = null;
    }
    setBusy(false);
    if (!answer?.ok) {
      // Placeholder copy, not yet worded by the designer.
      return setError("Couldn't check you in. Try again.");
    }
    const { outcome } = answer.data;
    if (outcome === "expired") return setError(EXPIRED);
    if (outcome === "not-signed-up" || outcome === "closed") {
      return setError(REFUSED[outcome]);
    }
    onDone();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <Field id="check-in-code" label="Code" error={error}>
        {(props) => (
          <input
            {...props}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(undefined);
            }}
            maxLength={6}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className={cn(fieldClass(), "font-mono uppercase")}
          />
        )}
      </Field>
      <Button type="submit" variant="primary" busy={busy}>
        Check in
      </Button>
    </form>
  );
}
