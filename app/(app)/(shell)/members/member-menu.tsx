"use client";

import {
  Ellipsis,
  KeyRound,
  Mail,
  ShieldOff,
  Trash2,
  UserMinus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { ResetBlock } from "@/server/forced-reset";
import type { TwoStepResetOffer } from "@/server/two-step";
import { forceReset as resetPassword, resetTwoStepSignIn } from "./actions";
import {
  ChangeSignInEmailDialog,
  type SignInEmail,
} from "./change-sign-in-email";
import { DeleteDialog, type DeleteOffer } from "./delete-account";
import { RemoveDialog, type RemoveOffer } from "./remove-member";
import { ResetTwoStepDialog } from "./reset-two-step";

// The "…" menu on a member's profile, with the items the officer may use.
// Forcing a password reset: the reset and its confirmation, resetting two-step
// sign-in for someone who set it up, and changing the sign-in email. Without a
// password there's nothing to reset, so that item is disabled and says why.
// Someone who doesn't sign in yet has no sign-in email to change. Then Remove
// from chapter and Delete account, each with its confirmation.

const BLOCKED: Record<ResetBlock, string> = {
  "google-only": "Signs in with Google only",
  "never-signed-in": "Hasn't signed in yet",
  // Placeholder copy, not yet worded by the designer.
  "no-password": "Hasn't set a password yet",
};

export type ForceResetOffer = {
  /** Why there's no password to reset; null when there is one. */
  blocked: ResetBlock | null;
  signIn: SignInEmail | null;
  /** Null for someone who hasn't set two-step sign-in up. */
  twoStep: TwoStepResetOffer | null;
};

export function MemberMenu({
  memberId,
  name,
  firstName,
  forceReset,
  remove,
  deleteAccount,
}: {
  memberId: string;
  name: string;
  firstName: string;
  forceReset?: ForceResetOffer;
  remove?: RemoveOffer;
  deleteAccount?: DeleteOffer;
}) {
  const blocked = forceReset?.blocked;
  const signIn = forceReset?.signIn ?? null;
  const twoStep = forceReset?.twoStep ?? null;
  const [open, setOpen] = useState(false);
  const [resettingTwoStep, setResettingTwoStep] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  // The last-admin refusal, shown above the buttons.
  const [refused, setRefused] = useState<string | null>(null);

  async function reset() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(resetPassword({ memberId }));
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
          {forceReset && (
            <DropdownMenuItem
              disabled={!!blocked}
              onSelect={() => {
                setRefused(null);
                setOpen(true);
              }}
            >
              <KeyRound aria-hidden />
              <span className="flex flex-col">
                Force password reset…
                {blocked && (
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    {BLOCKED[blocked]}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          )}
          {twoStep && (
            <DropdownMenuItem
              disabled={twoStep.admin}
              onSelect={() => setResettingTwoStep(true)}
            >
              <ShieldOff aria-hidden />
              <span className="flex flex-col">
                Reset two-step sign-in…
                {twoStep.admin && (
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    Only the system admin can reset an admin&apos;s
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          )}
          {signIn && (
            <DropdownMenuItem
              disabled={signIn.admin}
              onSelect={() => setChanging(true)}
            >
              <Mail aria-hidden />
              <span className="flex flex-col">
                Change sign-in email…
                {signIn.admin && (
                  // Placeholder copy, not yet worded by the designer.
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    An admin changes their own, in Settings
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          )}
          {forceReset && (remove || deleteAccount) && <DropdownMenuSeparator />}
          {remove && (
            <DropdownMenuItem
              onSelect={() => setRemoving(true)}
              className="text-danger-fg [&_svg]:text-danger-fg"
            >
              <UserMinus aria-hidden />
              Remove from chapter…
            </DropdownMenuItem>
          )}
          {deleteAccount && (
            <DropdownMenuItem
              onSelect={() => setDeleting(true)}
              className="text-danger-fg [&_svg]:text-danger-fg"
            >
              <Trash2 aria-hidden />
              Delete account…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {remove && (
        <RemoveDialog
          open={removing}
          onOpenChange={setRemoving}
          memberId={memberId}
          name={name}
          offer={remove}
        />
      )}
      {deleteAccount && (
        <DeleteDialog
          open={deleting}
          onOpenChange={setDeleting}
          memberId={memberId}
          name={name}
          offer={deleteAccount}
        />
      )}
      {twoStep && (
        <ResetTwoStepDialog
          open={resettingTwoStep}
          onOpenChange={setResettingTwoStep}
          memberId={memberId}
          name={name}
          offer={twoStep}
          reset={resetTwoStepSignIn}
        />
      )}
      {signIn && (
        <ChangeSignInEmailDialog
          open={changing}
          onOpenChange={setChanging}
          memberId={memberId}
          name={name}
          firstName={firstName}
          signIn={signIn}
        />
      )}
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
