import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { NeverArrived } from "@/components/never-arrived";
import { SignedOut } from "@/components/signed-out/signed-out";
import { getDb } from "@/server/db";
import {
  requestVisit,
  systemPageAccess,
  type SystemVisit,
} from "@/server/system-page-access";
import { loadShell, loadSystemShell } from "../_shell/load";
import { PATH_HEADER } from "@/server/path-header";
import { AppShell } from "../_shell/shell";
import { SYSTEM_ADMIN_OWNER } from "@/lib/drafts";

// The system admin's pages, in its own shell. Only the system admin with
// two-step sign-in done gets in; until it's set up, its session goes back to
// its sign-in page, and to a chapter account these pages don't exist. One who
// hasn't given their name is asked for it first, once.
export const instant = false;
export default async function SystemLayout({
  children,
}: {
  children: ReactNode;
}) {
  const visit = await requestVisit();
  if (visit.status === "member")
    return <ChapterAdminVisit visit={visit}>{children}</ChapterAdminVisit>;
  const { status, email, name, initials } = visit;
  if (status !== "ready" || !email || !name || !initials) {
    redirect("/system/sign-in");
  }
  if (!visit.named) redirect("/system/your-name");
  return (
    <AppShell shell={await loadSystemShell({ name, initials, email })}>
      <NeverArrived />
      {children}
      <SignedOut owner={SYSTEM_ADMIN_OWNER} signIn="/system/sign-in" />
    </AppShell>
  );
}

/**
 * An admin the system admin gave "see the System page" or "Change feature
 * switches" sees those pages, in the chapter's shell. Every other system page,
 * and anyone else, is not found.
 */
async function ChapterAdminVisit({
  visit,
  children,
}: {
  visit: SystemVisit;
  children: ReactNode;
}) {
  const path = ((await headers()).get(PATH_HEADER) ?? "").split("?")[0];
  const access = await systemPageAccess(getDb(), path, visit);
  if (access === "not-found") notFound();
  const shell = await loadShell();
  if (!shell) notFound();
  return (
    <AppShell shell={shell}>
      <NeverArrived />
      {children}
      {visit.memberId && <SignedOut owner={visit.memberId} />}
    </AppShell>
  );
}
