"use client";

import { KeyRound, Shield, ShieldOff } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { PickOne, type PickableMember } from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s, failedText } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { CheckedAddress } from "@/server/members/address-check";
import type { TwoStepResetOffer } from "@/server/two-step";
import { PersonAvatar, PersonRow, RowMenuButton } from "../../system/people";
import { Box } from "../groups/parts";
import { ResetTwoStepDialog } from "../members/reset-two-step";

// The admins list, on the Permissions page's Admins tab ("chapter") and the
// system admin's Admins page ("system"): the same rows, picker and
// confirmations, each with its own words.

export type AdminItem = {
  memberId: string;
  name: string;
  initials: string;
  /** "Admin since Dec 10, 2026 · added by Diego Flores" */
  meta: string;
  /**
   * On the system admin's page, for an admin who set two-step sign-in up: what
   * its confirmation says.
   */
  twoStep?: TwoStepResetOffer;
};

type Change = (
  input: { memberId: string },
  /** Their address was checked, when that was asked. */
  checked?: CheckedAddress[],
) => Promise<ActionResult<{ name: string }>>;
type Variant = "chapter" | "system";

const COPY = {
  chapter: {
    pickLabel: "Search everyone with an HQ account",
    addHint: "Officers, members and alumni can all be admins.",
    addLine: null,
    add: "Make admin",
    adding: "Make admin",
    added: (name: string) => `${name} is now an admin.`,
    removeTitle: (name: string) => `Remove ${name} as an admin?`,
    removeBody:
      "They lose every admin permission now. Anything else they've been granted stays. This is recorded in the audit log.",
    remove: "Remove admin",
  },
  system: {
    pickLabel: "Member",
    addHint: "Only members can be admins.",
    addLine:
      "Admins can change every permission in the chapter until you or another admin remove the role.",
    add: "Add admin",
    adding: "Adding…",
    added: (name: string) => `${name} is an admin.`,
    removeTitle: (name: string) => `Remove ${name}'s admin role?`,
    removeBody:
      "They stay a member and keep what their positions let them do, but can no longer change permissions as an admin.",
    remove: "Remove admin role",
  },
} satisfies Record<Variant, unknown>;

/** The refusal's words, when the action refused; null for any other failure. */
const refusal = (r: ActionResult<unknown>) =>
  !r.ok && r.error === "invalid-input"
    ? (Object.values(r.fieldErrors).flat()[0] ?? null)
    : null;

