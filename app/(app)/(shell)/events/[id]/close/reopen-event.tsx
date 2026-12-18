"use client";

import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { reopen } from "./actions";

type Result =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Reopening a closed event, on its page and on the Close event page. A close
 * that gave credit takes it back, so that one is a danger button; a close
 * still waiting for approval gave none, unless chairs got theirs at the close.
 * Whoever could approve it sends it back to the closer instead, with a
 * default "Reopen…".
 */
export function ReopenEvent({
  eventId,
  closed,
  credited,
  sendBack = false,
  size = "control",
}: {
  eventId: string;
  /** Approved, so members have their credit. */
  closed: boolean;
  /** Members with credit from the close, chairs' included. */
  credited: number;
  /** Set when someone who could approve it reopens it instead. */
  sendBack?: boolean;
  size?: "control" | "bar";
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    let result: Result | null = null;
    try {
      result = await within15s(reopen({ eventId }));
    } catch {
      // A dropped or slow request: the page says where it stands on reload.
    }
    setBusy(false);
    setOpen(false);
    if (result?.ok) toast.success("Reopened.");
    else
      toast.error(
        (result && !result.ok && result.fieldErrors?.[""]?.[0]) ||
          // Placeholder copy, not yet worded by the designer.
          "Couldn't reopen the event. Check your connection and try again.",
      );
  }

  const takesBack = closed || credited > 0;
  // Beside Approve it stays a default "Reopen…" (no danger button in the
  // action bar); its confirmation still says what it takes back.
  const sendingBack = sendBack && !closed;
  return (
    <>
      <Button
        variant={sendingBack ? "default" : "danger-outline"}
        size={size}
        onClick={() => setOpen(true)}
        busy={busy}
      >
        {!sendingBack && <RotateCcw aria-hidden />}
        {sendingBack ? "Reopen…" : "Reopen event…"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Reopen this event?"
          description={
            takesBack
              ? `This removes the credit closing gave to ${credited} ${credited === 1 ? "member" : "members"}. Credit added by hand stays.`
              : sendingBack
                ? // The design also tells the closer, which needs a
                  // notification nobody has worded yet.
                  "It goes back to waiting to be closed, with the decisions kept."
                : "Nobody has their credit yet, so nothing is taken back. The decisions stay."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                // Taking credit back is red; sending back a close that gave
                // nothing loses nothing.
                variant={takesBack ? "danger" : "primary"}
                busy={busy}
                onClick={() => void confirm()}
              >
                {takesBack ? "Reopen event" : "Reopen"}
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
