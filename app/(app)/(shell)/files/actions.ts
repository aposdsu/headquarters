"use server";

import { refresh } from "next/cache";
import {
  addSharedFile,
  cancelSharedFileUpload,
  createSharedFolder,
  finishSharedFileUpload,
  finishSharedFileVersion,
  moveSharedItem,
  newSharedFileVersion,
  removeSharedFile,
  removeSharedFolder,
  renameSharedFile,
  renameSharedFolder,
  starSharedItem,
  starSharedItemForEveryone,
  startSharedFileUpload,
  turnOnLinkSharing,
} from "@/server/actions/shared-files";
import { savePreference } from "@/server/actions/preferences";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import type { View } from "@/server/shared-files/address";

// Shared files' Server Actions: each calls its action for whoever is signed
// in (the actions hold every rule), and a change refreshes the list. The
// check of a link is a route (app/api/shared-files/check).

export async function turnOnSharing(input: unknown) {
  return turnOnLinkSharing(getDb(), await getRequestActor(), input);
}

export async function addFile(input: unknown) {
  const result = await addSharedFile(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function star(input: unknown) {
  const result = await starSharedItem(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function starForEveryone(input: unknown) {
  const result = await starSharedItemForEveryone(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function startUpload(input: unknown) {
  return startSharedFileUpload(getDb(), await getRequestActor(), input);
}

export async function finishUpload(input: unknown) {
  const result = await finishSharedFileUpload(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok && result.data.status === "added") refresh();
  return result;
}

export async function cancelUpload(input: unknown) {
  const result = await cancelSharedFileUpload(
    getDb(),
    await getRequestActor(),
    input,
  );
  // It was too late to cancel a new version, so the list has its new date.
  if (result.ok && result.data.status === "updated") refresh();
  return result;
}

export async function startVersion(input: unknown) {
  return newSharedFileVersion(getDb(), await getRequestActor(), input);
}

export async function finishVersion(input: unknown) {
  const result = await finishSharedFileVersion(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok && result.data.status === "updated") refresh();
  return result;
}

/** Keeps the member's choice of List or Large icons for their next visit. */
export async function saveView(view: View) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "shared-files-view",
    value: view,
  });
}

export async function renameFile(input: unknown) {
  const result = await renameSharedFile(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function removeFile(input: unknown) {
  const result = await removeSharedFile(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function createFolder(input: unknown) {
  const result = await createSharedFolder(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function renameFolder(input: unknown) {
  const result = await renameSharedFolder(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function removeFolder(input: unknown) {
  const result = await removeSharedFolder(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function moveItem(input: unknown) {
  const result = await moveSharedItem(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
