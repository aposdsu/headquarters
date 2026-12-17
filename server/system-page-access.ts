import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth.ts";
import { getDb, type Database } from "./db/index.ts";
import { getRequestActor } from "./request.ts";
import { systemAdminVisit } from "./system-admin.ts";
import {
  isSwitchesPath,
  memberChangesSwitches,
  memberSeesSystemPage,
} from "./system-access.ts";

// Who may open each system page. The system layout checks this, and every
// page checks it again itself before it reads anything: a layout's check
// doesn't run again when a page is fetched on its own, as a client-side
// navigation does, so a page can't count on it.

/** What the visit is, as systemAdminVisit tells it, with the member's id. */
export type SystemVisit = {
  status: "ready" | "setup" | "member" | "signed-out";
  /** The system admin login's email, once it's signed in. */
  email?: string;
  memberId?: string | null;
};

/**
 * Whether this visit may open the system page at `path` (a route pattern,
 * such as "/system/feature-switches/[name]"): the system admin with two-step
 * sign-in done may open every one; an admin the system admin gave "see the
 * System page" may open the System page, and one given "change feature
 * switches" the Feature switches pages; nobody else any.
 */
export async function systemPageAccess(
  db: Database,
  path: string,
  visit: SystemVisit,
): Promise<"system-admin" | "member" | "not-found"> {
  if (visit.status === "ready") return "system-admin";
  if (visit.status !== "member" || !visit.memberId) return "not-found";
  const allowed =
    path === "/system"
      ? memberSeesSystemPage
      : isSwitchesPath(path)
        ? memberChangesSwitches
        : null;
  return allowed && (await allowed(db, visit.memberId))
    ? "member"
    : "not-found";
}

/**
 * The request's visit, with the signed-in member's id when it's a member's.
 * Read once per page render (React's per-request cache), however many of the
 * layouts and the page ask.
 */
export const requestVisit = cache(async (): Promise<SystemVisit> => {
  const visit = await systemAdminVisit(await headers(), getDb(), getAuth());
  if (visit.status !== "member") return visit;
  return { ...visit, memberId: (await getRequestActor())?.memberId ?? null };
});

/**
 * A system page's first call: who is looking, or not found for anyone who
 * may not open it. `path` is the page's own route pattern.
 */
export async function requireSystemPage(
  path: string,
): Promise<"system-admin" | "member"> {
  const access = await systemPageAccess(getDb(), path, await requestVisit());
  if (access === "not-found") notFound();
  return access;
}
