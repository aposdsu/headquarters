import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { maskEmail } from "@/lib/sign-in";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { mustSetUpTwoStep, twoStepRule } from "@/server/two-step";
import { RequiredSetup } from "./required-setup";

// Setting up two-step sign-in straight after signing in, when the system
// admin's rules require it: until it's done the session opens nothing else,
// and every other page sends it here.

export const metadata: Metadata = { title: "Set up two-step sign-in" };
export const instant = false;

export default async function SetupPage() {
  const db = getDb();
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session || !(await mustSetUpTwoStep(db, session.user))) redirect("/");
  const rule = await twoStepRule(db, session.user.id);
  if (!rule) redirect("/");
  return <RequiredSetup app={rule.app} to={maskEmail(rule.address)} />;
}
