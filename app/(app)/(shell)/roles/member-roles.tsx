"use client";

import { Shield } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { failedText, within15s } from "@/lib/utils";
import type { HeldRole } from "@/server/roles-held";
import { dropAdmin, makeAdmin } from "../permissions/actions";
import { RolesBox } from "./roles-box";

type Ask = "make" | "remove";

/** "Make … an admin?" and "Remove … as an admin?", for the Roles box and the member's menu. */
export function AdminDialog({
  member,
  asking,
  onClose,
}: {
  member: { id: string; name: string };
  asking: Ask | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const { withCheck, question } = useAddressCheck();

  async function confirm() {
    setBusy(true);
    setRefused(null);
    try {
      const result = await withCheck((checked) =>
        within15s(
          asking === "make"
            ? makeAdmin({ memberId: member.id }, checked)
            : dropAdmin({ memberId: member.id }),
        ),
      );
      if (!result) return setBusy(false);
      if (result.ok) {
        if (asking === "make") toast.success(`${member.name} is now an admin.`);
        onClose();
      } else if (refusalOf(result)) setRefused(refusalOf(result));
      else
        setRefused(
          asking === "make"
            ? "Couldn't make them an admin. Try again."
            : "Couldn't remove the admin role. Try again.",
        );
    } catch (error) {
      setRefused(failedText(error, "Couldn't save the change."));
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={asking !== null}
      onOpenChange={(o) => !o && !busy && onClose()}
    >
      {asking && (
        <DialogContent
          title={
            asking === "make"
              ? `Make ${member.name} an admin?`
              : `Remove ${member.name} as an admin?`
          }
          description={
            asking === "make"
              ? "Admins can change every permission in the chapter until the role is removed. The role doesn't end with the term."
              : "They lose admin permissions now. Other assignments stay."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                variant={asking === "make" ? "primary" : "danger"}
                busy={busy}
                onClick={() => void confirm()}
              >
                {asking === "make" ? "Make admin" : "Remove admin"}
              </Button>
            </>
          }
        >
          {question}
          {refused && <RefusalFlash>{refused}</RefusalFlash>}
        </DialogContent>
      )}
    </Dialog>
  );
}

/** A member's Roles box: what's given to them directly, and making them an admin or taking it away. */
export function MemberRoles({
  member,
  roles,
  admin,
  lastAdmin,
}: {
  member: { id: string; name: string };
  roles: HeldRole[];
  admin: boolean;
  /** They're the only person who can change permissions, so the role can't go. */
  lastAdmin: boolean;
}) {
  const [asking, setAsking] = useState<Ask | null>(null);
  return (
    <>
      <RolesBox
        recipient={{ kind: "member", id: member.id, name: member.name }}
        roles={roles}
        admin={admin}
        removeAdmin={
          admin && !lastAdmin ? () => setAsking("remove") : undefined
        }
        more={
          !admin && (
            <li>
              <button
                type="button"
                onClick={() => setAsking("make")}
                className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
              >
                <Shield aria-hidden className="size-4" />
                <span className="flex-1">Make an admin…</span>
              </button>
            </li>
          )
        }
      />
      <AdminDialog
        member={member}
        asking={asking}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
