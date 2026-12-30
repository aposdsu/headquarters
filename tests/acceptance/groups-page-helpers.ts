// The Groups and positions page, as a person finds things on it, and the
// records its specs make and clear away.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { makeMember } from "./roster-helpers";
import { click } from "./shell-helpers";

export const query = async <T = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => (await getDb().$client.query(text, values)).rows as T[];

export const newGroup = async (name: string) =>
  (
    await query<{ id: string }>(
      "insert into groups (name) values ($1) returning id",
      [name],
    )
  )[0]!.id;

export const newPosition = async (groupId: string, name: string) =>
  (
    await query<{ id: string }>(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [groupId, name],
    )
  )[0]!.id;

export const hold = (positionId: string, memberId: string, termId: string) =>
  query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, memberId, termId],
  );

export const holderIds = async (positionId: string, termId: string) =>
  (
    await query<{ member_id: string }>(
      "select member_id from position_holders where position_id = $1 and term_id = $2",
      [positionId, termId],
    )
  ).map((r) => r.member_id);

/** A member with an account, unless `signIn` is false, and the name shown. */
export async function person(lastName: string, signIn = true) {
  const member = await makeMember({ lastName, signIn });
  return { ...member, name: `Pat ${lastName}` };
}

/**
 * Clears everything a test named with its tag: groups and positions, in the
 * seeded executive board too, and what hangs on them. Members stay.
 */
export async function sweep(tag: string) {
  const like = `%${tag}%`;
  const groups = (
    await query<{ id: string }>("select id from groups where name like $1", [
      like,
    ])
  ).map((r) => r.id);
  const positions = (
    await query<{ id: string }>(
      "select id from positions where name like $1 or group_id = any($2)",
      [like, groups],
    )
  ).map((r) => r.id);
  await query(
    "delete from group_leaders where group_id = any($1) or position_id = any($2)",
    [groups, positions],
  );
  const tasks = (
    await query<{ task_id: string }>(
      "delete from position_transitions where position_id = any($1) returning task_id",
      [positions],
    )
  ).map((r) => r.task_id);
  await query("delete from tasks where id = any($1)", [tasks]);
  for (const table of [
    "position_holders",
    "ended_position_holdings",
    "position_terms",
    "position_undos",
    "position_overrides",
    "grants",
  ]) {
    await query(`delete from ${table} where position_id = any($1)`, [
      positions,
    ]);
  }
  await query("delete from grants where group_id = any($1)", [groups]);
  await query("delete from positions where id = any($1)", [positions]);
  await query("delete from position_terms where group_id = any($1)", [groups]);
  await query("delete from groups where id = any($1)", [groups]);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).last();

/** The list of groups and positions. */
export const list = (page: Page) =>
  page.getByRole("region", { name: "Groups", exact: true });

/** The details of the chosen group or position, a region named after it. */
export const details = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });

/** A box of the details: "Holders", "Permissions", "Led by" and so on. */
export const box = (scope: Locator, name: string) =>
  scope.getByRole("region", { name, exact: true });

/** A group's row in the list, a button that opens it. */
export const groupRow = (page: Page, name: string) =>
  list(page).getByRole("button", {
    name: new RegExp(`^${escaped(name)}(?!\\w)`),
  });

/** A position's row, read as "Treasurer, Maya Chen". */
export const positionRow = (page: Page, name: string) =>
  list(page).getByRole("button", { name: new RegExp(`^${escaped(name)}, `) });

export async function openGroup(page: Page, name: string) {
  const row = groupRow(page, name);
  await expect(row).toBeVisible();
  if ((await row.getAttribute("aria-expanded")) === "false") await click(row);
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

export async function openPosition(page: Page, id: string, name: string) {
  await page.goto(`/groups?position=${id}`);
  const pane = details(page, name);
  await expect(pane).toBeVisible();
  return pane;
}

export async function openGroupDetails(page: Page, id: string, name: string) {
  await page.goto(`/groups?group=${id}`);
  const pane = details(page, name);
  await expect(pane).toBeVisible();
  return pane;
}

/** A term's "Add member" search field in a position's holders. */
export const addField = (scope: Locator, term: string) =>
  scope.getByRole("combobox", { name: `Add member, ${term}` });

export async function addMember(
  page: Page,
  scope: Locator,
  term: string,
  lastName: string,
) {
  await addField(scope, term).fill(lastName);
  await click(page.getByRole("option", { name: new RegExp(lastName) }));
}

/** The x beside a holder; a term may follow the name. */
export const removeButton = (scope: Locator, name: string) =>
  scope.getByRole("button", {
    name: new RegExp(`^Remove ${escaped(name)}(, .*)?$`),
  });

/** On tablets and phones, the app bar's way back from the details. */
export const backToList = (page: Page) =>
  page
    .getByRole("banner")
    .getByRole("link", { name: "Groups and positions" })
    .or(
      page
        .getByRole("banner")
        .getByRole("button", { name: "Groups and positions" }),
    );
