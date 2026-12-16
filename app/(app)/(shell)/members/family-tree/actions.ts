"use server";

import { refresh } from "next/cache";
import {
  createFamily,
  deleteFamily,
  setBigs,
  setLittles,
  updateFamily,
} from "@/server/actions/family-tree";
import type { Action } from "@/server/actions/define";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The family tree pages' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes.

async function call<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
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

// No refresh: the page this is called from is the deleted family's.
export async function removeFamily(input: unknown) {
  return deleteFamily(getDb(), await getRequestActor(), input);
}
