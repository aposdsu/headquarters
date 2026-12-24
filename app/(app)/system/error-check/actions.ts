"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

/** Fails on purpose for the system admin, and does nothing for anyone else. */
export async function throwInAction(): Promise<void> {
  const visit = await systemAdminVisit(await headers(), getDb());
  if (visit.status !== "ready") {
    // A system admin back in setup has the page drawn again, and its layout
    // sends them to finish it. A session that ended stays on the page, which
    // says the error couldn't be caused.
    if (visit.status === "setup") refresh();
    return;
  }
  throw new Error("Error check: form action");
}
