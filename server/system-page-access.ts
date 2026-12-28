import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getDb } from "./db/index.ts";
import { systemAdminVisit, type SystemAdminVisit } from "./system-admin.ts";

// Who may open the system pages: only a system admin with two-step sign-in
// done. The system layout checks this, and every page checks it again itself
// before it reads anything: a layout's check doesn't run again when a page is
// fetched on its own, as a client-side navigation does, so a page can't count
// on it.

/**
 * The request's system admin visit. Read once per page render (React's
 * per-request cache), however many of the layouts and the page ask.
 */
export const requestVisit = cache(
  async (): Promise<SystemAdminVisit> =>
    systemAdminVisit(await headers(), getDb()),
);

/**
 * A system page's first call: not found for anyone but a system admin with
 * two-step sign-in done. Members, admins included, never see these pages.
 */
export async function requireSystemPage(): Promise<void> {
  if ((await requestVisit()).status !== "ready") notFound();
}
