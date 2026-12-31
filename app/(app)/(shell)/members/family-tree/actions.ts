"use server";

import { refresh } from "next/cache";
import {
  createFamily,
  deleteFamily,
  setBigs,
  setLittles,
  setWhatPnmsSee,
  updateFamily,
} from "@/server/actions/family-tree";
import type { Action } from "@/server/actions/define";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The family tree pages' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes.

async function call<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (!result.ok) return result;
  refresh();
  // Only that it worked, and whether an earlier try is what's kept: the
  // action's own answer names the member for the record of changes, and the
  // tree doesn't name a deleted account.
  return { ok: true as const, keptFirst: result.keptFirst };
}

export async function saveBigs(input: unknown) {
  return call(setBigs, input);
}

export async function saveLittles(input: unknown) {
  return call(setLittles, input);
}

export async function addFamily(input: unknown) {
  return call(createFamily, input);
}

export async function saveFamily(input: unknown) {
  return call(updateFamily, input);
}

/** From Membership's PNM visibility. */
export async function saveWhatPnmsSee(input: unknown) {
  return call(setWhatPnmsSee, input);
}

// No refresh: the page this is called from is the deleted family's.
export async function removeFamily(input: unknown) {
  return deleteFamily(getDb(), await getRequestActor(), input);
}
