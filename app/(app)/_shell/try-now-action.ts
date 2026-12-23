"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { mayManageGoogle } from "@/server/google/guard";
import { tryNow } from "@/server/google/try-now";
import { getRequestAccess } from "@/server/request";
import { systemAdminVisit } from "@/server/system-admin";

const Service = z.enum(["client", "sending", "calendar", "files", "jobs"]);

/**
 * "Try now", on the Google connection and System pages: for whoever manages
 * the Google connection, and the system admin, who isn't a member.
 */
export async function tryServiceNow(input: unknown) {
  const service = Service.safeParse(input);
  const db = getDb();
  const access = await getRequestAccess();
  const may = access
    ? await mayManageGoogle(db, access)
    : (await systemAdminVisit(await headers(), db, getAuth())).status ===
      "ready";
  if (!service.success || !may) return null;
  const tried = await tryNow(db, service.data);
  // Refused or not, what the page says about the account may have changed.
  refresh();
  return tried;
}
