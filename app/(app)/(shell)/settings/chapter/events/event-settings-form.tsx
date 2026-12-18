"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { within15s } from "@/lib/utils";
import { saveEventSettings } from "../../actions";

// Settings › Chapter › Events. Checkboxes, not switches: they save with the
// form's "Save changes".

type EventSettings = {
  chairsCanEditEvents: boolean;
  cancelAfterStart: boolean;
};

export function EventSettingsForm({ saved }: { saved: EventSettings }) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof EventSettings, value: boolean) =>
    setFields((f) => ({ ...f, [key]: value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const result = await within15s(saveEventSettings(fields));
      if (!result.ok) throw new Error(result.error);
      setKept(fields);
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
        onClick={() => setFields(kept)}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-[69px] lg:pb-0">
      <fieldset className="max-w-[640px]">
        <legend className={TYPE.sectionTitle}>Editing and cancelling</legend>
        <div className="mt-2 flex flex-col gap-2">
          <CheckboxRow
            checked={fields.chairsCanEditEvents}
            onCheckedChange={(on) => set("chairsCanEditEvents", on)}
            detail="The organiser and chairs of an event can change it, cancel it and delete it, even without edit access to its calendar. Off: only the calendar's editors can."
          >
            Chairs can edit their events
          </CheckboxRow>
          <CheckboxRow
            checked={fields.cancelAfterStart}
            onCheckedChange={(on) => set("cancelAfterStart", on)}
            detail={
              <>
                Off: an event can be cancelled only before it starts.
                {fields.cancelAfterStart && (
                  <span className="mt-1 flex gap-2 text-attention-fg">
                    <CircleAlert
                      aria-hidden
                      className="mt-px size-4 shrink-0"
                    />
                    Cancelling an event that has started takes back every credit
                    it gave, from closing, chairs and linked events.
                  </span>
                )}
              </>
            }
          >
            Events can be cancelled after they start
          </CheckboxRow>
        </div>
      </fieldset>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>
    </form>
  );
}
