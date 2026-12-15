"use client";

import { Ellipsis, KeyRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { forceReset } from "./actions";

// The "…" menu on a member's profile for officers who may force a password
// reset, and its confirmation. Without a password (Google only) there's
// nothing to reset, so the item is disabled.

export function ForceResetMenu({
  memberId,
  name,
  googleOnly,
}: {
  memberId: string;
  name: string;
  googleOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // The last-admin refusal, shown above the buttons.
  const [refused, setRefused] = useState<string | null>(null);

  async function reset() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(forceReset({ memberId }));
      if (!result.ok && result.error === "invalid-input") {
        setRefused(Object.values(result.fieldErrors).flat()[0] ?? null);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success(
        `Password reset. ${name.split(" ")[0]} was emailed a link.`,
      );
      setOpen(false);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't reset the password. Try again.");
    }
    setBusy(false);
  }

  return (
    <>
      {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="default" size="icon" aria-label="More actions">
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={googleOnly}
            onSelect={() => {
              setRefused(null);
              setOpen(true);
            }}
          >
            <KeyRound aria-hidden />
            <span className="flex flex-col">
              Force password reset…
              {googleOnly && (
                <span className={cn("text-fg-muted", TYPE.small)}>
                  Signs in with Google only
                </span>
              )}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent
          title={`Reset ${name}'s password?`}
          description="They're signed out on every device, and HQ emails them a link to set a new one. Their current password stops working."
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={busy} onClick={reset}>
                {busy ? "Resetting…" : "Reset password"}
              </Button>
            </>
          }
        >
          {refused && (
            <Flash variant="danger" className="whitespace-pre-line">
              {refused}
            </Flash>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
