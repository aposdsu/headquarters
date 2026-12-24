"use client";

import { useState, type FormEvent } from "react";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { saveAdvisor } from "../actions";
import { saveSettings } from "../save";

// The advisor's email address, which the alerts' "The advisor" choice and the
// overdue backup email go to. The wording is placeholder copy, not yet worded
// by the designer.
export const AdvisorForm = startsAfresh(OpenAdvisorForm);

function OpenAdvisorForm({ saved }: { saved: string }) {
  const [email, setEmail] = useState(saved);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: email.trim(),
    showsSaved: true,
    saving: busy,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await saveSettings(saveAdvisor({ email }));
    setError(result.errors.email);
    if (result.ok) leaving.saved();
    setBusy(false);
  }

  return (
    <section
      aria-labelledby="advisor-box"
      className="overflow-hidden rounded-md border border-border-default"
    >
      <h3
        id="advisor-box"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 font-semibold"
      >
        The advisor
      </h3>
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col items-start gap-4 px-4 py-4"
      >
        {leaving.question}
        <div className="w-full max-w-[400px]">
          <Field
            id="advisor-email"
            label="Advisor email"
            optional
            error={error}
            below={saved ? undefined : "No advisor email is set."}
          >
            {(props) => (
              <input
                {...props}
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </div>
        <Button type="submit" variant="primary" size="control" busy={busy}>
          {busy ? "Saving…" : "Save changes"}
        </Button>
      </form>
    </section>
  );
}
