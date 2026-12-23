"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import {
  saveSwitch,
  saveSwitchAsSystemAdmin,
} from "@/server/actions/feature-switches";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { systemAdminVisit } from "@/server/system-admin";
import { termsAtSwitchOn } from "@/server/term-start";

// Who is saving: the system admin, or a chapter account, whose grant the
// action checks.
export async function save(input: unknown) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db, getAuth());
  const result =
    visit.status === "ready"
      ? await saveSwitchAsSystemAdmin(db, input)
      : await saveSwitch(db, await getRequestActor(), input);
  if (result.ok) refresh();
  // The terms it asks about have changed since, so it asks again with these.
  return !result.ok &&
    result.error === "invalid-input" &&
    result.fieldErrors.terms
    ? { ...result, terms: await termsAtSwitchOn(db) }
    : result;
}
