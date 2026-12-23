"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

export function CopyAddress({
  name,
  address,
  label,
}: {
  name: string;
  address: string;
  /** What the copy button is called: "Copy RSS feed address". */
  label: string;
}) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Copied.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't copy the address. Try again.");
    }
  }
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2">
      <span className="min-w-20 flex-1">
        <span className={cn("block", TYPE.itemTitle)}>{name}</span>
        <span
          className={cn(
            "block font-mono wrap-anywhere text-fg-muted",
            TYPE.small,
          )}
        >
          {address}
        </span>
      </span>
      <Button
        variant="invisible"
        size="icon"
        aria-label={label}
        onClick={() => void copy()}
        className="-mr-2"
      >
        <Copy aria-hidden className="text-fg-muted" />
      </Button>
    </li>
  );
}
