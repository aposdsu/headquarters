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

function useUpdate(calendarId: string, name: string, cantRead?: string) {
  const [updating, setUpdating] = useState(false);
  async function update() {
    if (updating) return;
    setUpdating(true);
    const failed = `Couldn't update ${name}. Try again.`;
    try {
      const result = await within15s(updateNow({ calendarId }));
      if (!result.ok) throw new Error(result.error);
      if (result.done) toast.success("Updated.");
      else if (!result.unreadable) {
        toast("Update started. Check back in a minute.");
      } else {
        toast.error(cantRead ?? failed);
      }
    } catch {
      toast.error(failed);
    } finally {
      setUpdating(false);
    }
  }
  return { updating, update };
}

export function UpdateNow({
  calendarId,
  name,
}: {
  calendarId: string;
  name: string;
}) {
  const { updating, update } = useUpdate(calendarId, name);
  return (
    <Button size="small" busy={updating} onClick={update}>
      <RefreshCw aria-hidden />
      {updating ? "Updating…" : "Update now"}
    </Button>
  );
}

export function CantRead({
  calendarId,
  name,
  shareWith,
  lastRead,
}: {
  calendarId: string;
  name: string;
  /** Nobody can share it with HQ while its calendar account isn't set up. */
  shareWith: string | null;
  lastRead: string | null;
}) {
  const { updating, update } = useUpdate(
    calendarId,
    name,
    shareWith
      ? `Still can't read it. Ask its owner to share it with ${shareWith}.`
      : "Still can't read it. Sharing it with the app isn't available yet. Ask its owner to make it public.",
  );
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
      The app can&apos;t read this calendar{lastRead && " anymore"}. Its owner
      may have stopped sharing it with the app or made it private.{" "}
      {lastRead
        ? `Members still see the events the app read on ${lastRead}.`
        : "Its events show on Events once the app can read it."}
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
  const [failed, setFailed] = useState(false);

  async function remove() {
    if (removing) return;
    setRemoving(true);
    setFailed(false);
    try {
      const result = await within15s(unsubscribe({ calendarId }));
      if (!result.ok) throw new Error(result.error);
      toast.success("Calendar removed.");
      router.push("/settings/chapter/calendars");
    } catch {
      setFailed(true);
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
          title={`Remove ${name} from the app?`}
          description="Its events leave everyone's calendar in the app. Nothing changes in Google."
          footerWeight="equal"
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
        >
          {failed && (
            <Flash variant="danger">{`Couldn't remove ${name}. Try again.`}</Flash>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
