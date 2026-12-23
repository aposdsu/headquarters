"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import {
  deleteRefusal,
  type AccountTypeRow,
  type GivenToType,
} from "@/server/account-types";
import { Affected } from "../../../groups/parts";
import { goesWithIt } from "./goes-with-it";
import { removeAccountType } from "../../actions";

// Deleting an account type: a dialog that refuses (members have it this term,
// or another type builds on it) or asks. The refusal is worked out here from
// what the page loaded, and the action checks again, so a stale page is
// refused in the same words.

/** The Members page on this account type's tab. */
export const rosterTab = (accountTypeId: string) =>
  `/members?tab=${accountTypeId}`;

export function DeleteAccountTypeDialog({
  type,
  types,
  given,
  rosterOn,
  onClose,
  onDeleted,
}: {
  type: AccountTypeRow | null;
  types: AccountTypeRow[];
  /** What each type was given, which goes when it's deleted. */
  given: Record<string, GivenToType>;
  /** The Members page is on, so the refusal can link to its tab. */
  rosterOn: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [saving, setSaving] = useState(false);
  // What the action refused with, when the page was out of date.
  const [late, setLate] = useState<string | null>(null);
  // Why deleting it can't go ahead for the chapter as a whole.
  const [refused, setRefused] = useState<string | null>(null);
  const goes = goesWithIt(type ? given[type.id] : undefined);
  const refusal = type ? (late ?? deleteRefusal(type, types)) : null;

  function close() {
    setLate(null);
    setRefused(null);
    onClose();
  }

  async function remove() {
    if (!type) return;
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(removeAccountType({ id: type.id }));
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Account type deleted.");
        onDeleted();
        close();
      } else if (refusalOf(result)) {
        setRefused(refusalOf(result));
      } else if (result.error === "invalid-input") {
        setLate(result.fieldErrors.id?.[0] ?? "It can't be deleted now.");
      } else {
        // Placeholder copy, not yet worded by the designer.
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
                  See them in Members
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
          description={`Members who had it in past terms keep it in those terms' records.${
            goes.length
              ? " Roles and feature switches given to it are taken away."
              : ""
          }`}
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
        >
          {goes.length > 0 && (
            <Affected rows={goes.map((label) => ({ label }))} />
          )}
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      )}
    </Dialog>
  );
}
