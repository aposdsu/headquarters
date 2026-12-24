"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

/** Fails on purpose for the system admin, and does nothing for anyone else. */
export async function throwInAction(): Promise<void> {
  const visit = await systemAdminVisit(await headers(), getDb());
  if (visit.status !== "ready") {
    // Draws the page again, whose layout sends a system admin back in setup,
    // or a session that ended, to sign in.
    refresh();
    return;
  }
  throw new Error("Error check: form action");
}
