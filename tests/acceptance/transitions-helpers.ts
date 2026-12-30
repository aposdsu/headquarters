// Helpers for the hand-over specs. Every test makes its own group, position,
// holders and role with names no other test uses, writing rows straight to the
// database, so parallel tests never share anything and nothing seeded changes.
// The position gives "Manage the roster" in both terms, which is what the
// tests watch move: Membership (/members/manage) opens for whoever has it.
import type { BrowserContext, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import { click } from "./shell-helpers";

export const NEXT_TERM = seedTerms.spring2027.id;
export { THIS_TERM };

const one = async (sql: string, values: unknown[]) =>
  (await getDb().$client.query(sql, values)).rows[0] as Record<string, string>;

export type Person = Awaited<ReturnType<typeof makeMember>>;

/** A position held this term by `outgoing`, with its role granted for both terms. */
export async function makePosition(options: {
  account?: boolean;
  outgoing: Person[];
}) {
  const t = tag();
  const name = `Bookkeeper ${t}`;
  const group = await one(
    "insert into groups (name) values ($1) returning id",
    [`Hand-over ${t}`],
  );
  const account = options.account ? `t${t}@example.org` : null;
  const position = await one(
    "insert into positions (group_id, name, account_email) values ($1, $2, $3) returning id",
    [group.id, name, account],
  );
  for (const m of options.outgoing) {
    await getDb().$client.query(
      "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
      [position.id, m.id, THIS_TERM],
    );
  }
  const role = await one("insert into roles (name) values ($1) returning id", [
    `Roster for ${t}`,
  ]);
  await getDb().$client.query(
    "insert into role_permissions (role_id, permission) values ($1, 'manage-the-roster')",
    [role.id],
  );
  for (const term of [THIS_TERM, NEXT_TERM]) {
    await getDb().$client.query(
      "insert into grants (role_id, term_id, position_id) values ($1, $2, $3)",
      [role.id, term, position.id],
    );
  }
  return {
    name,
    account,
    id: position.id,
    groupId: group.id,
    url: `/groups/${group.id}/positions/${position.id}`,
  };
}

// makeMember leaves first names to the database default ("Pat") unless given.
export const memberName = (m: Person) =>
  `${(m as { firstName?: string }).firstName ?? "Pat"} ${m.lastName}`;

/** The hand-over task's address, once adding next term's holders has made it. */
export async function taskUrl(positionId: string) {
  await expect
    .poll(
      async () =>
        (
          await getDb().$client.query(
            "select task_id from position_transitions where position_id = $1",
            [positionId],
          )
        ).rows.length,
    )
    .toBe(1);
  const row = await one(
    "select task_id from position_transitions where position_id = $1",
    [positionId],
  );
  return `/tasks/${row.task_id}`;
}

export async function signInAs(context: BrowserContext, email: string) {
  await context.clearCookies();
  await signIn(context, email);
}

/** True when Membership opens for whoever is signed in. */
export async function hasRosterPermission(page: Page) {
  // Every page the test's own page goes to is scanned for accessibility, which
  // takes seconds on a members table this long, and a test asks this many
  // times. Only whether the page opens matters here (other tests scan it), so
  // it's looked at in a browser context of its own, which isn't scanned.
  const context = await page
    .context()
    .browser()!
    .newContext({ ...test.info().project.use });
  try {
    await context.addCookies(await page.context().cookies());
    const other = await context.newPage();
    const res = await other.goto("/members/manage");
    // Without the permission the page still answers 200 at the same path, with a notice.
    return (
      res?.status() === 200 &&
      new URL(other.url()).pathname === "/members/manage" &&
      (await other
        .getByText("You don't have permission to see this.")
        .count()) === 0
    );
  } finally {
    await context.close();
  }
}

/** Adds one next-term holder the way an admin does, from the position's page. */
export async function addNextTermHolder(
  page: Page,
  positionUrl: string,
  person: Person,
) {
  await page.goto(positionUrl);
  await click(page.getByRole("button", { name: "Add holders" }).last());
  const picker = page.getByRole("dialog").first();
  await picker.getByRole("combobox").fill(person.lastName);
  await click(
    picker.getByRole("option", { name: new RegExp(person.lastName) }),
  );
  await click(picker.getByRole("button", { name: "Add 1 holder" }));
  await expect(picker).toBeHidden();
}
