"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { money } from "@/lib/money";
import { cn, couldnt, within15s } from "@/lib/utils";
import { cancel } from "./actions";

type Order = { id: string; number: number; totalCents: number };

/**
 * "Cancel order…" and its confirmation. On success it says so with a toast;
 * a refusal (it was marked paid meanwhile) says why. `done` runs after a
 * cancel, in place of going back to the store.
 */
export function CancelOrderDialog({
  order,
  open,
  onOpenChange,
  title,
  description,
  done,
}: {
  order: Order;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  done?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const notCancelled = `Couldn't cancel order ${order.number}. Try again.`;

  async function confirm() {
    setBusy(true);
    try {
      const result = await within15s(cancel({ id: order.id }));
      if (result.ok) {
        toast.success(`Order ${order.number} cancelled.`);
        onOpenChange(false);
        setBusy(false);
        if (done) done();
        else router.push("/store");
        return;
      }
      toast.error(
        result.error === "invalid-input"
          ? (result.fieldErrors[""]?.[0] ?? notCancelled)
          : notCancelled,
      );
    } catch (error) {
      toast.error(couldnt(`cancel order ${order.number}`, error));
    }
    setBusy(false);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        title={title}
        description={description}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Keep order</Button>
            </DialogClose>
            <Button variant="danger" busy={busy} onClick={() => void confirm()}>
              Cancel order
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

/** The member's own "Cancel order…", while their order isn't paid. */
export function CancelOrder({
  order,
  className,
}: {
  order: Order;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="danger-outline"
        className={cn("self-start", className)}
        onClick={() => setOpen(true)}
      >
        Cancel order…
      </Button>
      <CancelOrderDialog
        order={order}
        open={open}
        onOpenChange={setOpen}
        title={`Cancel order ${order.number}?`}
        description={`It's removed, and you won't owe its ${money(order.totalCents)}.`}
      />
    </>
  );
}
