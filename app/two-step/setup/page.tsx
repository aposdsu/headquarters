import { APIError } from "better-auth/api";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { maskEmail } from "@/lib/sign-in";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { mustSetUpTwoStep, twoStepRule } from "@/server/two-step";
import { RequiredSetup } from "./required-setup";

// Setting up two-step sign-in straight after signing in, when the system
// admin's rules require it: until it's done the session opens nothing else.
// Setup starts here, so the page opens with its key; opening it again within
// a few minutes keeps the same key.

export const metadata: Metadata = { title: "Set up two-step sign-in" };
export const instant = false;

export default async function SetupPage() {
  const requestHeaders = await headers();
  const db = getDb();
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session || !(await mustSetUpTwoStep(db, session.user))) redirect("/");
  const rule = await twoStepRule(db, session.user.id);
  if (!rule) redirect("/");
  const { totpURI, backupCodes } = await auth.api
    .twoStepSetup({ headers: requestHeaders, body: {} })
    .catch((error: unknown) => {
      // The session can have been ended, or setup finished on another device,
      // since the cookie was last checked.
      if (!(error instanceof APIError)) throw error;
      redirect(error.status === "UNAUTHORIZED" ? "/session-ended" : "/");
    });
  return (
    <RequiredSetup
      app={rule.app}
      to={maskEmail(rule.address)}
      uri={totpURI}
      codes={backupCodes}
    />
  );
}
