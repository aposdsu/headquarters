"use client";

import type { PickableMember } from "@/components/member-picker";
import { AddAdmin } from "../../(shell)/permissions/admins";
import { AddPersonButton } from "../people";
import { makeAdmin } from "./actions";

/** The Admins page's main button, built as System admins' is. */
export function AddAnAdmin({ people }: { people: PickableMember[] }) {
  return (
    <AddAdmin
      variant="system"
      people={people}
      add={makeAdmin}
      button={(open) => <AddPersonButton label="Add an admin" onClick={open} />}
    />
  );
}
