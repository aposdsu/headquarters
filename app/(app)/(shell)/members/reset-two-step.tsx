"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { TwoStepResetOffer } from "@/server/two-step";

/**
 * The confirmation before resetting someone's two-step sign-in, on a member's
 * profile and, for an admin's, on the system admin's Admins page. It asks the
 * officer to check who's asking, because the code is all that stops someone
 * who knows the password.
 */
export function ResetTwoStepDialog({
  open,
  onOpenChange,
  memberId,
  name,
  offer,
  reset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memberId: string;
  name: string;
  offer: TwoStepResetOffer;
  reset: (input: {
    memberId: string;
  }) => Promise<ActionResult<{ emailed: boolean }>>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // Why it can't be done yet, when that's only known once it's tried.
  const [refused, setRefused] = useState<string>();
  const held = offer.held ?? refused;

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(reset({ memberId }));
      if (!result.ok && result.error === "invalid-input") {
        setRefused(Object.values(result.fieldErrors).flat()[0]);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success(
        `Two-step sign-in reset.${result.data.emailed ? ` ${name} was emailed.` : ""}`,
      );
      onOpenChange(false);
      router.refresh();
    } catch {
      toast.error("Couldn't reset their two-step sign-in. Try again.");
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setRefused(undefined);
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={`Reset ${name}'s two-step sign-in?`}
        description={`They're signed out on every device, and their authenticator app and backup codes stop working. ${
          offer.required
            ? "They set it up again the next time they sign in."
            : "They sign in without a code until they set it up again."
        }`}
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="danger"
              busy={busy}
              disabled={Boolean(held)}
              onClick={confirm}
            >
              {busy ? "Resetting…" : "Reset two-step sign-in"}
            </Button>
          </>
        }
      >
        {held ? (
          <Flash variant="danger">
            <p>{held}</p>
            <p className={cn("text-fg-muted", TYPE.small)}>
              The wait stops someone pretending to be {offer.firstName} from
              changing both at once.
            </p>
          </Flash>
        ) : (
          <div className="flex flex-col gap-2">
            <Flash variant="attention">
              Check it&apos;s really {offer.firstName} first. Talk to them in
              person or call: someone who has their password could be the one
              asking.
            </Flash>
            {offer.bouncing && (
              <Flash variant="attention">
                Emails to {offer.bouncing} bounce, so the app can&apos;t tell
                them. Tell them yourself.
              </Flash>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
