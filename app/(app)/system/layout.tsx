import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import {
  isSwitchesPath,
  memberChangesSwitches,
  memberSeesSystemPage,
} from "@/server/system-access";
import { getRequestActor } from "@/server/request";
import { loadShell, loadSystemShell } from "../_shell/load";
import { PATH_HEADER } from "../_shell/path-header";
import { AppShell } from "../_shell/shell";

// The system admin's pages, in its own shell. Only the system admin with
// two-step sign-in done gets in; until it's set up, its session goes back to
// its sign-in page, and to a chapter account these pages don't exist.
export const instant = false;
export default async function SystemLayout({
  children,
}: {
  children: ReactNode;
}) {
  const visit = await systemAdminVisit(await headers(), getDb(), getAuth());
  if (visit.status === "member")
    return <ChapterAdminVisit>{children}</ChapterAdminVisit>;
  if (visit.status !== "ready" || !visit.email) redirect("/system/sign-in");
  return (
    <AppShell shell={await loadSystemShell(visit.email)}>{children}</AppShell>
  );
}

/**
 * An admin the system admin gave "see the System page" or "Change feature
 * switches" sees those pages, in the chapter's shell. Every other system page,
 * and anyone else, is not found.
 */
async function ChapterAdminVisit({ children }: { children: ReactNode }) {
  const path = ((await headers()).get(PATH_HEADER) ?? "").split("?")[0];
  const actor = await getRequestActor();
  if (!actor) notFound();
  const allowed =
    path === "/system"
      ? memberSeesSystemPage
      : isSwitchesPath(path)
        ? memberChangesSwitches
        : null;
  if (!allowed || !(await allowed(getDb(), actor.memberId))) notFound();
  const shell = await loadShell();
  if (!shell) notFound();
  return <AppShell shell={shell}>{children}</AppShell>;
}
