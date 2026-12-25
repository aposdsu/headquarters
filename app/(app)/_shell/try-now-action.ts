"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { tryNow } from "@/server/google/try-now";
import { getRequestAccess } from "@/server/request";
import { memberSeesSystemPage } from "@/server/system-access";
import { systemAdminVisit } from "@/server/system-admin";

const Service = z.enum(["client", "sending", "calendar", "files", "jobs"]);

/**
 * "Try now", on the System page: for the system admin, who isn't a member, and
 * a member who may see that page.
 */
export async function tryServiceNow(input: unknown) {
  const service = Service.safeParse(input);
  const db = getDb();
  const access = await getRequestAccess();
  const may = access
    ? await memberSeesSystemPage(db, access.memberId)
    : (await systemAdminVisit(await headers(), db, getAuth())).status ===
      "ready";
  if (!service.success || !may) return null;
  const tried = await tryNow(db, service.data);
  // Refused or not, what the page says about the account may have changed.
  refresh();
  return tried;
}
