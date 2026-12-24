"use server";

import { refresh } from "next/cache";
import { requestUpload } from "@/server/actions/files";
import {
  cancelEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change";
import {
  addMember,
  changeMemberEmail,
  deleteAccount,
  describeRemoval,
  forcePasswordReset,
  markEmailWorking,
  removeMember,
  removeMemberPhoto,
  restoreMember,
  saveProfileAnswers,
  setMemberPhoto,
} from "@/server/actions/members";
import type { ActionResult } from "@/server/actions/define";
import { correctPnmClass } from "@/server/actions/pnm-class";
import { resetTwoStep } from "@/server/actions/two-step";
import { getDb } from "@/server/db";
import { emailNow } from "@/server/email/now";
import {
  askAboutStatus,
  type CheckedAddress,
} from "@/server/members/address-check";
import { transactionThenDeliver } from "@/server/jobs/outbox";
import { lostStatuses } from "@/server/members/removal";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";

// The Members pages' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes, so the shell's
// name and the roster change at once.

export async function add(input: unknown) {
  const result = await addMember(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** A step's refusal, thrown to undo the whole save and then returned. */
class Refused extends Error {
  readonly result: ActionResult<never> & { ok: false };
  constructor(result: Refused["result"]) {
    super("Refused.");
    this.result = result;
  }
}

/** Saves a profile, with an officer's correction of the PNM class when `pnmClass` has one. */
export async function saveProfile(input: unknown) {
  const { pnmClass, ...answers } = (input ?? {}) as Record<string, unknown>;
  const actor = await getRequestActor();
  try {
    const result = await transactionThenDeliver(getDb(), async (tx) => {
      const saved = await saveProfileAnswers(tx, actor, answers);
      if (!saved.ok) throw new Refused(saved);
      if (pnmClass === undefined) return saved;
      const corrected = await correctPnmClass(tx, actor, {
        memberId: answers.memberId,
        correction: pnmClass,
      });
      if (!corrected.ok) throw new Refused(corrected);
      return saved;
    });
    refresh();
    return result;
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
}

export async function startPhotoUpload(input: unknown) {
  return requestUpload(getDb(), await getRequestActor(), input);
}

export async function savePhoto(input: unknown) {
  const result = await setMemberPhoto(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function removePhoto(input: unknown) {
  const result = await removeMemberPhoto(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function forceReset(input: unknown) {
  const result = await forcePasswordReset(
    getDb(),
    await getRequestActor(),
    input,
  );
  return {
    ...result,
    email: result.ok ? await emailNow() : ("works" as const),
  };
}

export async function markWorking(input: unknown) {
  const result = await markEmailWorking(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function changeSignInEmail(input: unknown) {
  const result = await changeMemberEmail(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function resendSignInEmail(input: unknown) {
  const result = await resendEmailChange(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function cancelSignInEmail(input: unknown) {
  const result = await cancelEmailChange(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

/** What removing the member would change, read each time a confirmation opens. */
export async function whatRemovingChanges(input: unknown) {
  return describeRemoval(getDb(), await getRequestActor(), input);
}

// These answer before the page re-renders, so the toast doesn't wait for
// it; the dialog refreshes the page itself once the toast is up.
export async function resetTwoStepSignIn(input: unknown) {
  return resetTwoStep(getDb(), await getRequestActor(), input);
}

export async function removeFromChapter(input: unknown) {
  return removeMember(getDb(), await getRequestActor(), input);
}

/** Comes back with the addresses to check, if any, until they're `checked`. */
export async function restore(
  input: { memberId: string; accountTypeId?: string },
  checked: CheckedAddress[] = [],
) {
  const db = getDb();
  const result = await restoreMember(
    db,
    await getRequestActor(),
    input,
    await askAboutStatus(db, input.accountTypeId, checked),
  );
  if (result.ok || result.error !== "invalid-input") return result;
  const access = await getRequestAccess();
  if (!access || !can(access, "remove-members")) return result;
  // Their status was deleted while the dialog was open: it asks for another.
  const lost = (await lostStatuses(db, access)).get(input.memberId);
  return lost ? { ...result, lost } : result;
}

export async function deleteMemberAccount(input: unknown) {
  return deleteAccount(getDb(), await getRequestActor(), input);
}
