"use server";

import { refresh } from "next/cache";
import { requestUpload } from "@/server/actions/files";
import {
  addMember,
  forcePasswordReset,
  removeMemberPhoto,
  saveProfileAnswers,
  setMemberPhoto,
} from "@/server/actions/members";
import { getDb } from "@/server/db";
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
