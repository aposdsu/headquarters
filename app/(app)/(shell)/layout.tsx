import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { NeverArrived } from "@/components/never-arrived";
import { SignedOut } from "@/components/signed-out/signed-out";
import { PATH_HEADER } from "@/server/path-header";
import { getRequestActor, leaveShell } from "@/server/request";
import { loadShell } from "../_shell/load";
import { AppShell } from "../_shell/shell";

// Every signed-in page lives in this group, home included, so moving between
// them keeps one shell. Each page renders its content in <Page>
// (../_shell/page-frame.tsx). Someone who isn't signed in never gets here: the
// proxy, getRequestActor or the check below sends them to sign in.
// It depends on who's signed in, so it renders whole on the server before it
// responds: streaming it in would leave the page empty for the first frames.
export const instant = false;
export default async function ShellLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Read before loading the shell, which leaves work to run after the page is
  // sent: once it has, leaving the page part way makes this read fail.
  const path = (await headers()).get(PATH_HEADER);
  const shell = await loadShell();
  // Reading the member already did this for the pages in the menu. This is for
  // the few addresses that aren't, such as /calendar.
  if (!shell) return leaveShell();
  // New members fill in their details before they reach the app.
  if (shell.onboarding) redirect("/welcome");
  const actor = await getRequestActor();
  return (
    <AppShell shell={shell}>
      <NeverArrived atHome={path?.split("?")[0] === "/"} />
      {children}
      {actor && <SignedOut owner={actor.memberId} />}
    </AppShell>
  );
}
