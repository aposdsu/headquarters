import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { LogoMark } from "@/components/logo-mark";
import { SignedOut } from "@/components/signed-out/signed-out";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { signOutAction } from "../_shell/sign-out-action";

// Onboarding, without the app shell: the logo and name, and Sign out as the
// way out.
export const instant = false;
export default async function WelcomeLayout({
  children,
}: {
  children: ReactNode;
}) {
  await connection();
  // Home sorts out anyone who isn't a signed-in member.
  const actor = await getRequestActor();
  if (!actor) redirect("/");
  const name = appName(await getChapterSettings(getDb()));
  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border-default px-4 md:px-6 lg:px-8">
        <span className="flex items-center gap-2 text-base font-semibold">
          <LogoMark className="size-7" />
          {name}
        </span>
        <form action={signOutAction}>
          <button
            type="submit"
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 font-medium hover:bg-control-hover"
          >
            Sign out
          </button>
        </form>
      </header>
      {/* Room below for the action bar on phones and tablets. */}
      <main className="mx-auto w-full max-w-[688px] px-4 pt-4 pb-[calc(5.3125rem+env(safe-area-inset-bottom))] md:px-6 md:pt-6 lg:max-w-[704px] lg:px-8 lg:pt-8 lg:pb-8">
        {children}
      </main>
      <SignedOut owner={actor.memberId} />
    </>
  );
}
