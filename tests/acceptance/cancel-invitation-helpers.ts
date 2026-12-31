// What the cancel-invitation specs share.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

/** Opens the row's "…" menu and chooses "Cancel invitation…". */
export async function askToCancel(page: Page, row: Locator, name: string) {
  await click(row.getByRole("button", { name: `More for ${name}` }));
  await click(page.getByRole("menuitem", { name: "Cancel invitation…" }));
  const dialog = page.getByRole("dialog", {
    name: `Cancel ${name}'s invitation?`,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function recordsOf(memberId: string) {
  const { rows } = await getDb().$client.query<{
    members: number;
    invitations: number;
  }>(
    `select (select count(*)::int from members where id = $1) as members,
       (select count(*)::int from invitations where member_id = $1) as invitations`,
    [memberId],
  );
  return rows[0]!;
}

export const NONE = { members: 0, invitations: 0 };
export const ONE = { members: 1, invitations: 1 };
