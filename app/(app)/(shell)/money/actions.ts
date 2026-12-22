"use server";

import { refresh } from "next/cache";
import type { OwesFilters } from "@/lib/report-filters";
import * as budgets from "@/server/actions/budgets";
import * as dues from "@/server/actions/dues";
import * as ledger from "@/server/actions/ledger";
import { savePreference } from "@/server/actions/preferences";
import { copyMemberContacts } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Money pages' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page it was
// sent from so its totals follow.

async function run<T extends { ok: boolean }>(
  action: (
    db: ReturnType<typeof getDb>,
    actor: Awaited<ReturnType<typeof getRequestActor>>,
    input: unknown,
  ) => Promise<T>,
  input: unknown,
): Promise<T> {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function setDues(input: unknown) {
  return run(dues.setDues, input);
}

export async function recordPayment(input: unknown) {
  return run(dues.recordPayment, input);
}

export async function editPayment(input: unknown) {
  return run(dues.editPayment, input);
}

export async function removePayment(input: unknown) {
  return run(dues.removePayment, input);
}

export async function addFee(input: unknown) {
  return run(dues.addFee, input);
}

export async function editFee(input: unknown) {
  return run(dues.editFee, input);
}

export async function removeFee(input: unknown) {
  return run(dues.removeFee, input);
}

export async function changeDues(input: unknown) {
  return run(dues.changeDues, input);
}

export async function putBackDues(input: unknown) {
  return run(dues.putBackDues, input);
}

export async function setLateFees(input: unknown) {
  return run(dues.setLateFees, input);
}

export async function addEntry(input: unknown) {
  return run(ledger.addEntry, input);
}

export async function editEntry(input: unknown) {
  return run(ledger.editEntry, input);
}

export async function deleteEntry(input: unknown) {
  return run(ledger.deleteEntry, input);
}

/** The file to save; nothing on the page changes, so nothing refreshes. */
export async function downloadLedger(input: unknown) {
  return ledger.downloadLedger(getDb(), await getRequestActor(), input);
}

// Who owes what's file and Copy emails get the search and filters on screen,
// so they hold what it shows.
export async function downloadWhoOwes(termId: string, filters: OwesFilters) {
  return dues.downloadWhoOwes(getDb(), await getRequestActor(), {
    termId,
    filters,
  });
}

export async function copyEmails(termId: string, filters: OwesFilters) {
  return copyMemberContacts(getDb(), await getRequestActor(), {
    list: "who-owes",
    termId,
    field: "email",
    filters,
  });
}

/** Keeps the member's choice to hide or show the totals beside a tab. */
export async function saveTotals(
  tab: "who-owes" | "dues-and-fees",
  value: "shown" | "hidden",
) {
  return savePreference(getDb(), await getRequestActor(), {
    name: `${tab}-totals`,
    value,
  });
}

export async function createBudget(input: unknown) {
  return run(budgets.createBudget, input);
}

export async function updateBudget(input: unknown) {
  return run(budgets.updateBudget, input);
}

export async function deleteBudget(input: unknown) {
  // No refresh: the budget's page is gone, so the dialog leaves it instead.
  return budgets.deleteBudget(getDb(), await getRequestActor(), input);
}

export async function setBudgetAudience(input: unknown) {
  return run(budgets.setBudgetAudience, input);
}
