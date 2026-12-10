import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { loadShell } from "../_shell/load";
import { AppShell } from "../_shell/shell";
import { SignInPlaceholder } from "../_shell/sign-in-placeholder";
import { PATH_HEADER } from "../_shell/path-header";

// Every signed-in page lives in this group, home included, so moving between
// them keeps one shell. Each page renders its content in <Page>
// (../_shell/page-frame.tsx). The proxy already sends visitors with no session
// cookie to sign in; this catches a cookie whose session has ended.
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
    const path = (await headers()).get(PATH_HEADER) ?? "/";
    // Home, with or without a query (sign-in's own `?next=`).
    if (path === "/" || path.startsWith("/?")) return <SignInPlaceholder />;
    redirect(`/?next=${encodeURIComponent(path)}`);
  }
  return <AppShell shell={shell}>{children}</AppShell>;
}
