"use server";

import { refresh } from "next/cache";
import {
  cancelInvitation,
  changeInvitationEmail,
  inviteMember,
  resendInvitation,
  sendAllHeldInvitations,
} from "@/server/actions/invitations";
import type { Action, ActionResult } from "@/server/actions/define";
import { getDb } from "@/server/db";
import { emailNow } from "@/server/email/now";
import { emailOwner } from "@/server/invitations";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";

// The Invitations page's Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the list. An
// address that another member has comes back with who has it, so the form can
// link to them.

async function run<T>(action: Action<T>, input: unknown) {
  const db = getDb();
  const result: ActionResult<T> = await action(
    db,
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  // Only someone who may invite learns who has an address.
  const address = (input as { email?: unknown } | null)?.email;
  const access = await getRequestAccess();
  const refusedEmail =
    !result.ok &&
    result.error === "invalid-input" &&
    !!result.fieldErrors.email &&
    typeof address === "string" &&
    !!access &&
    can(access, "invite-and-import-members");
  return {
    ...result,
    owner: refusedEmail ? await emailOwner(db, address.trim()) : null,
    // Whether one just queued goes now, for what the officer is told.
    email: result.ok ? await emailNow() : ("works" as const),
  };
}

export async function invite(input: unknown) {
  return run(inviteMember, input);
}

export async function resend(input: unknown) {
  return run(resendInvitation, input);
}

export async function cancel(input: unknown) {
  return run(cancelInvitation, input);
}

export async function changeEmail(input: unknown) {
  return run(changeInvitationEmail, input);
}

export async function sendAll() {
  return run(sendAllHeldInvitations, {});
}
