"use client";

import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { Field, fieldClass } from "@/components/ui/field";
import { useRefusedField } from "@/components/use-refused-field";
import { within15s } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { saveVenmo } from "../../actions";

// The Money group's one field, the Venmo account. Without one, ordering
// still works and members pay the Treasurer the way the chapter asks.

export const MoneyForm = startsAfresh(OpenMoneyForm);

function OpenMoneyForm({ saved }: { saved: string }) {
  const [account, setAccount] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: account.trim(),
    showsSaved: true,
    saving,
  });
  const focusRefused = useRefusedField();
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(undefined);
    clear();
    keep();
    const typed = account.trim();
    try {
      const result = await within15s(
        saveVenmo({ venmoAccount: typed || null }),
      );
      if (result.ok) {
        setAccount(typed);
        setKept(typed);
        leaving.saved();
        showLatest();
        toast.success("Saved.");
      } else if (refuse(result)) {
        // Said at the top.
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.venmoAccount?.[0]);
        focusRefused("venmo-account");
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      {leaving.question}
      <KeptNotice busy={saving} />
      {why}
      <Field
        id="venmo-account"
        label="Venmo account"
        hint="Members pay store orders here. Start with @."
        error={error}
      >
        {(props) => (
          <input
            {...props}
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            placeholder="@"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={31}
            className={fieldClass(error)}
          />
        )}
      </Field>
      <FormButtons
        submit="Save changes"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => {
          setAccount(kept);
          setError(undefined);
          clear();
          showLatest();
        }}
      />
    </form>
  );
}
