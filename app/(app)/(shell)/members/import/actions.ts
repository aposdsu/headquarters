"use server";

import { refresh } from "next/cache";
import {
  importPeople,
  previewPeopleImport,
} from "@/server/actions/import-people";
import { getDb } from "@/server/db";
import { emailNow } from "@/server/email/now";
import { getRequestActor } from "@/server/request";

// The import page's Server Actions: each calls its action for whoever is
// signed in; the actions hold every rule.

export async function preview(input: unknown) {
  return previewPeopleImport(getDb(), await getRequestActor(), input);
}

export async function runImport(input: unknown) {
  const result = await importPeople(getDb(), await getRequestActor(), input);
  if (!result.ok) return result;
  refresh();
  // Read now, and not kept with the answer: a try sent again gets the first
  // one's answer, and email can have stopped or started since.
  return { ...result, data: { ...result.data, email: await emailNow() } };
}
