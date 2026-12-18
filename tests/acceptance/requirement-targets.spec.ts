import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { accountTypes } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember, tag as memberTag } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";

// Required amounts by account type and adjusting one member, screens: the
// requirement form's "Required amount by account type", the "Save new required
// amounts?" confirmation, a requirement's "Required amounts" tab and the
// member's page for it. The rules are in requirement-targets.test.ts.
//
// SHARED STATE: every test makes its own account types, members and requirement
// with unique names and never changes the seeded ones. Each type's amount field
// is found by the account type's name as its label. Members are the seeded
// chapter's current term. The amounts form is also what makes a new
// requirement, so a confirmation may appear when a new requirement is saved
// with amounts: the helper accepts it when it does.
//
// Gap: no member-facing progress screen exists yet, so how a member sees the
// "Adjusted" marker is proven on the server (requirement-targets.test.ts); here
// the member only has to be refused the officer's pages and the reason.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
const tag = () => randomUUID().slice(0, 6);

async function makeType(name: string, buildsOnId?: string) {
  const [row] = await getDb()
    .insert(accountTypes)
    .values({ name, pluralName: `${name}s`, buildsOnId: buildsOnId ?? null })
    .returning({ id: accountTypes.id });
  return row!.id;
}

/** A type, a type that builds on it, and members of each. */
async function chapter() {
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

async function choose(page: Page, label: string, option: string) {
  const field = page.getByLabel(label, { exact: true });
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: option });
  } else {
    await click(field);
    await page.getByRole("option", { name: new RegExp(`^${option}`) }).click();
  }
}

/** Saves the form, accepting the confirmation when the change asks for one. */
async function save(page: Page, name: "Create requirement" | "Save changes") {
  await click(page.getByRole("button", { name }));
  const confirm = page.getByRole("button", { name: "Save new amounts" });
  const saved = page.getByText("Saved.");
  // Either the confirmation comes up or the save goes straight through; wait
  // for whichever shows, then accept the confirmation only if that is it.
  await expect(confirm.or(saved)).toBeVisible();
  if (await confirm.isVisible()) await click(confirm);
  await expect(saved).toBeVisible();
}

async function makeRequirement(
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

const requiredAmountsTab = (page: Page) =>
  click(page.getByRole("tab", { name: /^Required amounts/ }));

test("Confirm someone with 'set requirements' sets a required amount for each account type, and a type that builds on another shows and takes its amount", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const name = `Service ${w.t}`;
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, "How it's counted", "Hours and minutes");

  await expect(
    page.getByText(
      "Required amounts come only from account types and adjustments for one member. Groups and positions don't add requirements.",
    ),
  ).toBeVisible();
  await expect(page.getByText(`Builds on ${w.base}`)).toBeVisible();

  // One duration field per type, reading what was typed.
  await page.getByLabel(w.base, { exact: true }).fill("15h 30m");
  await expect(page.getByText("15 hours 30 minutes")).toBeVisible();
  // The type that builds on it shows that amount until it has its own.
  await expect(page.getByLabel(w.child, { exact: true })).toHaveAttribute(
    "placeholder",
    "15h 30m",
  );
  await expect(page.getByText(`Same as ${w.base}`)).toBeVisible();
  await shot(page, testInfo, "requirement-form-required-amounts");
  await save(page, "Create requirement");

  await requiredAmountsTab(page);
  const box = MAIN(page);
  await expect(
    box.getByRole("heading", { name: "By account type" }),
  ).toBeVisible();
  await expect(
    box
      .locator("li, tr, div")
      .filter({ hasText: w.base })
      .filter({ hasText: "15h 30m" })
      .first(),
  ).toBeVisible();
  await expect(
    box
      .locator("li, tr, div")
      .filter({ hasText: w.child })
      .filter({ hasText: `15h 30m, from ${w.base}` })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "required-amounts-tab");
});

test("Confirm hours that can't be read are refused, with the type named, and nothing is saved", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(`Service ${w.t}`);
  await choose(page, "How it's counted", "Hours and minutes");
  await page.getByLabel(w.base, { exact: true }).fill("1:75");
  await click(page.getByRole("button", { name: "Create requirement" }));
  await expect(
    page.getByText(
      `Enter a length of time for ${w.base}, like 1:30 or 1h 30m.`,
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/new$/);
});

