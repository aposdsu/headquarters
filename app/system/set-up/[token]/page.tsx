import type { Metadata } from "next";
import { connection } from "next/server";
import { AuthScreen } from "@/components/auth-screen";
import { staticAppName } from "@/lib/reading-page";
import { getDb } from "@/server/db";
import { setupLinkFor } from "@/server/system-admins";
import { EXPIRED, SetUpForm } from "./set-up-form";

// Where a new or reset system admin gives their name and sets their
// password, from the link another system admin passed on. Two-step sign-in is
// set up at the sign-in that follows.

export const metadata: Metadata = {
  title: "Set up your account",
  // The link's token is in the address: no other site is told it.
  referrer: "no-referrer",
  robots: { index: false },
};

// The link is looked up as the page is asked for, and the page waits for it,
// so it's whole without JavaScript too.
export const instant = false;

export default async function SetUpPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  const admin = await setupLinkFor(getDb(), token);
  if (!admin) return <LinkGone />;
  return (
    <SetUpForm
      token={token}
      email={admin.email}
      appName={staticAppName()}
      // One who was reset already has a name: it's kept unless they change it.
      name={{
        firstName: admin.firstName ?? "",
        lastName: admin.lastName ?? "",
      }}
    />
  );
}

function LinkGone() {
  return <AuthScreen heading="Set up your account" line={EXPIRED} />;
}
