"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { within15s } from "@/lib/utils";
import { saveEvents } from "../../actions";

// Settings › Chapter › Events. Checkboxes, not switches: they save with the
// form's "Save changes". Making closing need a second approval changes what
// members wait for, so turning it on asks first, and so does turning it off
// while closes are still waiting.

type EventsSettings = { closeNeedsApproval: boolean };

export function EventsForm({
  saved,
  waiting,
}: {
  saved: EventsSettings;
  /** Closed events still waiting for their second approval. */
  waiting: number;
}) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<"on" | "off" | null>(null);

  async function save() {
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
      setAsking(null);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const turning = fields.closeNeedsApproval !== kept.closeNeedsApproval;
    if (turning && fields.closeNeedsApproval) setAsking("on");
    else if (turning && waiting > 0) setAsking("off");
    else void save();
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
      <fieldset>
        <legend className={TYPE.sectionTitle}>Closing events</legend>
        <div className="mt-2">
          <CheckboxRow
            checked={fields.closeNeedsApproval}
            onCheckedChange={(on) =>
              setFields((f) => ({ ...f, closeNeedsApproval: on }))
            }
            detail="After someone closes an event, the organiser or anyone else who can close events approves it. Members' hours and credit count from the approval. Whoever closed it can't approve it."
          >
            Closing needs a second approval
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
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
      >
        <DialogContent
          title={
            asking === "off"
              ? "Stop needing a second approval?"
              : "Make closing need a second approval?"
          }
          description={
            asking === "off"
              ? `${waiting} closed ${waiting === 1 ? "event is" : "events are"} still waiting. They still need an approval; events closed from now on count at once.`
              : "From now on, members get their hours and credit only once someone approves the close. Events already closed keep theirs."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void save()}
              >
                {asking === "off" ? "Save changes" : "Turn on approval"}
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}
