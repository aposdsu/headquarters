"use client";

import { Shield } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { failedText, within15s } from "@/lib/utils";
import type { HeldRole } from "@/server/roles-held";
import { dropAdmin, makeAdmin } from "../permissions/actions";
import { RolesBox } from "./roles-box";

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
  const [asking, setAsking] = useState<"make" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setRefused(null);
    try {
      const change = asking === "make" ? makeAdmin : dropAdmin;
      const result = await within15s(change({ memberId: member.id }));
      if (result.ok) {
        if (asking === "make") toast.success(`${member.name} is now an admin.`);
        setAsking(null);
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
    <>
      <RolesBox
        recipient={{ kind: "member", id: member.id, name: member.name }}
        roles={roles}
        admin={admin}
        removeAdmin={
          admin && !lastAdmin
            ? () => {
                setRefused(null);
                setAsking("remove");
              }
            : undefined
        }
        more={
          !admin && (
            <li>
              <button
                type="button"
                onClick={() => {
                  setRefused(null);
                  setAsking("make");
                }}
                className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
              >
                <Shield aria-hidden className="size-4" />
                <span className="flex-1">Make an admin…</span>
              </button>
            </li>
          )
        }
      />
      <Dialog
        open={asking !== null}
        onOpenChange={(o) => !o && !busy && setAsking(null)}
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
                : "They lose admin permissions now. Other grants stay."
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
            {refused && <RefusalFlash>{refused}</RefusalFlash>}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
