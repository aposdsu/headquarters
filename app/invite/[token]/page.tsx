import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { authLinkClass, AuthScreen } from "@/components/auth-screen";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { appLook } from "@/server/app-icons";
import { getDb } from "@/server/db";
import { readInvitationLink } from "@/server/invitations";
import { invitationsOpen } from "@/server/onboarding";
import { AcceptForm } from "./accept-form";
import { HeldScreen } from "./held-screen";

// The page an invitation's link opens: set a password to make the account, or
// hear why the link can't be used.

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
  const heading = `Join ${(await appLook()).name}`;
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
  // Accepting the invitation makes this page render again, as "used".
  if (link.state === "used") {
    return (
      <HeldScreen>
        <UsedLink />
      </HeldScreen>
    );
  }
  if (link.state !== "open") {
    return (
      <AuthScreen
        heading="This invitation has expired"
        line="Open the newest invitation in your email. If that one doesn't work either, ask an officer to send another."
      />
    );
  }
  return (
    <HeldScreen
      form={
        <AuthScreen
          heading={`Join ${(await appLook()).name}`}
          line={link.email}
        >
          <AcceptForm token={token} email={link.email} />
        </AuthScreen>
      }
    />
  );
}

// Anyone who has an account can't be invited again, so no officer can help.
function UsedLink() {
  return (
    <AuthScreen
      heading="You already have an account"
      line="Sign in with your email. It's the one your invitation went to, unless you've changed it since."
    >
      <Link href="/" className={buttonClass("default", "page", "mt-4")}>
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
