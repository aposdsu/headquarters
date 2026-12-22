"use client";

import { Briefcase, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { RemovalImpact } from "@/server/members/removal";
import { removeFromChapter, restore } from "./actions";

// Removing a member from the chapter and restoring them: the confirmation
// with what changes, the refusal for the chapter's only admin, and Restore.

/** What the "…" menu needs to offer Remove from chapter. */
export type RemoveOffer = {
  impact: RemovalImpact;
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
        description="They're signed out and can't sign in. Their history stays for reports, and you can restore them later."
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button variant="danger" busy={busy} onClick={remove}>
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
        <WhatChanges impact={offer.impact} />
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
            <Link href="/permissions?tab=admins" className="text-link">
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

/** The "What changes" box: a facts row for each thing removing them ends. */
export function WhatChanges({ impact }: { impact: RemovalImpact }) {
  const count = impact.positions.length;
  return (
    <section
      aria-label="What changes"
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
      {count === 0 ? (
        <p className="px-4 py-3 text-fg-muted">
          No positions, upcoming sign-ups or open tasks.
        </p>
      ) : (
        <ul className="divide-y divide-border-muted">
          <li className="flex gap-3 px-4 py-3">
            <Briefcase
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-fg-muted"
            />
            <span className="min-w-0">
              <span className="block">
                Leaves {count} {count === 1 ? "position" : "positions"}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {impact.positions.map((p) => `${p.name}, ${p.term}`).join("; ")}
              </span>
            </span>
          </li>
        </ul>
      )}
    </section>
  );
}

/** "Restore…" and its confirmation, on the Removed tab and a removed member's profile. */
export function RestoreButton({
  memberId,
  name,
  className,
}: {
  memberId: string;
  name: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Set once HQ has said the status they had is gone.
  const [asking, setAsking] = useState<{
    error: string;
    statuses: { id: string; name: string }[];
  } | null>(null);
  const [status, setStatus] = useState("");

  function toggle(next: boolean) {
    setAsking(null);
    setStatus("");
    setOpen(next);
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(
        restore({ memberId, ...(status && { accountTypeId: status }) }),
      );
      if ("statuses" in result) {
        setAsking({
          error: result.fieldErrors.accountTypeId[0],
          statuses: result.statuses,
        });
        setStatus("");
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success(`Restored. ${name} can sign in again.`);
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
      <Button size="small" className={className} onClick={() => toggle(true)}>
        <Undo2 aria-hidden />
        Restore…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && toggle(next)}>
        <DialogContent
          title={`Restore ${name}?`}
          description="They can sign in again. Their old positions, sign-ups and tasks don't come back."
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
          {asking && (
            <Field id="restore-status" label="Status" error={asking.error}>
              {(props) => (
                <select
                  {...props}
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className={fieldClass(asking.error)}
                >
                  <option value="">Choose a status</option>
                  {asking.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
