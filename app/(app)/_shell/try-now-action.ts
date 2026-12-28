"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb } from "@/server/db";
import { tryNow } from "@/server/google/try-now";
import { systemAdminVisit } from "@/server/system-admin";

const Service = z.enum(["client", "sending", "calendar", "files", "jobs"]);

/** "Try now", on the System page: for a system admin, who isn't a member. */
export async function tryServiceNow(input: unknown) {
  const service = Service.safeParse(input);
  const db = getDb();
  const may = (await systemAdminVisit(await headers(), db)).status === "ready";
  if (!service.success || !may) return null;
  const tried = await tryNow(db, service.data);
  // Refused or not, what the page says about the account may have changed.
  refresh();
  return tried;
}
