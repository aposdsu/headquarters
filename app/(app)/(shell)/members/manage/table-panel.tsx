"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/** A button that opens a popover under it, or a sheet on phones. */
export function TablePanel({
  wide,
  title,
  button,
  open,
  onOpenChange,
  footer,
  children,
}: {
  wide: boolean;
  title: string;
  button: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The phone sheet's buttons. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  if (wide) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{button}</PopoverTrigger>
        <PopoverContent
          aria-label={title}
          className="max-h-[var(--radix-popover-content-available-height)] w-[360px] overflow-y-auto"
        >
          {children}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <>
      <span className="contents" onClick={() => onOpenChange(true)}>
        {button}
      </span>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          title={title}
          // Each choice applies at once, so there's nothing to discard.
          changed={false}
          footer={
            footer ?? <Button onClick={() => onOpenChange(false)}>Done</Button>
          }
        >
          {children}
        </DialogContent>
      </Dialog>
    </>
  );
}
