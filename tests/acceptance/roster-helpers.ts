// Helpers for the roster specs (member profiles and the roster). Every test
// makes its own members, account type and officers in the e2e database, with
// names no other test uses, so parallel tests never share anything and nothing
// seeded is changed. Rows are written with SQL for the columns the roster
// adds, so the helpers don't depend on how the code names them.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  accounts,
  grants,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
import { expect } from "../support/test";
import { click, isPhone } from "./shell-helpers";

export const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);

/** The term the seeded chapter is in (Fall 2026); every Members page reads this one. */
export const THIS_TERM = seedTerms.fall2026.id;
export const LAST_TERM = seedTerms.spring2026.id;

export async function makeAccountType(name: string) {
  const [row] = await getDb()
    .insert(accountTypes)
    .values({ name })
    .returning({ id: accountTypes.id });
  return { id: row!.id, name };
}

type Made = {
  firstName?: string;
  lastName: string;
  preferredFirstName?: string;
  pronouns?: string;
  phone?: string;
  /** Contact email. Null for none. Unique per test when left out. */
  email?: string | null;
  birthday?: [month: number, day: number];
  /** A sign-in too, so a test can be this member. */
  signIn?: boolean;
  typeId?: string;
  termId?: string;
};

export async function makeMember(input: Made) {
  const db = getDb();
  const t = tag();
  const email =
    input.email === undefined ? `roster-${t}@example.test` : input.email;
  const firstName = input.firstName ?? "Pat";
  let accountId: string | null = null;
  if (input.signIn) {
    accountId = `user-roster-${t}`;
    await db.insert(accounts).values({
      id: accountId,
      name: `${firstName} ${input.lastName}`,
      email: email ?? `roster-${t}@example.test`,
    });
  }
  const [row] = await db
    .insert(members)
    .values({ firstName, lastName: input.lastName, email, accountId })
    .returning({ id: members.id });
  const id = row!.id;
  await db.$client.query(
    `update members set preferred_first_name = $2, pronouns = $3, phone = $4,
       birthday_month = $5, birthday_day = $6 where id = $1`,
    [
      id,
      input.preferredFirstName ?? null,
      input.pronouns ?? null,
      input.phone ?? null,
      input.birthday?.[0] ?? null,
      input.birthday?.[1] ?? null,
    ],
  );
  if (input.typeId) {
    await db.insert(memberAccountTypes).values({
      memberId: id,
      termId: input.termId ?? THIS_TERM,
      accountTypeId: input.typeId,
    });
  }
  return { ...input, id, email: email ?? `roster-${t}@example.test` };
}

/** Many members at once, named `${prefix}${index}`, all of one account type. */
export async function makeMany(prefix: string, count: number, typeId: string) {
  const db = getDb();
  const rows = await db
    .insert(members)
    .values(
      Array.from({ length: count }, (_, i) => ({
        firstName: "Pat",
        lastName: `${prefix}${String(i).padStart(3, "0")}`,
        email: `${prefix.toLowerCase()}-${i}@example.test`,
      })),
    )
    .returning({ id: members.id });
  await db.insert(memberAccountTypes).values(
    rows.map((r) => ({
      memberId: r.id,
      termId: THIS_TERM,
      accountTypeId: typeId,
    })),
  );
  return rows.map((r) => r.id);
}

/** Gives a member a position this term (an ordinary one, with no grants). */
export async function givePosition(memberId: string, name: string) {
  const db = getDb();
  const [position] = await db
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name })
    .returning({ id: positions.id });
  await db
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId, termId: THIS_TERM });
}

/** Gives a member the permission "Manage the roster" and nothing else, this term. */
export async function grantRoster(memberId: string) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Roster ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-roster" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId });
}

/** An officer: a member with a sign-in whose only grant is "Manage the roster". */
export async function makeOfficer(lastName: string) {
  const officer = await makeMember({ lastName, signIn: true });
  await grantRoster(officer.id);
  return officer;
}

/** Opens a tab on the Members page, going through "More" when the row has pushed it there. */
export async function openTab(page: Page, label: string | RegExp) {
  const tab = page.getByRole("tab", { name: label });
  if (!(await tab.isVisible())) {
    await click(page.getByRole("tab", { name: /^More/ }));
    await click(page.getByRole("menuitem", { name: label }));
  } else {
    await click(tab);
  }
  await expect(page.getByRole("tab", { name: label })).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

/** The List / Cards choice (an icon-only segmented control, announced as a radio group). */
export const viewChoice = (page: Page, name: "List" | "Cards") =>
  page.getByRole("radio", { name, exact: true });

/** The search field on the Members page. */
export const searchField = (page: Page) =>
  page
    .getByRole("searchbox", { name: /Search members/ })
    .or(page.getByRole("textbox", { name: /Search members/ }))
    .or(page.getByRole("combobox", { name: /Search members/ }));

/**
 * Chooses an option in a field however it's built: a radio group, a native
 * select, or a select that opens a list.
 */
export async function choose(page: Page, field: string, option: string) {
  const radio = page.getByRole("radio", { name: option, exact: true });
  if (await radio.count()) {
    await click(radio);
    return;
  }
  const control = page.getByRole("combobox", { name: field });
  const tagName = await control.evaluate((el) => el.tagName);
  if (tagName === "SELECT") {
    await control.selectOption({ label: option });
    return;
  }
  await click(control);
  await click(page.getByRole("option", { name: option, exact: true }));
}

/** The member's row (a table row on desktop, a list row on phones) or card, by name. */
// Looks only inside the page's main region, so the shell's account button
// (named by the signed-in member) never matches.
export const memberEntry = (page: Page, name: string | RegExp) => {
  const m = page.getByRole("main");
  return m
    .getByRole("row", { name })
    .or(m.getByRole("link", { name }))
    .or(m.getByRole("button", { name }))
    .or(m.getByRole("listitem").filter({ hasText: name }))
    .first();
};

/** The desktop's column beside the list, which holds the picked member's basics. */
export const pickedColumn = (page: Page) => page.getByRole("complementary");

export { isPhone };

export function expectNoStage(text: string) {
  expect(text, 'the word "stage" is on no member screen').not.toMatch(
    /\bstage\b/i,
  );
}

export async function bodyText(page: Page) {
  return page.locator("body").innerText();
}

export const main = (page: Page): Locator => page.getByRole("main");
