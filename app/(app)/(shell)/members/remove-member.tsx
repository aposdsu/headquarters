"use client";

import {
  Briefcase,
  Calendar,
  CalendarX,
  ListChecks,
  MapPin,
  Undo2,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn, within15s } from "@/lib/utils";
import type { RemovalImpact } from "@/server/members/removal-impact";
import type { LostStatus } from "@/server/members/removal";
import { removeFromChapter, restore, whatRemovingChanges } from "./actions";
import { keepsCalendarsLine, removalLines } from "./removal-words";

// Removing a member from the chapter and restoring them: the confirmation
// with what changes, the refusal for the chapter's only admin, and Restore.

/** What the "…" menu needs to offer Remove from chapter. */
export type RemoveOffer = {
  /** They're the only one who can change permissions: the refusal opens instead. */
  lastAdmin: boolean;
};

export function RemoveDialog({
  open,
  onOpenChange,
  memberId,
  name,
  offer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memberId: string;
  name: string;
  offer: RemoveOffer;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // The last-admin refusal, when someone else's change got there first.
  const [refused, setRefused] = useState<string | null>(null);
  const { answer, retry } = useRemovalImpact(
    memberId,
    open && !offer.lastAdmin,
  );
  const known = typeof answer === "object";

  if (offer.lastAdmin) {
    return (
      <LastAdminDialog
        open={open}
        onOpenChange={onOpenChange}
        title={`${name} can't be removed`}
      />
    );
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(removeFromChapter({ memberId }));
      if (!result.ok && result.error === "invalid-input") {
        setRefused(Object.values(result.fieldErrors).flat()[0] ?? null);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success(`Removed. ${name} can't sign in.`);
      onOpenChange(false);
      router.refresh();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't remove them. Try again.");
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) setRefused(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={`Remove ${name} from the chapter?`}
        description="They're signed out and can't sign in. Their history and their place in the family tree stay, and you can restore them later."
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
              disabled={!known}
              onClick={remove}
            >
              {busy ? "Removing…" : "Remove from chapter"}
            </Button>
          </>
        }
      >
        {refused && (
          <Flash variant="danger" className="mb-3 whitespace-pre-line">
            {refused}
          </Flash>
        )}
        <ChangesBox answer={answer} retry={retry}>
          {known && <Changes impact={answer} />}
        </ChangesBox>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Opens instead of the confirmation when the member is the chapter's only
 * admin, so removing or deleting them isn't offered as a choice that fails.
 */
export function LastAdminDialog({
  open,
  onOpenChange,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideX
        title={title}
        description={
          <>
            They&apos;re the chapter&apos;s only admin, and someone has to be
            able to change permissions. Make another member an admin in{" "}
            <Link
              href="/permissions?tab=admins"
              className="text-link underline"
            >
              Permissions
            </Link>{" "}
            first.
          </>
        }
        footer={
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        }
      />
    </Dialog>
  );
}

/** What removing the member changes, or how far finding out has got. */
type Answer = RemovalImpact | "checking" | "failed";

/** Asks what removing the member changes, each time `open` turns true. */
export function useRemovalImpact(memberId: string, open: boolean) {
  const [answer, setAnswer] = useState<Answer>("checking");
  const [attempt, setAttempt] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setAnswer("checking");
  }
  useEffect(() => {
    if (!open) return;
    let wanted = true;
    within15s(whatRemovingChanges({ memberId }), { read: true }).then(
      (r) => wanted && setAnswer(r.ok ? r.data : "failed"),
      () => wanted && setAnswer("failed"),
    );
    return () => {
      wanted = false;
    };
  }, [memberId, open, attempt]);
  return {
    answer,
    retry: () => {
      setAnswer("checking");
      setAttempt((n) => n + 1);
    },
  };
}

/** The "What changes" box, which says so while it's checking and when it couldn't. */
export function ChangesBox({
  answer,
  retry,
  children,
}: {
  answer: Answer | null;
  retry: () => void;
  /** The rows, once they're known. */
  children: ReactNode;
}) {
  return (
    <>
      <section
        aria-label="What changes"
        aria-busy={answer === "checking"}
        className="overflow-hidden rounded-md border border-border-default"
      >
        <h3
          className={cn(
            "border-b border-border-default bg-canvas-subtle px-4 py-3",
            TYPE.sectionTitle,
          )}
        >
          What changes
        </h3>
        {answer === "checking" ? (
          <SkeletonRows />
        ) : answer === "failed" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
          >
            Couldn&apos;t check what this changes.
            <Button size="small" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : (
          children
        )}
      </section>
      {/* Said about everyone, so it doesn't give away who owes money. */}
      {typeof answer === "object" && answer?.owedCents === "hidden" && (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          You can&apos;t see what they owe. Check with the Treasurer first.
        </p>
      )}
    </>
  );
}

/** A facts row for each thing removing them ends, and what they still owe. */
function Changes({ impact }: { impact: RemovalImpact }) {
  const { positions, events, tasks } = removalLines(impact);
  const keeps = keepsCalendarsLine(impact.keepsCalendars, "remove them");
  const owed = typeof impact.owedCents === "number" ? impact.owedCents : null;
  return (
    <ul className="divide-y divide-border-muted">
      {!positions && !events && !tasks && (
        <li className="px-4 py-3 text-fg-muted">
          No positions, upcoming sign-ups or open tasks.
        </li>
      )}
      {positions && <Change icon={Briefcase} {...positions} />}
      {events && <Change icon={MapPin} {...events} />}
      {tasks && <Change icon={ListChecks} {...tasks} />}
      {owed !== null && (
        <Change
          icon={Wallet}
          title={`Still owes ${money(owed)}`}
          detail="Leaves Who owes what. It comes back if they're restored."
        />
      )}
      {impact.losesCalendars && (
        <Change
          icon={CalendarX}
          title="Loses the Google calendars shared with them"
          detail="If they're restored, someone has to share them again."
        />
      )}
      {keeps && <Change icon={Calendar} {...keeps} />}
    </ul>
  );
}

export function Change({
  icon: Icon,
  title,
  detail,
}: {
  icon: LucideIcon;
  title: string;
  detail: string | null;
}) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0">
        <span className="block">{title}</span>
        {detail && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {detail}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * "Restore…" and its confirmation, on the Removed tab and a removed member's
 * profile. Someone whose status was deleted while they were away needs another
 * one, from an officer who may give it.
 */
export function RestoreButton({
  memberId,
  name,
  lost: known,
  sharing,
  className,
}: {
  memberId: string;
  name: string;
  lost: LostStatus | null;
  /** Whether HQ shares the chapter's Google calendars. */
  sharing: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Deleted since the page loaded, which only restoring them finds out.
  const [late, setLate] = useState<LostStatus | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string | null>(null);
  const { withCheck, question } = useAddressCheck();
  const lost = late ?? known;
  const stuck = lost !== null && lost.choices === null;

  function toggle(next: boolean) {
    setLate(null);
    setStatus("");
    setError(undefined);
    setRefused(null);
    setOpen(next);
  }

  async function confirm() {
    if (busy) return;
    if (lost && !status) return setError("Choose a status.");
    setBusy(true);
    try {
      const result = await withCheck((checked) =>
        within15s(
          restore(
            { memberId, ...(status && { accountTypeId: status }) },
            checked,
          ),
        ),
      );
      if (!result) return setBusy(false);
      // About them, or the status just chosen, and not about the one they lost.
      if (refusalOf(result) && (status || !("lost" in result))) {
        setRefused(refusalOf(result));
        setBusy(false);
        return;
      }
      if ("lost" in result) {
        setLate(result.lost);
        setStatus("");
        // Theirs went just now, or the one chosen did: either way, choose again.
        setError(status ? "Choose a status." : undefined);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      if (result.data.changed) {
        toast.success(`Restored. ${name} can sign in again.`);
      } else {
        const done = `${name} had already been restored`;
        if (status) {
          toast.info(
            `${done}, so the status you chose wasn't saved. Check theirs in Members.`,
            { duration: Infinity, closeButton: true },
          );
        } else {
          toast.info(`${done}.`);
        }
      }
      setOpen(false);
      router.refresh();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't restore them. Try again.");
    }
    setBusy(false);
  }

  return (
    <>
      {question}
      <Button size="small" className={className} onClick={() => toggle(true)}>
        <Undo2 aria-hidden />
        Restore…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && toggle(next)}>
        {stuck ? (
          <DialogContent
            hideX
            title={`${name} can't be restored yet`}
            description={`Their status, ${lost.name}, was deleted, and you can't give them another. Ask an admin to restore them.`}
            footer={
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            }
          />
        ) : (
          <DialogContent
            title={`Restore ${name}?`}
            description={`They can sign in again. Their old positions, ${sharing ? "sign-ups, tasks and shared Google calendars" : "sign-ups and tasks"} don't come back.`}
            onInteractOutside={(e) => busy && e.preventDefault()}
            onEscapeKeyDown={(e) => busy && e.preventDefault()}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Cancel</Button>
                </DialogClose>
                <Button variant="primary" busy={busy} onClick={confirm}>
                  {busy ? "Restoring…" : "Restore"}
                </Button>
              </>
            }
          >
            {lost?.choices && (
              <Field
                id="restore-status"
                label="Status"
                hint={`Theirs, ${lost.name}, was deleted.`}
                error={error}
              >
                {(props) => (
                  <select
                    {...props}
                    value={status}
                    onChange={(e) => {
                      setStatus(e.target.value);
                      setRefused(null);
                      setError(undefined);
                    }}
                    className={fieldClass(error)}
                  >
                    <option value="">Choose a status</option>
                    {lost.choices!.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <RefusalFlash className={lost?.choices ? "mt-3" : ""}>
              {refused}
            </RefusalFlash>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
