"use server";

import { headers } from "next/headers";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

/** Fails on purpose for the system admin, and does nothing for anyone else. */
export async function throwInAction(): Promise<void> {
  const visit = await systemAdminVisit(await headers(), getDb(), getAuth());
  if (visit.status !== "ready") return;
  throw new Error("Error check: form action");
}