/** "Add an admin" and its dialog (a sheet on phones), choosing one person. */
export function AddAdmin({
  variant,
  people,
  add,
  buttonVariant,
  className,
  button,
  invite,
}: {
  variant: Variant;
  people: PickableMember[];
  add: Change;
  buttonVariant?: "primary" | "default";
  className?: string;
  /** What opens the dialog, in place of the "Add an admin" button. */
  button?: (open: () => void) => ReactNode;
  /**
   * "Invite someone who isn't a member yet": closes this dialog for the
   * invitation's, in its place.
   */
  invite?: () => void;
}) {
  const copy = COPY[variant];
  const id = useId();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const { withCheck, question } = useAddressCheck();

  async function save() {
    if (busy) return;
    if (!chosen) return setError("Choose a member.");
    setBusy(true);
    try {
      const result = await withCheck((checked) =>
        within15s(add({ memberId: chosen }, checked)),
      );
      if (!result) return setBusy(false);
      if (result.ok) {
        toast.success(copy.added(result.data.name));
        setOpen(false);
        setChosen(null);
      } else {
        setError(refusal(result) ?? "Couldn't add the admin. Try again.");
      }
    } catch (error) {
      setError(failedText(error, "Couldn't add the admin."));
    }
    setBusy(false);
  }

  const start = () => {
    setChosen(null);
    setError(undefined);
    setOpen(true);
  };

  return (
    <>
      {button ? (
        button(start)
      ) : (
        <Button variant={buttonVariant} onClick={start} className={className}>
          Add an admin
        </Button>
      )}
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent
          title="Add an admin"
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button variant="primary" busy={busy} onClick={save}>
                {busy ? copy.adding : copy.add}
              </Button>
            </>
          }
        >
          <PickOne
            id={`${id}-person`}
            describedBy={`${id}-hint`}
            items={people}
            value={chosen}
            onChange={(next) => {
              setChosen(next);
              setError(undefined);
            }}
            label={copy.pickLabel}
            title="Add an admin"
            placeholder={copy.pickLabel}
            noMatch={(s) => `No one matches "${s}".`}
            error={error}
          />
          <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
            {copy.addHint}
          </p>
          {copy.addLine && (
            <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
              {copy.addLine}
            </p>
          )}
          {invite && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                invite();
              }}
              className="mt-3 text-left text-link underline"
            >
              Invite someone who isn&apos;t a member yet
            </button>
          )}
          {question}
          {error && (
            <Flash variant="danger" className="mt-4 whitespace-pre-line">
              {error}
            </Flash>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The "Admins" box: a row per admin, each with "Remove admin role…" and, on
 * the system admin's page, "Reset two-step sign-in…".
 */
export function AdminsBox({
  variant,
  admins,
  last,
  remove,
  resetTwoStep,
  forceReset,
  hint,
  emptyAction,
}: {
  variant: Variant;
  admins: AdminItem[];
  /** The admin who's the only person who can change permissions, if there's one. */
  last: string | null;
  /** Remove admin role, left out while the admin role can't be removed. */
  remove?: Change;
  resetTwoStep?: ComponentProps<typeof ResetTwoStepDialog>["reset"];
  /** The system admin's Force password reset, while that feature is on. */
  forceReset?: Change;
  hint?: string;
  /** The empty state's button, when there are no admins. */
  emptyAction?: ReactNode;
}) {
  const [removing, setRemoving] = useState<AdminItem | null>(null);
  const [forcing, setForcing] = useState<AdminItem | null>(null);
  const [refusing, setRefusing] = useState<AdminItem | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const only = admins.find((a) => a.memberId === last);

  return (
    <>
      <Box title="Admins" count={admins.length}>
        {hint && (
          <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>{hint}</li>
        )}
        {admins.length === 0 && (
          <NoAdmins variant={variant} action={emptyAction} />
        )}
        {admins.map((a) => (
          <PersonRow
            key={a.memberId}
            avatar={
              variant === "system" ? (
                <PersonAvatar initials={a.initials} />
              ) : (
                <MemberAvatar initials={a.initials} size={32} />
              )
            }
            name={a.name}
            lines={[a.meta]}
            menu={
              // On the Permissions page the only admin's row offers nothing.
              (variant === "system" || a !== only) &&
              (remove || forceReset || a.twoStep) && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <RowMenuButton name={a.name} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {forceReset && (
                      <DropdownMenuItem onSelect={() => setForcing(a)}>
                        <KeyRound aria-hidden />
                        Force password reset…
                      </DropdownMenuItem>
                    )}
                    {a.twoStep && (
                      <DropdownMenuItem
                        onSelect={() => setResetting(a.memberId)}
                      >
                        <ShieldOff aria-hidden />
                        Reset two-step sign-in…
                      </DropdownMenuItem>
                    )}
                    {remove && (forceReset || a.twoStep) && (
                      <DropdownMenuSeparator />
                    )}
                    {remove && (
                      <DropdownMenuItem
                        onSelect={() =>
                          a === only ? setRefusing(a) : setRemoving(a)
                        }
                        className="text-danger-fg [&_svg]:text-danger-fg"
                      >
                        <ShieldOff aria-hidden />
                        Remove admin role…
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            }
          />
        ))}
      </Box>
      {variant === "chapter" && only && (
        <p className="mt-2 text-fg-muted">
          {only.name} is the only admin. Add another admin before removing them.
        </p>
      )}
      {resetTwoStep &&
        admins.map(
          (a) =>
            a.twoStep && (
              <ResetTwoStepDialog
                key={a.memberId}
                open={resetting === a.memberId}
                onOpenChange={(open) => setResetting(open ? a.memberId : null)}
                memberId={a.memberId}
                name={a.name}
                offer={a.twoStep}
                reset={resetTwoStep}
              />
            ),
        )}
      {remove && (
        <RemoveAdmin
          variant={variant}
          admin={removing}
          remove={remove}
          onClose={() => setRemoving(null)}
        />
      )}
      {forceReset && (
        <ForceReset
          admin={forcing}
          reset={forceReset}
          onClose={() => setForcing(null)}
        />
      )}
      <Dialog
        open={refusing !== null}
        onOpenChange={(o) => !o && setRefusing(null)}
      >
        {refusing && (
          <DialogContent
            title={`${refusing.name} is the only admin`}
            description="The chapter needs someone who can change permissions. Add another admin first."
            hideX
            footer={
              <DialogClose asChild>
                <Button variant="primary">Close</Button>
              </DialogClose>
            }
          />
        )}
      </Dialog>
    </>
  );
}

function NoAdmins({
  variant,
  action,
}: {
  variant: Variant;
  action?: ReactNode;
}) {
  return (
    <li className="flex flex-col items-center gap-2 p-8 text-center">
      <Shield aria-hidden className="size-6 text-fg-muted" />
      <h3 className="text-base leading-6 font-semibold">No admins yet</h3>
      <p className="text-fg-muted">
        {variant === "system"
          ? "The first admin sets up the chapter: its terms, members and permissions. Invite them by email; they join as a member and are an admin from the start."
          : "Add the first admin. They set up the chapter from there."}
      </p>
      {/* 16px above the button, with the gap. */}
      {action && <div className="mt-2">{action}</div>}
    </li>
  );
}

/** The system admin's Force password reset, with its confirmation. */
function ForceReset({
  admin,
  reset,
  onClose,
}: {
  admin: AdminItem | null;
  reset: Change;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm(a: AdminItem) {
    if (busy) return;
    setBusy(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't force a password reset. Try again.";
    try {
      const result = await within15s(reset({ memberId: a.memberId }));
      if (result.ok) {
        setError(null);
        onClose();
        toast.success(`${a.name} was signed out and emailed a link.`);
      } else {
        setError(refusal(result) ?? failed);
      }
    } catch {
      setError(failed);
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={admin !== null}
      onOpenChange={(o) => {
        if (o || busy) return;
        setError(null);
        onClose();
      }}
    >
      {admin && (
        <DialogContent
          title={`Make ${admin.name} choose a new password?`}
          description="They're signed out everywhere now and emailed a link to choose a new one. They can't sign in until they do. Use this when someone else may know their password."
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
                onClick={() => void confirm(admin)}
              >
                Force password reset
              </Button>
            </>
          }
        >
          {error && (
            <Flash variant="danger" className="whitespace-pre-line">
              {error}
            </Flash>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

function RemoveAdmin({
  variant,
  admin,
  remove,
  onClose,
}: {
  variant: Variant;
  admin: AdminItem | null;
  remove: Change;
  onClose: () => void;
}) {
  const copy = COPY[variant];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm(a: AdminItem) {
    if (busy) return;
    setBusy(true);
    const couldnt = "Couldn't remove the admin role.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(remove({ memberId: a.memberId }));
      if (result.ok || result.error === "not-found") {
        setError(null);
        onClose();
      } else {
        setError(refusal(result) ?? failed);
      }
    } catch (error) {
      setError(failedText(error, couldnt));
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={admin !== null}
      onOpenChange={(o) => {
        if (o || busy) return;
        setError(null);
        onClose();
      }}
    >
      {admin && (
        <DialogContent
          title={copy.removeTitle(admin.name)}
          description={copy.removeBody}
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
                onClick={() => void confirm(admin)}
              >
                {copy.remove}
              </Button>
            </>
          }
        >
          {error && (
            <Flash variant="danger" className="whitespace-pre-line">
              {error}
            </Flash>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
