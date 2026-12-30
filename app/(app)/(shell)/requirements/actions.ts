"use server";

import { refresh } from "next/cache";
import {
  createRequirement,
  deleteRequirement,
  describeRequirementDelete,
  describeTargetChange,
  removeOverride,
  setOverride,
  updateRequirement,
} from "@/server/actions/requirements";
import { addCredit, deleteCredit } from "@/server/actions/credit";
import { savePreference } from "@/server/actions/preferences";
import { downloadRequirementProgress } from "@/server/actions/progress";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Manage requirements' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule). The form moves to another page
// after each, which loads fresh, so none refreshes the page it was sent from,
// except credit and adjusting one member (below).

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

export async function describeTargets(input: unknown) {
  return describeTargetChange(getDb(), await getRequestActor(), input);
}

// Adjusting one member: the page they're on shows the change, so each
// refreshes it.
export async function adjust(input: unknown) {
  const result = await setOverride(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function unadjust(input: unknown) {
  const result = await removeOverride(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

// One requirement's progress table as a file, with the search and filters on
// screen.
export async function downloadProgress(input: unknown) {
  return downloadRequirementProgress(getDb(), await getRequestActor(), input);
}

// Whether the totals beside a requirement show, kept on the member's account.
export async function saveTotals(value: "shown" | "hidden") {
  return savePreference(getDb(), await getRequestActor(), {
    name: "requirement-totals",
    value,
  });
}
