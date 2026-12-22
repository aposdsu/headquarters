import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { NeverArrived } from "@/components/never-arrived";
import { SignedOut } from "@/components/signed-out/signed-out";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { systemAdminVisit } from "@/server/system-admin";
import { loadShell } from "../_shell/load";
import { AppShell } from "../_shell/shell";
import { PATH_HEADER } from "../_shell/path-header";

// Every signed-in page lives in this group, home included, so moving between
// them keeps one shell. Each page renders its content in <Page>
// (../_shell/page-frame.tsx). The proxy already sends visitors with no session
// cookie to sign in; this catches a cookie whose session has ended, which
// /session-ended clears before sign-in opens (no loop between the two).
// It depends on who's signed in, so it renders whole on the server before it
// responds: streaming it in would leave the page empty for the first frames.
export const instant = false;
export default async function ShellLayout({
  children,
}: {
  children: ReactNode;
}) {
  const shell = await loadShell();
  if (!shell) {
    // The system admin has no member pages: home for it is its own.
    const { status } = await systemAdminVisit(
      await headers(),
      getDb(),
      getAuth(),
    );
    if (status === "ready" || status === "setup") redirect("/system");
    const path = (await headers()).get(PATH_HEADER) ?? "/";
    redirect(`/session-ended?next=${encodeURIComponent(path)}`);
  }
  // New members fill in their details before they reach the app.
  if (shell.onboarding) redirect("/welcome");
  const actor = await getRequestActor();
  const path = (await headers()).get(PATH_HEADER);
  return (
    <AppShell shell={shell}>
      <NeverArrived atHome={path?.split("?")[0] === "/"} />
      {children}
      {actor && <SignedOut owner={actor.memberId} />}
    </AppShell>
  );
}
