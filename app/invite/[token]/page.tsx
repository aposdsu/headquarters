import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { authLinkClass, AuthScreen } from "@/components/auth-screen";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { staticAppName } from "@/lib/reading-page";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { readInvitationLink } from "@/server/invitations";
import { invitationsOpen } from "@/server/onboarding";
import { AcceptForm } from "./accept-form";

// The page an invitation's link opens: set a password to make the account, or
// hear why the link can't be used.

const heading = `Join ${staticAppName()}`;

export const metadata: Metadata = {
  // The address holds the link's token, so no page it links to sees it.
  referrer: "no-referrer",
  robots: { index: false },
};

export const instant = false;
// The title is on the page, not in its metadata: Next.js keeps a page's metadata
// when it turns out not to exist, next to the not-found page's own title.
export default async function InvitePage(props: PageProps<"/invite/[token]">) {
  const content = await inviteContent(props);
  return (
    <>
      <title>{heading}</title>
      {content}
    </>
  );
}

async function inviteContent({ params }: PageProps<"/invite/[token]">) {
  await connection();
  const db = getDb();
  if (!(await invitationsOpen(db))) notFound();
  const { token } = await params;
  const link = await readInvitationLink(db, token);
  // Anyone who has an account can't be invited again, so no officer can help.
  if (link.state === "used") {
    return (
      <AuthScreen
        heading="You already have an account"
        line="Sign in with your email. It's the one your invitation went to, unless you've changed it since."
      >
        <Link
          href="/"
          className={buttonClass(
            "default",
            "control",
            "mt-4 h-10 w-full lg:h-10",
          )}
        >
          Sign in
        </Link>
        <p className={cn("mt-4 text-center", TYPE.small)}>
          <Link href="/forgot-password" className={authLinkClass}>
            Forgot password?
          </Link>
        </p>
      </AuthScreen>
    );
  }
  if (link.state === "expired") {
    return (
      <AuthScreen
        heading="This invitation has expired"
        line="Open the newest invitation in your email. If that one doesn't work either, ask an officer to send another."
      />
    );
  }
  return (
    <AuthScreen heading={heading} line={link.email}>
      <AcceptForm token={token} email={link.email} />
    </AuthScreen>
  );
}
