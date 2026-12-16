import { redirect } from "next/navigation";
import { getDb } from "@/server/db";
import { hasGoogleSignIn } from "@/server/email-change";
import { getRequestActor } from "@/server/request";
import { members } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { ChangeEmailForm } from "./change-email-form";

// Settings › You › Account › Change email, a form page opened from the
// Account group. Only reachable while Google sign-in isn't connected, since a
// connected Google account must use the sign-in email.
export const instant = false;

export default async function ChangeEmailPage() {
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  const [member] = await db
    .select({ accountId: members.accountId })
    .from(members)
    .where(eq(members.id, actor.memberId));
  if (!member?.accountId || (await hasGoogleSignIn(db, member.accountId))) {
    redirect("/settings/account");
  }
  return <ChangeEmailForm />;
}
