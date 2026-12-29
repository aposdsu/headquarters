import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { NeverArrived } from "@/components/never-arrived";
import { SignedOut } from "@/components/signed-out/signed-out";
import { requestVisit } from "@/server/system-page-access";
import { loadSystemShell } from "../_shell/load";
import { AppShell } from "../_shell/shell";
import { SYSTEM_ADMIN_OWNER } from "@/lib/drafts";

// The system admin's pages, in its own shell. Only the system admin with
// two-step sign-in done gets in; until it's set up, its session goes back to
// its sign-in page, and to a member, an admin included, these pages don't
// exist. One who hasn't given their name is asked for it first, once.
export const instant = false;
export default async function SystemLayout({
  children,
}: {
  children: ReactNode;
}) {
  const visit = await requestVisit();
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
