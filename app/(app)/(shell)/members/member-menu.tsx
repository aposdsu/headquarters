"use client";

import {
  Ellipsis,
  BadgeCheck,
  KeyRound,
  Mail,
  MailCheck,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { dayLimitOf, RefusalFlash } from "@/components/refusal";
import { Flash } from "@/components/ui/flash";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s, failedText } from "@/lib/utils";
import type { EmailState } from "@/server/email/state";
import type { ResetBlock, ResetOffer } from "@/server/forced-reset";
import type { TwoStepResetOffer } from "@/server/two-step";
import { AdminDialog } from "../roles/member-roles";
import { GiveRoleDialog } from "../roles/give-role";
import { forceReset as resetPassword, resetTwoStepSignIn } from "./actions";
import {
  ChangeSignInEmailDialog,
  LINK,
  type SignInEmail,
} from "./change-sign-in-email";
import { DeleteDialog, type DeleteOffer } from "./delete-account";
import { useMarkEmailWorking } from "./mark-email-working";
import { RemoveDialog, type RemoveOffer } from "./remove-member";
import { ResetTwoStepDialog } from "./reset-two-step";

// The "…" menu on a member's profile, with the items the officer may use.
// Forcing a password reset: the reset and its confirmation, resetting two-step
// sign-in for someone who set it up, and changing the sign-in email. With
// neither a password nor Google there's nothing to reset, so that item is
// disabled and says why.
// Someone who doesn't sign in yet has no sign-in email to change. A bouncing
// email can be marked as working, at once. Then Remove from chapter and Delete
// account, each with its confirmation.

const BLOCKED: Record<ResetBlock, string> = {
  "never-signed-in": "Hasn't signed in yet",
  "nothing-set": "Hasn't set a password yet",
};

export type ForceResetOffer = ResetOffer & {
  signIn: SignInEmail | null;
  /** Null for someone who hasn't set two-step sign-in up. */
  twoStep: TwoStepResetOffer | null;
  /** Whether HQ can send them the link now. */
  email: EmailState;
};

/** What the officer is told once it's done, after what was reset. */
const DONE: Record<EmailState, (name: string) => string> = {
  works: (name) => `${name} was emailed a link.`,
  paused: (name) => `The app will try to send ${name} a link.`,
  stopped: (name) =>
    `${name} can't sign in until the app can send email again.`,
};

