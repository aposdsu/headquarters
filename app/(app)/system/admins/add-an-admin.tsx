"use client";

import { useState } from "react";
import type { PickableMember } from "@/components/member-picker";
import { AddAdmin } from "../../(shell)/permissions/admins";
import { AddPersonButton } from "../people";
import { makeAdmin } from "./actions";
import { InviteAdminDialog } from "./invite-admin";

/**
 * The Admins page's main button, built as System admins' is: pick a member,
 * or invite someone who isn't one yet.
 */
export function AddAnAdmin({ people }: { people: PickableMember[] }) {
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <AddAdmin
        variant="system"
        people={people}
        add={makeAdmin}
        button={(open) => (
          <AddPersonButton label="Add an admin" onClick={open} />
        )}
        invite={() => setInviting(true)}
      />
      <InviteAdminDialog
        open={inviting}
        onOpenChange={setInviting}
        title="Invite an admin"
        line="They get an email to join the chapter. Once they've set up their account, they're a member and an admin."
      />
    </>
  );
}
