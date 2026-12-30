"use server";

import { headers } from "next/headers";
import { refresh } from "next/cache";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  cancelEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change";
import { disconnectGoogleSignIn } from "@/server/actions/google-sign-in";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { members, signInMethods } from "@/server/db/schema";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in";
import { getRequestActor } from "@/server/request";

const PAGE = "/settings/account";

/**
 * The address of Google's sign-in screen. Better Auth brings the member back
 * here: `?connected=1`, or `?error=` with Google's or its own reason. Its hook
 * refuses while `google-sign-in` is off for them (server/auth.ts). No password
 * is asked for: only the Google account with their own sign-in email can be
 * connected (server/google/sign-in.ts).
 */
export async function connectGoogleSignIn(): Promise<
  { ok: true; url: string } | { ok: false }
> {
  const actor = await getRequestActor();
  if (!actor) return { ok: false };
  // Without a password, Google would be their only way in.
  const [password] = await getDb()
    .select({ id: signInMethods.id })
    .from(members)
    .innerJoin(signInMethods, eq(signInMethods.userId, members.accountId))
    .where(
      and(
        eq(members.id, actor.memberId),
        eq(signInMethods.providerId, "credential"),
        isNotNull(signInMethods.password),
      ),
    );
  if (!password) return { ok: false };
  let url: string | undefined;
  // Without the members project's client (a preview, say), Google would only
  // show its own error page.
  if (process.env.GOOGLE_MEMBERS_CLIENT_ID)
    try {
      const answer = await getAuth().api.linkSocialAccount({
        headers: await headers(),
        body: {
          provider: SIGN_IN_PROVIDER,
          callbackURL: `${PAGE}?connected=1`,
          errorCallbackURL: PAGE,
        },
      });
      url = answer.url;
    } catch {
      // Not set up (no client id in this environment) or refused.
    }
  return { ok: true, url: url ?? `${PAGE}?error=unable_to_link_account` };
}

export async function disconnectGoogle() {
  return disconnectGoogleSignIn(getDb(), await getRequestActor(), {});
}

/** The form goes back to Account itself, which then shows the waiting change. */
export async function requestNewEmail(input: unknown) {
  return requestEmailChange(getDb(), await getRequestActor(), input);
}

export async function resendNewEmail(input: unknown) {
  const result = await resendEmailChange(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function cancelNewEmail(input: unknown) {
  const result = await cancelEmailChange(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}
