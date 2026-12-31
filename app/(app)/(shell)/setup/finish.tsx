"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { StartingGrant } from "@/server/setup";
import { finish } from "./actions";

const FAILED = "Couldn't finish setup. Nothing was changed. Try again.";

/** One row per grant: who, what kind, and what it lets them do. */
export function StartingGrants({ grants }: { grants: StartingGrant[] }) {
  return grants.map((g) => (
    <li
      key={g.kind}
      className="border-t border-border-muted px-4 py-2 first:border-0"
    >
      <span className={TYPE.itemTitle}>{g.name}</span>{" "}
      <span className={cn("text-fg-muted", TYPE.small)}>{g.kind}</span>
      <span className={cn("block", TYPE.small)}>{g.what}</span>
    </li>
  ));
}

/** Finish setup, confirmed first. Disabled, not hidden, until it can be done. */
export function FinishSetup({
  ready,
  grants,
  starts,
}: {
  ready: boolean;
  grants: StartingGrant[];
  /** When they start, while the current term is still ahead. */
  starts: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function toggle(next: boolean) {
    setRefused(null);
    setOpen(next);
  }

  async function confirm() {
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(finish());
      if (!result.ok) {
        const why = refusalOf(result);
        if (!why) throw new Error(result.error);
        setRefused(why);
        return;
      }
      setOpen(false);
      toast.success("Setup finished.");
    } catch {
      toast.error(FAILED);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant={ready ? "primary" : "default"}
        disabled={!ready}
        onClick={() => toggle(true)}
        className="max-lg:h-11 max-lg:font-semibold max-md:flex-1 md:max-lg:h-11 lg:w-full"
      >
        Finish setup
      </Button>
      <Dialog open={open} onOpenChange={(o) => !saving && toggle(o)}>
        <DialogContent
          title="Finish setup?"
          description="The app gives these starting permissions. You can change any of them later in Permissions."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void confirm()}
              >
                {saving ? "Finishing…" : "Finish setup"}
              </Button>
            </>
          }
        >
          <ul className="overflow-hidden rounded-md border border-border-default">
            <StartingGrants grants={grants} />
          </ul>
          {starts && (
            <p className={cn("mt-2 text-fg-muted", TYPE.small)}>{starts}</p>
          )}
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}
