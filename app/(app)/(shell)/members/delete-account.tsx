"use client";

import {
  Archive,
  Newspaper,
  Trash2,
  UserMinus,
  type LucideIcon,
} from "lucide-react";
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
import type { BlogImpact } from "@/server/blog/read";
import { deleteMemberAccount } from "./actions";
import { LastAdminDialog } from "./remove-member";

// Deleting a member's account: the confirmation with what changes, guarded by
// typing their name because it can't be undone, and the refusal for the
// chapter's only admin.

/** What the "…" menu needs to offer Delete account. */
export type DeleteOffer = {
  /** What removing them ends, or null when they're already removed. */
  impact: RemovalImpact | null;
  /** What they wrote on the blog, while it's on. */
  blog?: BlogImpact;
  /** They're the only one who can change permissions: the refusal opens instead. */
  lastAdmin: boolean;
};

/** Ignoring letter case and extra spaces, as the typed name is compared. */
const loose = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export function DeleteDialog({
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
  offer: DeleteOffer;
}) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // The last-admin refusal, when someone else's change got there first.
  const [refused, setRefused] = useState<string | null>(null);

  if (offer.lastAdmin) {
    return (
      <LastAdminDialog
        open={open}
        onOpenChange={onOpenChange}
        title={`${name} can't be deleted`}
      />
    );
  }

  const matches = loose(typed) === loose(name);

  async function remove() {
    if (busy || !matches) return;
    setBusy(true);
    try {
      const result = await within15s(deleteMemberAccount({ memberId }));
      if (!result.ok && result.error === "invalid-input") {
        setRefused(Object.values(result.fieldErrors).flat()[0] ?? null);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      toast.success("Account deleted.");
      onOpenChange(false);
      router.push("/members/removed");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't delete the account. Try again.");
    }
    setBusy(false);
  }

  const positions = offer.impact?.positions.length ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) {
          setRefused(null);
          setTyped("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={`Delete ${name}'s account?`}
        description="This can't be undone. HQ deletes their personal details and keeps their name in the chapter's history."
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
              disabled={!matches}
              type="submit"
              form="delete-account-form"
            >
              {busy ? "Deleting…" : "Delete account"}
            </Button>
          </>
        }
      >
        {refused && (
          <Flash variant="danger" className="mb-3 whitespace-pre-line">
            {refused}
          </Flash>
        )}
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
          <ul className="divide-y divide-border-muted">
            {offer.impact && (
              <Change
                icon={UserMinus}
                title="Removed from the chapter"
                detail={
                  positions === 0
                    ? "No positions, upcoming sign-ups or open tasks"
                    : `Leaves ${positions} ${positions === 1 ? "position" : "positions"}`
                }
              />
            )}
            <Change
              icon={Trash2}
              title="Personal details deleted"
              detail="Contact details, address, birthday, photo, profile fields and Google connection"
            />
            <Change
              icon={Archive}
              title="Name kept"
              detail="On past events, credit and payments"
            />
            {offer.blog && <BlogChange {...offer.blog} />}
          </ul>
        </section>
        <form
          id="delete-account-form"
          noValidate
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void remove();
          }}
        >
          <Field
            id="delete-account-name"
            label={
              <span className="font-normal">
                Type <strong className="font-semibold">{name}</strong> to
                confirm
              </span>
            }
          >
            {(props) => (
              <input
                {...props}
                value={typed}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                onChange={(e) => setTyped(e.target.value)}
                className={fieldClass()}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What stays of their blog, and the drafts that go; nothing when they wrote none. */
function BlogChange({ drafts, stays }: BlogImpact) {
  const gone =
    drafts > 0 &&
    `${drafts} ${drafts === 1 ? "draft is" : "drafts are"} deleted.`;
  if (!stays && !gone) return null;
  return (
    <Change
      icon={Newspaper}
      title={
        stays
          ? "Blog posts and comments stay"
          : // Placeholder copy, not yet worded by the designer.
            "Blog drafts deleted"
      }
      detail={[stays && "Shown as Former member.", gone]
        .filter(Boolean)
        .join(" ")}
    />
  );
}

function Change({
  icon: Icon,
  title,
  detail,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
}) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0">
        <span className="block">{title}</span>
        <span className={cn("block text-fg-muted", TYPE.small)}>{detail}</span>
      </span>
    </li>
  );
}
