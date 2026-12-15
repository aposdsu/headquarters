import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/server/db";
import { invitationsOpen, loadOnboarding, stepPath } from "@/server/onboarding";
import { getRequestActor } from "@/server/request";

// Onboarding's front door: on to the step the member reached, or home once
// they've finished.
export const instant = false;
export default async function WelcomePage() {
  await connection();
  const db = getDb();
  if (!(await invitationsOpen(db))) notFound();
  const actor = await getRequestActor();
  const onboarding = actor && (await loadOnboarding(db, actor.memberId));
  redirect(onboarding ? stepPath(onboarding.reached) : "/");
}
