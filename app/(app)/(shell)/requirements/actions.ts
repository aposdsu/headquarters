"use server";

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

// Credit added by hand. The dialog refreshes the requirement's page itself.

export async function addCreditByHand(input: unknown) {
  return addCredit(getDb(), await getRequestActor(), input);
}

export async function removeCredit(input: unknown) {
  return deleteCredit(getDb(), await getRequestActor(), input);
}
