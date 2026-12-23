"use client";

import {
  Archive,
  Calendar,
  Newspaper,
  Trash2,
  User,
  UserMinus,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import type { BlogImpact } from "@/server/blog/read";
import { deleteMemberAccount } from "./actions";
import { keepsCalendarsLine, removalSummary } from "./removal-words";
import {
  Change,
  ChangesBox,
  LastAdminDialog,
  useRemovalImpact,
} from "./remove-member";

// Deleting a member's account: the confirmation with what changes, guarded by
// typing their name because it can't be undone, and the refusal for the
// chapter's only admin.

/** What the "…" menu needs to offer Delete account. */
export type DeleteOffer = {
  /** Already removed from the chapter, so deleting ends nothing more there. */
  removed: boolean;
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
  const { answer, retry } = useRemovalImpact(
    memberId,
    open && !offer.lastAdmin,
  );
  const impact = typeof answer === "object" ? answer : null;
  const keeps =
    impact && keepsCalendarsLine(impact.keepsCalendars, "delete their account");
  // For someone already removed, nothing else here is about what they lose.
  const shown =
    offer.removed && impact ? { ...impact, owedCents: null } : answer;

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
    if (busy || !matches || !impact) return;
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
        // The name typed is only a check.
        changed={false}
        description="This can't be undone. HQ deletes their personal details and keeps their name only in the chapter's own records."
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
              disabled={!matches || !impact}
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
        <ChangesBox answer={shown} retry={retry}>
          <ul className="divide-y divide-border-muted">
            {impact && !offer.removed && (
              <Change
                icon={UserMinus}
                title="Removed from the chapter"
                detail={removalSummary(impact)}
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
              detail="On past sign-up lists, credit, payments, positions and the record of changes"
            />
            <Change
              icon={User}
              title="Former member everywhere else"
              detail="The family tree, their profile and reports they shared"
            />
            {offer.blog && <BlogChange {...offer.blog} />}
            {keeps && <Change icon={Calendar} {...keeps} />}
          </ul>
        </ChangesBox>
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
