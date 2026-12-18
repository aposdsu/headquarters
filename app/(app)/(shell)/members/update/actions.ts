"use server";

import { refresh } from "next/cache";
import {
  downloadMemberList,
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/update-members";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The update page's Server Actions: each calls its action for whoever is
// signed in; the actions hold every rule.

export async function download() {
  return downloadMemberList(getDb(), await getRequestActor(), {});
}

export async function preview(input: unknown) {
  return previewMemberUpdate(getDb(), await getRequestActor(), input);
}

export async function runUpdate(input: unknown) {
  const result = await updateMembers(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