export function MemberMenu({
  memberId,
  name,
  firstName,
  forceReset,
  bouncedOn,
  remove,
  deleteAccount,
  roles,
}: {
  memberId: string;
  name: string;
  firstName: string;
  forceReset?: ForceResetOffer;
  /** The day their email first bounced, when the viewer can mark it as working. */
  bouncedOn?: string;
  remove?: RemoveOffer;
  deleteAccount?: DeleteOffer;
  /** For whoever can assign roles, on someone else's profile: Assign a role and the admin role. */
  roles?: { admin: boolean; lastAdmin: boolean };
}) {
  const blocked = forceReset?.blocked;
  const googleOnly = forceReset?.google === "only";
  const signIn = forceReset?.signIn ?? null;
  const twoStep = forceReset?.twoStep ?? null;
  const cantSend =
    forceReset && forceReset.email !== "works" ? forceReset.email : null;
  const [open, setOpen] = useState(false);
  const [resettingTwoStep, setResettingTwoStep] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState(false);
  const [giving, setGiving] = useState(false);
  const [adminAsk, setAdminAsk] = useState<"make" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const { markEmailWorking } = useMarkEmailWorking();
  // The last-admin refusal, shown above the buttons.
  const [refused, setRefused] = useState<string | null>(null);
  const [dayLimit, setDayLimit] = useState<string | null>(null);

  async function reset() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(resetPassword({ memberId }));
      const limit = dayLimitOf(result);
      if (limit) {
        setDayLimit(limit);
        setBusy(false);
        return;
      }
      if (!result.ok && result.error === "invalid-input") {
        setRefused(Object.values(result.fieldErrors).flat()[0] ?? null);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success(
        `${googleOnly ? "Sign-in" : "Password"} reset. ${DONE[result.email](name)}`,
      );
      setOpen(false);
    } catch (error) {
      toast.error(failedText(error, "Couldn't reset the password."));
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
          {roles && (
            <>
              <DropdownMenuItem onSelect={() => setGiving(true)}>
                <BadgeCheck aria-hidden />
                Assign a role…
              </DropdownMenuItem>
              {!roles.admin && (
                <DropdownMenuItem onSelect={() => setAdminAsk("make")}>
                  <Shield aria-hidden />
                  Make an admin…
                </DropdownMenuItem>
              )}
              {roles.admin && !roles.lastAdmin && (
                <DropdownMenuItem
                  onSelect={() => setAdminAsk("remove")}
                  className="text-danger-fg [&_svg]:text-danger-fg"
                >
                  <Shield aria-hidden />
                  Remove admin role…
                </DropdownMenuItem>
              )}
              {(forceReset || bouncedOn || remove || deleteAccount) && (
                <DropdownMenuSeparator />
              )}
            </>
          )}
          {forceReset && (
            <DropdownMenuItem
              disabled={!!blocked}
              onSelect={() => {
                setRefused(null);
                setDayLimit(null);
                setOpen(true);
              }}
            >
              <KeyRound aria-hidden />
              <DropdownMenuItemText reason={blocked && BLOCKED[blocked]}>
                Force password reset…
              </DropdownMenuItemText>
            </DropdownMenuItem>
          )}
          {twoStep && (
            <DropdownMenuItem
              disabled={twoStep.admin}
              onSelect={() => setResettingTwoStep(true)}
            >
              <ShieldOff aria-hidden />
              <DropdownMenuItemText
                reason={
                  twoStep.admin && "Only the system admin can reset theirs"
                }
              >
                Reset two-step sign-in…
              </DropdownMenuItemText>
            </DropdownMenuItem>
          )}
          {signIn && (
            <DropdownMenuItem
              disabled={signIn.admin}
              onSelect={() => setChanging(true)}
            >
              <Mail aria-hidden />
              <DropdownMenuItemText
                reason={signIn.admin && "Only they can change it, in Settings"}
              >
                Change sign-in email…
              </DropdownMenuItemText>
            </DropdownMenuItem>
          )}
          {bouncedOn && (
            <DropdownMenuItem onSelect={() => void markEmailWorking(memberId)}>
              <MailCheck aria-hidden />
              <DropdownMenuItemText reason={`Bounced ${bouncedOn}`}>
                Mark email as working
              </DropdownMenuItemText>
            </DropdownMenuItem>
          )}
          {(forceReset || bouncedOn) && (remove || deleteAccount) && (
            <DropdownMenuSeparator />
          )}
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
      {roles && (
        <>
          <GiveRoleDialog
            recipient={{ kind: "member", id: memberId, name }}
            open={giving}
            onOpenChange={setGiving}
          />
          <AdminDialog
            member={{ id: memberId, name }}
            asking={adminAsk}
            onClose={() => setAdminAsk(null)}
          />
        </>
      )}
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
          title={
            googleOnly
              ? `Reset how ${name} signs in?`
              : `Reset ${name}'s password?`
          }
          description={
            googleOnly
              ? "They're signed out on every device and Google sign-in is disconnected. The app emails them a link to set a password. They can connect Google again afterwards, in Settings."
              : `They're signed out on every device, and the app emails them a link to set a new one. Their current password stops working.${forceReset?.google ? " Google sign-in is disconnected too. They can connect it again afterwards, in Settings." : ""}`
          }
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
                disabled={dayLimit !== null}
                onClick={reset}
              >
                {busy
                  ? "Resetting…"
                  : googleOnly
                    ? "Reset sign-in"
                    : "Reset password"}
              </Button>
            </>
          }
        >
          {dayLimit || refused || signIn?.bounce || cantSend ? (
            <div className="flex flex-col gap-2">
              <RefusalFlash>{dayLimit}</RefusalFlash>
              {refused && (
                <Flash variant="danger" className="whitespace-pre-line">
                  {refused}
                </Flash>
              )}
              {signIn?.bounce && (
                <BounceFlash
                  address={signIn.bounce.email}
                  firstName={firstName}
                  // While HQ can't send, the notice under it says this.
                  anyway={!cantSend}
                  onFix={
                    signIn.admin
                      ? undefined
                      : () => {
                          setOpen(false);
                          setChanging(true);
                        }
                  }
                  busy={busy}
                />
              )}
              {cantSend && (
                <CantSendFlash state={cantSend} firstName={firstName} />
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

const ANYWAY =
  "If someone else may be using the account, reset it anyway: it signs them out at once.";

/** Their email bounces, so the link may not get there. */
function BounceFlash({
  address,
  firstName,
  anyway,
  onFix,
  busy,
}: {
  address: string;
  firstName: string;
  /** Whether to say when to reset it all the same. */
  anyway: boolean;
  /** Opens Change sign-in email. Left out when only they can change it. */
  onFix?: () => void;
  busy: boolean;
}) {
  const bounces = `Emails to ${address} bounce, so the link may not arrive`;
  return (
    <Flash variant="attention">
      {onFix ? (
        <p className="wrap-anywhere">
          {`${bounces}. Fix their email first. `}
          <button
            type="button"
            disabled={busy}
            onClick={onFix}
            className={LINK}
          >
            Fix email
          </button>
        </p>
      ) : (
        <>
          <p className="wrap-anywhere">
            {`${bounces}, and ${firstName} can't sign in without it.`}
          </p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            {`Only ${firstName} can change the email, in Settings, so ask them to do that first.${anyway ? ` ${ANYWAY}` : ""}`}
          </p>
        </>
      )}
    </Flash>
  );
}

/** The reset works at once, but its link may not get through. */
function CantSendFlash({
  state,
  firstName,
}: {
  state: Exclude<EmailState, "works">;
  firstName: string;
}) {
  return (
    <Flash variant="attention">
      <p>
        {state === "stopped"
          ? "The app can't send email right now."
          : "Gmail's sending limit is reached."}
      </p>
      <p className={cn("text-fg-muted", TYPE.small)}>
        {state === "stopped"
          ? `${firstName} can't sign in until it's working again. If no link comes then, Forgot password sends one. ${ANYWAY}`
          : `The link may not get through, and ${firstName} can't sign in until one does. If none comes, Forgot password sends another. ${ANYWAY}`}
      </p>
    </Flash>
  );
}