test("Confirm a change to required amounts shows how many members it affects and who before it saves, and Cancel saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await makeRequirement(page, name, { [w.base]: "15" });

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await click(page.getByRole("button", { name: "Save changes" }));

  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });
  await expect(dialog).toBeVisible();
  // Two members of the type, plus the one whose type builds on it.
  await expect(
    dialog.getByText(`This changes what 3 members owe for ${name} this term.`),
  ).toBeVisible();
  await expect(dialog.getByText(w.base)).toBeVisible();
  await expect(dialog.getByText("15h → 18h")).toBeVisible();
  await click(dialog.getByRole("button", { name: "Show the 3 members" }));
  for (const m of [w.a, w.b, w.c]) {
    await expect(dialog.getByText(m.lastName)).toBeVisible();
  }
  await shot(page, testInfo, "save-new-required-amounts");

  await click(dialog.getByRole("button", { name: "Cancel" }));
  await page.goto(`/requirements/${id}`);
  await requiredAmountsTab(page);
  // A whole word, as the amount reads: a name's random tag ending in 18, next
  // to the word Hours, holds the letters 18h without showing the amount.
  await expect(
    MAIN(page)
      .getByText(/\b18h\b/)
      .filter({ visible: true }),
  ).toHaveCount(0);

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await click(page.getByRole("button", { name: "Save changes" }));
  await click(page.getByRole("button", { name: "Save new amounts" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await requiredAmountsTab(page);
  await expect(
    MAIN(page)
      .getByText(/\b18h\b/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

test("Confirm one member can be adjusted with a reason, and the Required amounts tab lists who set it and why", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  const reason = `Studying abroad ${w.t}`;

  await requiredAmountsTab(page);
  await expect(
    MAIN(page).getByText(
      "Nobody is adjusted. Each member owes their account type's amount.",
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Adjust a member" }).first());
  const dialog = page.getByRole("dialog", { name: "Adjust a member" });
  await expect(dialog).toBeVisible();
  // On phones the field opens a "Choose a member" sheet with its own search.
  await click(dialog.getByRole("combobox"));
  const option = page.getByRole("option", { name: new RegExp(w.a.lastName) });
  // The sheet isn't up when the click returns, and text typed before then goes
  // to the field underneath, so typing and looking for the result repeat
  // together until the sheet's own search has it (the field underneath is
  // hidden from the locator once the sheet is up).
  await expect(async () => {
    await page
      .getByRole("combobox", { name: "Member", exact: true })
      .last()
      .fill(w.a.lastName);
    await expect(option).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await click(option);
  await expect(dialog.getByText("Required now: 15h, from")).toBeVisible();
  await dialog.getByLabel("Required this term").fill("1h 30m");
  await dialog.getByLabel("Reason").fill(reason);
  await shot(page, testInfo, "adjust-a-member");
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  await expect(
    page.getByText(new RegExp(`Saved\\. .*${w.a.lastName} owes 1h 30m\\.`)),
  ).toBeVisible();

  const row = MAIN(page)
    .getByText(reason)
    .locator("xpath=ancestor::*[self::li or self::tr or self::a][1]");
  await expect(row).toContainText(w.a.lastName);
  await expect(row).toContainText("1h 30m");
  await expect(row).toContainText("Set by");

  // The member's own page for it shows the adjusted amount, and it can be removed.
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await expect(
    page.getByText("Adjusted to").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByText("1h 30m").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(reason).filter({ visible: true })).toBeVisible();
  await click(control(page, "Change adjustment").first());
  const again = page.getByRole("dialog");
  await click(again.getByRole("button", { name: "Remove adjustment" }));
  await expect(
    page.getByText(
      new RegExp(`Adjustment removed\\. .*${w.a.lastName} owes 15h again\\.`),
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Adjusted to").filter({ visible: true }),
  ).toHaveCount(0);
});

test("Confirm a reason is required to adjust a member", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await click(control(page, "Adjust for this member").first());
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Required this term").fill("8");
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  await expect(dialog.getByText(/Say why/)).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("Confirm the member who was adjusted can't open the officer's pages and is never sent the reason", async ({
  browser,
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  const reason = `Private reason ${w.t}`;
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await click(control(page, "Adjust for this member").first());
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Required this term").fill("8");
  await dialog.getByLabel("Reason").fill(reason);
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  await expect(page.getByText(/^Saved\./)).toBeVisible();

  const member = await makeMember({
    lastName: `Adjusted${memberTag()}`,
    signIn: true,
    typeId: w.baseId,
  });
  const other = await browser.newContext();
  await signIn(other, member.email);
  for (const path of [
    `/requirements/${id}`,
    `/requirements/${id}/members/${w.a.id}`,
    `/requirements/${id}/members/${member.id}`,
  ]) {
    const res = await other.request.get(path);
    expect([403, 404], path).toContain(res.status());
    expect(await res.text(), path).not.toContain(reason);
  }
  await other.close();
});
