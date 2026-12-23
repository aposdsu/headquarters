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
  removeMember,
  removeMemberPhoto,
  restoreMember,
  saveProfileAnswers,
  setMemberPhoto,
} from "@/server/actions/members";
import { resetTwoStep } from "@/server/actions/two-step";
import { getDb } from "@/server/db";
import { loadStatuses } from "@/server/members/roster";
import { getRequestActor } from "@/server/request";

// The Members pages' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes, so the shell's
// name and the roster change at once.

export async function add(input: unknown) {
  const result = await addMember(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function saveProfile(input: unknown) {
  const result = await saveProfileAnswers(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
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
  return forcePasswordReset(getDb(), await getRequestActor(), input);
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

export async function restore(input: unknown) {
  const db = getDb();
  const result = await restoreMember(db, await getRequestActor(), input);
  // Their status was deleted: the dialog asks for one of the chapter's.
  return !result.ok &&
    result.error === "invalid-input" &&
    result.fieldErrors.accountTypeId
    ? { ...result, statuses: await loadStatuses(db) }
    : result;
}

export async function deleteMemberAccount(input: unknown) {
  return deleteAccount(getDb(), await getRequestActor(), input);
}
