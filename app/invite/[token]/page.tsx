import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AuthScreen } from "@/components/auth-screen";
import { buttonClass } from "@/components/ui/button";
import { staticAppName } from "@/lib/reading-page";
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
  if (link.state !== "open") {
    const used = link.state === "used";
    return (
      <AuthScreen
        heading={
          used
            ? "This invitation was already used"
            : "This invitation has expired"
        }
        line="Ask an officer to send you a new one."
      >
        {used && (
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
        )}
      </AuthScreen>
    );
  }
  return (
    <AuthScreen heading={heading} line={link.email}>
      <AcceptForm token={token} email={link.email} />
    </AuthScreen>
  );
}
