"use server";

import { refresh } from "next/cache";
import {
  addSharedFile,
  removeSharedFile,
  renameSharedFile,
  turnOnLinkSharing,
} from "@/server/actions/shared-files";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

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
