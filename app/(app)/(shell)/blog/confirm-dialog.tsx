"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";

/** Asks before something that can't be taken back, or that readers notice. */
export function ConfirmDialog({
  title,
  children,
  action,
  danger = false,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  /** The button that does it: "Delete post". */
  action: string;
  danger?: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={title}
        description={children}
        footerWeight={danger ? "equal" : undefined}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant={danger ? "danger" : "primary"}
              busy={busy}
              onClick={onConfirm}
            >
              {action}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
