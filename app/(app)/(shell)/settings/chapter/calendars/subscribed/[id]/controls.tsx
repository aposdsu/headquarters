"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { unsubscribe, updateNow } from "../../actions";

function useUpdate(calendarId: string) {
  const [updating, setUpdating] = useState(false);
  async function update() {
    if (updating) return;
    setUpdating(true);
    try {
      const result = await within15s(updateNow({ calendarId }));
      if (!result.ok) throw new Error(result.error);
      if (result.done) toast.success("Updated.");
      // Placeholder copy, not yet worded by the designer.
      else toast("Not read yet. Check back in a minute.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't update the calendar. Try again.");
    } finally {
      setUpdating(false);
    }
  }
  return { updating, update };
}

export function UpdateNow({ calendarId }: { calendarId: string }) {
  const { updating, update } = useUpdate(calendarId);
  return (
    <Button size="small" busy={updating} onClick={update}>
      <RefreshCw aria-hidden />
      {updating ? "Updating…" : "Update now"}
    </Button>
  );
}

export function CantRead({
  calendarId,
  lastRead,
}: {
  calendarId: string;
  lastRead: string | null;
}) {
  const { updating, update } = useUpdate(calendarId);
  return (
    <Flash
      variant="attention"
      className="mb-4"
      action={
        <Button size="small" busy={updating} onClick={update}>
          Try again
        </Button>
      }
    >
      HQ can&apos;t read this calendar anymore. Its owner may have stopped
      sharing it with HQ or made it private.
      {lastRead && ` Members still see the events HQ read on ${lastRead}.`}
    </Flash>
  );
}

export function RemoveCalendar({
  calendarId,
  name,
}: {
  calendarId: string;
  name: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function remove() {
    if (removing) return;
    setRemoving(true);
    try {
      const result = await within15s(unsubscribe({ calendarId }));
      if (!result.ok) throw new Error(result.error);
      toast.success("Calendar removed.");
      router.push("/settings/chapter/calendars");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't remove the calendar. Try again.");
      setRemoving(false);
    }
  }

  return (
    <>
      <Button variant="danger-outline" onClick={() => setOpen(true)}>
        Remove calendar…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`Remove ${name} from HQ?`}
          description="Its events leave everyone's calendar in HQ. Nothing changes in Google."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={removing} onClick={remove}>
                Remove calendar
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
