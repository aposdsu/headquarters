"use server";

import { refresh } from "next/cache";
import { saveMemberFilter } from "@/server/actions/member-filters";
import {
  saveMemberRows,
  saveOfficerTableView,
} from "@/server/actions/officer-table";
import { graduateMembers } from "@/server/actions/graduation";
import { downloadMemberList } from "@/server/actions/update-members";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The officer table's Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule).

export async function saveRows(rows: unknown) {
  const result = await saveMemberRows(getDb(), await getRequestActor(), rows);
  // Even a refused row can mean the table is out of date.
  if (result) refresh();
  return result;
}

export async function saveView(input: unknown) {
  return saveOfficerTableView(getDb(), await getRequestActor(), input);
}

export async function saveFilter(input: unknown) {
  return saveMemberFilter(getDb(), await getRequestActor(), input);
}

export async function graduate(input: unknown) {
  const result = await graduateMembers(getDb(), await getRequestActor(), input);
  // Even a refusal can mean the table is out of date.
  refresh();
  return result;
}

export async function downloadMembers(input: unknown) {
  return downloadMemberList(getDb(), await getRequestActor(), input);
}
