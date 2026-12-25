import type { Metadata } from "next";
import { connection } from "next/server";
import { AuthScreen } from "@/components/auth-screen";
import { getDb } from "@/server/db";
import { setupLinkFor } from "@/server/system-admins";
import { SetUpForm } from "./set-up-form";

// Where a new or reset system admin sets their password, from the link
// another system admin passed on. Two-step sign-in is set up at the sign-in
// that follows.

export const metadata: Metadata = {
  // Placeholder copy, like the rest of the page.
  title: "Set your password",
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
  return <SetUpForm token={token} email={admin.email} />;
}

function LinkGone() {
  return (
    <AuthScreen
      heading="This link doesn't work"
      line="This link has expired or was already used. Ask another system admin for a new one."
    />
  );
}
