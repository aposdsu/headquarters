"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { sendAll } from "./actions";

const invitations = (n: number) =>
  `${n} ${n === 1 ? "invitation" : "invitations"}`;

/** "Send 332 invitations?", for everyone an import or an update held. */
export function SendAllDialog({
  count,
  leftOut,
  onClose,
}: {
  /** How many have a good email, so are sent. */
  count: number;
  /** How many more are held with no email, so are left out. */
  leftOut: number;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(sendAll());
      if (!result.ok) throw new Error(result.error);
      toast.success(
        `Sending ${invitations(result.data.sent)}. They go out over the next few minutes.`,
      );
      onClose();
      return;
    } catch {
      toast.error("Couldn't send the invitations. Try again.");
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={`Send ${invitations(count)}?`}
        description={`The app emails everyone who isn't invited yet and has an email.${
          leftOut > 0
            ? ` ${leftOut} more ${leftOut === 1 ? "has" : "have"} no email, so they're left out.`
            : ""
        }`}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={busy} onClick={confirm}>
              {busy ? "Sending…" : `Send ${invitations(count)}`}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
