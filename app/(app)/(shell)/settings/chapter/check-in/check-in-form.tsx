"use client";

import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { CheckInSettings, NearMeters } from "@/server/check-in";
import { saveCheckIn } from "../../actions";

// Settings › Chapter › Check-in. Checkboxes, not switches: they save with
// the form's "Save changes".

const NEAR: NearMeters[] = [100, 250, 500];
/** Stored in meters, said in feet. */
const NEAR_WORDS: Record<NearMeters, string> = {
  100: "About 300 feet",
  250: "About 800 feet",
  500: "About 1,600 feet",
};

export const CheckInForm = startsAfresh(OpenCheckInForm);

function OpenCheckInForm({ saved }: { saved: CheckInSettings }) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    showsSaved: true,
    saving,
  });
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();
  const set = <K extends keyof CheckInSettings>(
    key: K,
    value: CheckInSettings[K],
  ) => setFields((f) => ({ ...f, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    clear();
    keep();
    try {
      const changed = (Object.keys(fields) as (keyof CheckInSettings)[]).filter(
        (key) => fields[key] !== kept[key],
      );
      const only = (from: CheckInSettings) =>
        Object.fromEntries(changed.map((key) => [key, from[key]]));
      const result = await within15s(
        saveCheckIn({ ...only(fields), loaded: only(kept) }),
      );
      if (!result.ok) {
        if (refuse(result)) return;
        throw new Error(result.error);
      }
      setKept(fields);
      leaving.saved();
      showLatest();
      toast.success("Saved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : "Save changes"}
      </Button>
      <Button
        variant={bar ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={() => {
          setFields(kept);
          clear();
          showLatest();
        }}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      <KeptNotice busy={saving} />
      {why}
      <div className="flex flex-col gap-6">
        <fieldset>
          <legend className="font-semibold">Ways to check in</legend>
          <div className="mt-2">
            <CheckboxRow
              checked={fields.qr}
              onCheckedChange={(on) => set("qr", on)}
            >
              Scan a QR code (checks location)
            </CheckboxRow>
            <CheckboxRow
              checked={fields.photo}
              onCheckedChange={(on) => set("photo", on)}
            >
              Send a photo
            </CheckboxRow>
            <CheckboxRow
              checked={fields.typed}
              onCheckedChange={(on) => set("typed", on)}
            >
              Type the code (each event chooses)
            </CheckboxRow>
          </div>
          {!fields.qr && !fields.photo && !fields.typed && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              {/* Placeholder copy, not yet worded by the designer. */}
              With no way on, organisers check people in when they close the
              event.
            </p>
          )}
        </fieldset>
        <Field
          id="check-in-near"
          label="How near counts"
          hint="Phones indoors can be up to 1,000 feet off."
        >
          {(props) => (
            <Select
              {...props}
              value={String(fields.nearMeters)}
              onChange={(v) => set("nearMeters", Number(v) as NearMeters)}
              options={NEAR.map((m) => ({
                value: String(m),
                label: NEAR_WORDS[m],
              }))}
              className="md:w-[200px]"
            />
          )}
        </Field>
        <CheckboxRow
          checked={fields.withoutSignUp}
          onCheckedChange={(on) => set("withoutSignUp", on)}
          detail="They're added to the list when they check in."
        >
          Let people check in without signing up
        </CheckboxRow>
      </div>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>
    </form>
  );
}
