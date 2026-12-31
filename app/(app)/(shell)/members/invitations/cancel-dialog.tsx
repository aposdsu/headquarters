"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { failedText, within15s } from "@/lib/utils";
import { cancel } from "./actions";

/** "Cancel Liam Patel's invitation?", for one sent by mistake. */
export function CancelDialog({
  invitationId,
  name,
  hasEmail,
  onClose,
  onCancelled,
}: {
  invitationId: string;
  name: string;
  /** Someone imported without one was never sent a link. */
  hasEmail: boolean;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(cancel({ invitationId }));
      if (result.ok || result.error === "not-found") {
        if (result.ok) toast.success("Invitation cancelled.");
        else {
          toast.info("This invitation was removed.");
          router.refresh();
        }
        onCancelled();
        onClose();
        return;
      }
      const reason = refusalOf(result);
      if (!reason) throw new Error(result.error);
      setRefused(reason);
    } catch (error) {
      toast.error(failedText(error, "Couldn't cancel the invitation."));
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={`Cancel ${name}'s invitation?`}
        description={`${
          hasEmail
            ? "Their link stops working, and the record made for them is deleted."
            : "The record made for them is deleted, with anything imported."
        } You can invite them again later.`}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Keep invitation</Button>
            </DialogClose>
            <Button
              variant="danger"
              busy={busy}
              disabled={refused !== null}
              onClick={confirm}
            >
              {busy ? "Cancelling…" : "Cancel invitation"}
            </Button>
          </>
        }
      >
        {refused && <RefusalFlash>{refused}</RefusalFlash>}
      </DialogContent>
    </Dialog>
  );
}
