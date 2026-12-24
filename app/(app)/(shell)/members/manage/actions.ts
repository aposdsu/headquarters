"use server";

import { refresh } from "next/cache";
import { saveMemberFilter } from "@/server/actions/member-filters";
import {
  saveMemberRows,
  saveOfficerTableView,
} from "@/server/actions/officer-table";
import { graduateMembers } from "@/server/actions/graduation";
import { isSignedOut } from "@/lib/signed-out";
import { getDb } from "@/server/db";
import { emailNow } from "@/server/email/now";
import { askAbout, type CheckedAddress } from "@/server/members/address-check";
import { getRequestActor } from "@/server/request";

// The officer table's Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule).

/** Rows with an address to check come back failed, to save again once it's `checked`. */
export async function saveRows(rows: unknown, checked: CheckedAddress[] = []) {
  const actor = await getRequestActor();
  if (!actor) return { ok: false, error: "not-signed-in" } as const;
  const result = await saveMemberRows(getDb(), actor, rows, askAbout(checked));
  // Even a refused row can mean the table is out of date.
  if (!result) return result;
  refresh();
  return {
    ...result,
    // Whether an invitation just queued goes now, for what the officer is told.
    email:
      "invited" in result && result.invited.length > 0
        ? await emailNow()
        : ("works" as const),
  };
}

export async function saveView(input: unknown) {
  return saveOfficerTableView(getDb(), await getRequestActor(), input);
}

export async function saveFilter(input: unknown) {
  return saveMemberFilter(getDb(), await getRequestActor(), input);
}

export async function graduate(input: unknown) {
  const result = await graduateMembers(getDb(), await getRequestActor(), input);
  // Even a refusal can mean the table is out of date. Signed out, a refresh
  // would leave the page.
  if (!isSignedOut(result)) refresh();
  return result;
}
