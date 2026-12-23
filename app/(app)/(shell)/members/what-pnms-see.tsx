"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { cn, saved } from "@/lib/utils";
import type { FamilySight, PnmSight } from "@/server/family-sight";
import { saveWhatPnmsSee } from "./family-tree/actions";

// Membership's "What PNMs see": families, and lines with every big and
// little, each kept from PNMs until an officer shows it. A switch saves as
// it's flipped.

const ROWS = [
  {
    what: "families",
    name: "Families",
    where: "Family names on profiles, in Members and in Search.",
    shown: "PNMs now see families.",
    hidden: "Families are hidden from PNMs.",
  },
  {
    what: "lines",
    name: "Lines, bigs and littles",
    where:
      "The family tree, and every big and little on profiles, in Members and in Search.",
    shown: "PNMs now see lines, bigs and littles.",
    hidden: "Lines, bigs and littles are hidden from PNMs.",
  },
] as const;

export function WhatPnmsSee({
  opensOn,
  open,
  onOpenChange,
}: {
  /** What they see as the page loads. */
  opensOn: PnmSight;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [sight, setSight] = useState<FamilySight>(opensOn);
  const { statuses } = opensOn;
  const [saving, setSaving] = useState<keyof FamilySight | null>(null);

  async function change(row: (typeof ROWS)[number], shown: boolean) {
    setSight((s) => ({ ...s, [row.what]: shown }));
    setSaving(row.what);
    if (await saved(saveWhatPnmsSee({ what: row.what, shown }))) {
      toast.success(shown ? row.shown : row.hidden);
    } else {
      setSight((s) => ({ ...s, [row.what]: !shown }));
      toast.error("Couldn't save. Try again.");
    }
    setSaving(null);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="What PNMs see"
        // Placeholder copy, not yet worded by the designer: the status, and
        // the notice when there's none.
        description={
          statuses.length > 0 && (
            <span className="text-fg-muted">
              PNMs don&apos;t see these until you turn them on. Everyone else
              always does. PNMs are members whose status is{" "}
              {statuses.join(" or ")}.
            </span>
          )
        }
        hideX
        changed={false}
        footer={<Button onClick={() => onOpenChange(false)}>Close</Button>}
      >
        {statuses.length === 0 && (
          <Flash variant="attention" className="mb-4">
            HQ can&apos;t tell which status is for PNMs, so everyone sees these.
            In Settings, under Account types, name it Potential New Member or
            put it first in the graduation order.
          </Flash>
        )}
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          {ROWS.map((row) => (
            <li
              key={row.what}
              className="border-b border-border-muted last:border-b-0"
            >
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 px-4 py-3">
                <span className="min-w-0">
                  <span
                    id={`pnms-see-${row.what}`}
                    className={cn("block", TYPE.itemTitle)}
                  >
                    {row.name}
                  </span>
                  <span
                    id={`pnms-see-${row.what}-where`}
                    className={cn("block text-fg-muted", TYPE.small)}
                  >
                    {row.where}
                  </span>
                </span>
                <Switch
                  aria-labelledby={`pnms-see-${row.what}`}
                  aria-describedby={`pnms-see-${row.what}-where`}
                  checked={sight[row.what]}
                  disabled={saving !== null}
                  onCheckedChange={(shown) => void change(row, shown)}
                />
              </label>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
