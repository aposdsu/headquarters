"use server";

import { refresh } from "next/cache";
import {
  createRequirement,
  deleteRequirement,
  describeRequirementDelete,
  updateRequirement,
} from "@/server/actions/requirements";
import { addCredit, deleteCredit } from "@/server/actions/credit";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Manage requirements' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule). The form moves to another page
// after each, which loads fresh, so none refreshes the page it was sent from.

export async function create(input: unknown) {
  return createRequirement(getDb(), await getRequestActor(), input);
}

export async function update(input: unknown) {
  return updateRequirement(getDb(), await getRequestActor(), input);
}

export async function remove(input: unknown) {
  return deleteRequirement(getDb(), await getRequestActor(), input);
}

export async function describeDelete(input: unknown) {
  return describeRequirementDelete(getDb(), await getRequestActor(), input);
}

// Credit added by hand: the dialog stays on the requirement's page, so each
// refreshes it after a change.

export async function addCreditByHand(input: unknown) {
  const result = await addCredit(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function removeCredit(input: unknown) {
  const result = await deleteCredit(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
