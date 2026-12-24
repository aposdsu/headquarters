"use server";

import { headers } from "next/headers";
import { refresh } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { MAX_PASSWORD_LENGTH } from "@/lib/new-password";
import {
  cancelEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change";
import { disconnectGoogleSignIn } from "@/server/actions/google-sign-in";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { members } from "@/server/db/schema";
import { SIGN_IN_PROVIDER } from "@/server/google/sign-in";
import { tryOwnPassword } from "@/server/own-password";
import { getRequestActor } from "@/server/request";

const PAGE = "/settings/account";

/**
 * Checks the member's password, then gives the address of Google's sign-in
 * screen. Better Auth brings them back here: `?connected=1`, or `?error=` with
 * Google's or its own reason. Its hook refuses while `google-sign-in` is off
 * for them (server/auth.ts). A refusal is in the form Better Auth's take.
 */
export async function connectGoogleSignIn(
  input: unknown,
): Promise<
  { ok: true; url: string } | { ok: false; status: number; code?: string }
> {
  const password = z.string().max(MAX_PASSWORD_LENGTH).safeParse(input);
  const actor = await getRequestActor();
  const db = getDb();
  const [member] = actor
    ? await db
        .select({ accountId: members.accountId })
        .from(members)
        .where(eq(members.id, actor.memberId))
    : [];
  if (!member?.accountId) return { ok: false, status: 401 };
  const typed = await tryOwnPassword(
    db,
    member.accountId,
    password.success ? password.data : "",
  );
  if (typed === "too-many") return { ok: false, status: 429 };
  if (typed === "wrong") {
    return { ok: false, status: 400, code: "INVALID_PASSWORD" };
  }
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
