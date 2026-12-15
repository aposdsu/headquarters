"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { deleteRefusal, type AccountTypeRow } from "@/server/account-types";
import { removeAccountType } from "../../actions";

// DESIGN.md › Chapter settings › Account types › Deleting: a dialog that
// refuses (members have it this term, or another type builds on it) or asks.
// The refusal is worked out here from what the page loaded, and the action
// checks again, so a stale page is refused in the same words.

/** The Members page on this account type's tab. */
export const rosterTab = (accountTypeId: string) =>
  `/members?tab=${accountTypeId}`;

export function DeleteAccountTypeDialog({
  type,
  types,
  rosterOn,
  onClose,
  onDeleted,
}: {
  type: AccountTypeRow | null;
  types: AccountTypeRow[];
  /** The Members page is on, so the refusal can link to its tab. */
  rosterOn: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [saving, setSaving] = useState(false);
  // What the action refused with, when the page was out of date.
  const [late, setLate] = useState<string | null>(null);
  const refusal = type ? (late ?? deleteRefusal(type, types)) : null;

  function close() {
    setLate(null);
    onClose();
  }

  async function remove() {
    if (!type) return;
    setSaving(true);
    try {
      const result = await within15s(removeAccountType({ id: type.id }));
      if (result.ok) {
        // Placeholder copy: DESIGN.md has no toast for this.
        toast.success("Account type deleted.");
        onDeleted();
        close();
      } else if (result.error === "invalid-input") {
        setLate(result.fieldErrors.id?.[0] ?? "It can't be deleted now.");
      } else {
        // Placeholder copy, after DESIGN.md › Error states › An action failed.
        toast.error("Couldn't delete the account type. Try again.");
      }
    } catch {
      toast.error("Couldn't delete the account type. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={type !== null} onOpenChange={(open) => !open && close()}>
      {type && refusal && (
        <DialogContent
          title={`${type.name} can't be deleted`}
          description={refusal}
          footer={
            <>
              {rosterOn && type.memberCount > 0 && (
                <Link
                  href={rosterTab(type.id)}
                  className="mr-auto self-center text-link"
                >
                  See them on the roster
                </Link>
              )}
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            </>
          }
        />
      )}
      {type && !refusal && (
        <DialogContent
          title={`Delete ${type.name}?`}
          description="Members who had it in past terms keep it in those terms' records."
          onInteractOutside={(e) => saving && e.preventDefault()}
          onEscapeKeyDown={(e) => saving && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void remove()}
              >
                {saving ? "Deleting…" : "Delete account type"}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}
