"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { within15s } from "@/lib/utils";
import { saveEvents } from "../../actions";

// Settings › Chapter › Events. Checkboxes, not switches: they save with the
// form's "Save changes".

type Fields = { askFirst: boolean };

export function EventsForm({
  saved,
  askFirstHint,
}: {
  saved: Fields;
  askFirstHint: string;
}) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const result = await within15s(saveEvents(fields));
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
      <section>
        <h2 className={TYPE.sectionTitle}>Waiting lists</h2>
        <CheckboxRow
          className="mt-2"
          checked={fields.askFirst}
          onCheckedChange={(on) => setFields({ askFirst: on })}
          detail={askFirstHint}
        >
          Members can choose &ldquo;Ask me first&rdquo;
        </CheckboxRow>
      </section>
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
