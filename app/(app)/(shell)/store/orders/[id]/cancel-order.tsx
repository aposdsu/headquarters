"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { cancel } from "../../actions";

// Placeholder copy, not yet worded by the designer.
const NOT_CANCELLED = "Couldn't cancel the order. Try again.";

/** "Cancel order…" and its confirmation, for an order not yet paid. */
export function CancelOrder({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      const result = await within15s(cancel({ id: orderId }));
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Order cancelled.");
        router.push("/store");
        return;
      }
      toast.error(
        result.error === "invalid-input"
          ? (result.fieldErrors[""]?.[0] ?? NOT_CANCELLED)
          : NOT_CANCELLED,
      );
    } catch {
      toast.error(NOT_CANCELLED);
    }
    setBusy(false);
    setOpen(false);
  }

  return (
    <>
      <Button
        variant="danger-outline"
        className="mt-6 self-start"
        onClick={() => setOpen(true)}
      >
        {/* Placeholder copy, not yet worded by the designer. */}
        Cancel order…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // Placeholder copy, not yet worded by the designer.
          title="Cancel this order?"
          description="It's removed from your orders."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Keep order</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={busy}
                onClick={() => void confirm()}
              >
                Cancel order
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
