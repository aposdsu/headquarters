import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { accountTypes } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { makeMember, tag as memberTag } from "./roster-helpers";
import { click } from "./shell-helpers";

// Helpers for the required amounts specs (requirement-targets.spec.ts and
// requirement-targets.alone.spec.ts). Every test makes its own account types,
// members and requirement with unique names and never changes the seeded ones.

export const MAIN = (page: Page) => page.getByRole("main");
export const tag = () => randomUUID().slice(0, 6);

async function makeType(name: string, buildsOnId?: string) {
  const [row] = await getDb()
    .insert(accountTypes)
    .values({ name, pluralName: `${name}s`, buildsOnId: buildsOnId ?? null })
    .returning({ id: accountTypes.id });
  return row!.id;
}

/** A type, a type that builds on it, and members of each. */
export async function chapter() {
  const t = tag();
  const base = `Base ${t}`;
  const child = `Child ${t}`;
  const baseId = await makeType(base);
  const childId = await makeType(child, baseId);
  const mine = `Surname${memberTag()}`;
  const [a, b] = [
    await makeMember({ lastName: `${mine}A`, typeId: baseId }),
    await makeMember({ lastName: `${mine}B`, typeId: baseId }),
  ];
  const c = await makeMember({ lastName: `${mine}C`, typeId: childId });
  return { t, base, child, baseId, childId, a, b, c };
}

export async function choose(page: Page, label: string, option: string) {
  const field = page.getByLabel(label, { exact: true });
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: option });
  } else {
    await click(field);
    await page.getByRole("option", { name: new RegExp(`^${option}`) }).click();
  }
}

/** Saves the form, accepting the confirmation when the change asks for one. */
export async function save(
  page: Page,
  name: "Create requirement" | "Save changes",
) {
  await click(page.getByRole("button", { name }));
  const confirm = page.getByRole("button", { name: "Save new amounts" });
  const saved = page.getByText("Saved.");
  const refused = MAIN(page).getByRole("alert");
  // Either the confirmation comes up or the save goes straight through; wait
  // for whichever shows, then accept the confirmation only if that is it. A
  // refusal is shown in the form, so fail with what it says instead of
  // waiting for a confirmation that never comes.
  await expect(confirm.or(saved).or(refused).first()).toBeVisible();
  if (await refused.first().isVisible()) {
    throw new Error(
      `The form refused the save: ${await refused.first().innerText()}`,
    );
  }
  if (await confirm.isVisible()) await click(confirm);
  await expect(saved).toBeVisible();
}

export async function makeRequirement(
  page: Page,
  name: string,
  amounts: Record<string, string>,
) {
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, "How it's counted", "Hours and minutes");
  for (const [type, amount] of Object.entries(amounts)) {
    await page.getByLabel(type, { exact: true }).fill(amount);
  }
  await save(page, "Create requirement");
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

export const requiredAmountsTab = (page: Page) =>
  click(page.getByRole("tab", { name: /^Required amounts/ }));

/**
 * A row of the "Save new required amounts?" dialog, by the words it starts
 * with: a type's row and the row for the types that build on it hold the same
 * type name, so the row is matched from its beginning.
 */
export const amountRow = (dialog: Locator, start: string) =>
  dialog.getByRole("listitem").filter({ hasText: new RegExp(`^${start}`) });
