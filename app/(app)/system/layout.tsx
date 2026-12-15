import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { getSignedInAccount } from "@/server/session";
import { systemAdminVisit } from "@/server/system-admin";
import { loadSystemShell } from "../_shell/load";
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
  const requestHeaders = await headers();
  const visit = await systemAdminVisit(requestHeaders, getDb(), getAuth());
  if (visit === "member") notFound();
  const account = await getSignedInAccount(requestHeaders);
  if (visit !== "ready" || !account) redirect("/system/sign-in");
  return (
    <AppShell shell={await loadSystemShell(account.email)}>{children}</AppShell>
  );
}
