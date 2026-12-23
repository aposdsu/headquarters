import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";

// Overrides on a position, screen. Whether an override really gives or takes
// away a permission, and the last-admin refusal, are tested in
// position-overrides.test.ts (Vitest): the seeded admin here isn't the only
// person who can change permissions, so the refusal can't be reached.
//
// SHARED STATE: each test makes its own group and position and deletes the
// group at the end.
//
// Assumed from the design: a position's page is
// /groups/{groupId}/positions/{positionId}. Its "What this position can do"
// box lists overrides as rows with the permission's name, a label "Added" or
// "Taken away" and the line "Set by {name}, {Mon d}". A link "Add an override"
// opens a dialog with a "Permission" select (options named by the permission's
// label), a "What it does" choice with "Add it" and "Take it away", and a
// button "Add override". Each row has a button "Remove override: {permission}".

needsDatabase();

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function makePosition() {
  const t = tag();
  const { rows: g } = await getDb().$client.query(
    "insert into groups (name) values ($1) returning id",
    [`Overrides ${t}`],
  );
  const { rows: p } = await getDb().$client.query(
    "insert into positions (group_id, name) values ($1, $2) returning id",
    [g[0].id, `Historian ${t}`],
  );
  return {
    groupId: g[0].id as string,
    url: `/groups/${g[0].id}/positions/${p[0].id}`,
  };
}

// The test removes its own override through the screen, so the group and its
// position can go with plain deletes.
async function dropGroup(groupId: string) {
  const db = getDb().$client;
  await db.query("delete from positions where group_id = $1", [groupId]);
  await db.query("delete from groups where id = $1", [groupId]);
}

test("Confirm an admin adds an override to a position and sees it listed as Added or Taken away with who set it and when, and can remove it again", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const { groupId, url } = await makePosition();
  try {
    await page.goto(url);
    const m = main(page);
    await expect(
      m.getByRole("heading", { name: "What this position can do" }),
    ).toBeVisible();
    await expect(m.getByText("No overrides.")).toBeVisible();

    await click(
      m
        .getByRole("button", { name: "Add an override" })
        .or(m.getByRole("link", { name: "Add an override" }))
        .first(),
    );
    const add = dialog(page);
    await add
      .getByLabel("Permission")
      .selectOption({ label: "Edit all calendars" });
    await click(add.getByRole("radio", { name: "Take it away" }));
    await click(add.getByRole("button", { name: "Add override" }));
    await expect(add).toBeHidden();

    const row = m
      .getByRole("listitem")
      .filter({ hasText: "Edit all calendars" });
    await expect(row).toContainText("Taken away");
    await expect(row).toContainText(/Set by .+, [A-Z][a-z]{2} \d+/);
    await shot(page, testInfo, "position-override-listed");

    await click(
      m.getByRole("button", { name: "Remove override: Edit all calendars" }),
    );
    await expect(page.getByText("Override removed.")).toBeVisible();
    await expect(m.getByText("No overrides.")).toBeVisible();
  } finally {
    await dropGroup(groupId);
  }
});

test("Confirm taking a permission away from a position with an admin in it says that admin still can", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const admin = await makeMember({ firstName: "Maya", lastName: `Chen${t}` });
  const other = await makeMember({ lastName: `Plain${t}` });
  const { groupId, url } = await makePosition();
  const db = getDb().$client;
  const { rows } = await db.query(
    "select id, name from positions where group_id = $1",
    [groupId],
  );
  const position = rows[0] as { id: string; name: string };
  try {
    await db.query("insert into admins (member_id) values ($1)", [admin.id]);
    for (const m of [admin, other]) {
      await db.query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [position.id, m.id, THIS_TERM],
      );
    }

    await page.goto(url);
    await click(
      main(page)
        .getByRole("button", { name: "Add an override" })
        .or(main(page).getByRole("link", { name: "Add an override" }))
        .first(),
    );
    const add = dialog(page);
    await add
      .getByLabel("Permission")
      .selectOption({ label: "Edit all calendars" });
    await click(add.getByRole("radio", { name: "Take it away" }));
    await expect(
      add.getByText(
        `1 of ${position.name}'s 2 holders won't be able to edit all calendars. Maya ${admin.lastName} still can, as an admin. This stays for whoever holds ${position.name} next, until someone removes it.`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "position-override-admin-holder");
  } finally {
    await db.query("delete from admins where member_id = $1", [admin.id]);
    await db.query("delete from position_holders where position_id = $1", [
      position.id,
    ]);
    await dropGroup(groupId);
  }
});

test("Confirm a position shows and offers Manage chapter chats only while private messages are on, an override set earlier included", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const { groupId, url } = await makePosition();
  try {
    // Set while messages were on, say, before they were switched off again.
    await getDb().$client.query(
      `insert into position_overrides (position_id, permission, effect)
         select id, 'manage-chapter-chats', 'add' from positions where group_id = $1`,
      [groupId],
    );
    await page.goto(url);
    const m = main(page);
    await expect(
      m.getByRole("heading", { name: "What this position can do" }),
    ).toBeVisible();
    if (switchOn("messages")) {
      await expect(
        m.getByRole("listitem").filter({ hasText: "Manage chapter chats" }),
      ).toContainText("Added");
    } else {
      await expect(m.getByText("No overrides.")).toBeVisible();
      await expect(m.getByText("Manage chapter chats")).toHaveCount(0);
    }
    await shot(page, testInfo, "position-override-chapter-chats");

    await click(
      m
        .getByRole("button", { name: "Add an override" })
        .or(m.getByRole("link", { name: "Add an override" }))
        .first(),
    );
    const permission = dialog(page).getByLabel("Permission");
    await expect(
      permission.locator("option", { hasText: "Email a group" }),
    ).toHaveCount(1);
    await expect(
      permission.locator("option", { hasText: "Manage chapter chats" }),
    ).toHaveCount(switchOn("messages") ? 1 : 0);
  } finally {
    await dropGroup(groupId);
  }
});

test("Confirm deleting a position counts an override of Manage chapter chats only while private messages are on", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const { groupId, url } = await makePosition();
  try {
    await getDb().$client.query(
      `insert into position_overrides (position_id, permission, effect)
         select p.id, o.permission, 'add' from positions p,
           (values ('manage-chapter-chats'), ('email-a-group')) o(permission)
         where p.group_id = $1`,
      [groupId],
    );
    await page.goto(url);
    await click(page.getByRole("button", { name: /^Delete position/ }).first());
    const ask = dialog(page);
    await expect(
      ask.getByText(switchOn("messages") ? "2 overrides" : "1 override", {
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, testInfo, "delete-position-overrides-counted");
    await click(ask.getByRole("button", { name: "Cancel" }));
  } finally {
    const db = getDb().$client;
    await db.query(
      "delete from position_overrides where position_id in (select id from positions where group_id = $1)",
      [groupId],
    );
    await dropGroup(groupId);
  }
});
