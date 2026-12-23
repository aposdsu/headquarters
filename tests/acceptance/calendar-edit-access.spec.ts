import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";

// Who can edit a calendar, screens. The rules (who may create, change, cancel
// and delete events, the chapter settings, the data migration) are in
// calendar-edit-access.test.ts and calendar-edit-access-migration.test.ts.
// The chapter setting's own screen is in calendar-edit-access.alone.spec.ts.
// The calendar, group, position and member made here have names no other run
// uses.

needsDatabase();

test("Confirm an editor of a calendar adds a position through Who can edit, and sees it listed with a way to remove it", async ({
  context,
  page,
}, testInfo) => {
  const t = randomUUID().slice(0, 8);
  const calendarName = `Edit crew ${t}`;
  const positionName = `Crew lead ${t}`;
  const { $client } = getDb();
  const calendar = (
    await $client.query(
      "insert into calendars (name, color) values ($1, 'blue') returning id",
      [calendarName],
    )
  ).rows[0].id as string;
  const group = (
    await $client.query("insert into groups (name) values ($1) returning id", [
      `Crew ${t}`,
    ])
  ).rows[0].id as string;
  await $client.query(
    "insert into positions (group_id, name) values ($1, $2)",
    [group, positionName],
  );
  // Manage calendars opens the calendar's page; the editor row is what lets
  // them choose its editors.
  const editor = await makeMember({ lastName: `Editor${t}`, signIn: true });
  const role = (
    await $client.query("insert into roles (name) values ($1) returning id", [
      `Calendar keepers ${t}`,
    ])
  ).rows[0].id as string;
  await $client.query(
    "insert into role_permissions (role_id, permission) values ($1, 'manage-calendars')",
    [role],
  );
  await $client.query(
    "insert into grants (role_id, term_id, member_id) values ($1, $2, $3)",
    [role, THIS_TERM, editor.id],
  );
  await $client.query(
    "insert into calendar_editors (calendar_id, member_id) values ($1, $2)",
    [calendar, editor.id],
  );

  await signIn(context, editor.email);
  await page.goto(`/settings/chapter/calendars/${calendar}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: calendarName })).toBeVisible();
  await expect(
    main.getByRole("heading", { name: /^Who can edit/ }),
  ).toBeVisible();
  await expect(
    main.getByText("Everyone with Edit all calendars", { exact: true }),
  ).toBeVisible();

  await click(main.getByRole("button", { name: "Add editors", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Add editors" });
  await dialog.getByRole("combobox").fill(positionName);
  await click(dialog.getByRole("option", { name: new RegExp(positionName) }));
  await click(dialog.getByRole("button", { name: /^Add 1 editors?$/ }));

  await expect(main.getByText(positionName, { exact: true })).toBeVisible();
  await expect(
    main.getByRole("button", { name: `Remove ${positionName}` }),
  ).toBeVisible();
  await shot(page, testInfo, "who-can-edit");
  const saved = await $client.query(
    "select 1 from calendar_editors e join positions p on p.id = e.position_id where e.calendar_id = $1 and p.name = $2",
    [calendar, positionName],
  );
  expect(saved.rows).toHaveLength(1);
});

test("Confirm adding one member through Who can edit saves them, closes the dialog and lists them, also after a reload", async ({
  context,
  page,
}, testInfo) => {
  const t = randomUUID().slice(0, 8);
  const { $client } = getDb();
  const calendar = (
    await $client.query(
      "insert into calendars (name, color) values ($1, 'blue') returning id",
      [`Member edit ${t}`],
    )
  ).rows[0].id as string;
  // The picker lists only members who have an account.
  const member = await makeMember({ lastName: `Added${t}`, signIn: true });
  const name = `Pat Added${t}`;

  await signIn(context, SEEDED.admin);
  await page.goto(`/settings/chapter/calendars/${calendar}`);
  const editors = page.getByRole("region", { name: "Who can edit" });
  const listed = editors.getByRole("button", { name: `Remove ${name}` });

  await click(
    editors.getByRole("button", { name: "Add editors", exact: true }),
  );
  const dialog = page.getByRole("dialog", { name: "Add editors" });
  await dialog.getByRole("combobox").fill(name);
  await click(dialog.getByRole("option", { name: new RegExp(name) }));
  await click(dialog.getByRole("button", { name: "Add 1 editor" }));

  await expect(dialog).toBeHidden();
  await expect(listed).toBeVisible();
  await page.reload();
  await expect(listed).toBeVisible();
  await shot(page, testInfo, "member-added-as-editor");
  const saved = await $client.query(
    "select 1 from calendar_editors where calendar_id = $1 and member_id = $2",
    [calendar, member.id],
  );
  expect(saved.rows).toHaveLength(1);
});

test("Confirm adding an editor from a page loaded before someone removed another leaves the removed one off", async ({
  context,
  page,
}, testInfo) => {
  const t = randomUUID().slice(0, 8);
  const { $client } = getDb();
  const calendar = (
    await $client.query(
      "insert into calendars (name, color) values ($1, 'blue') returning id",
      [`Two editors ${t}`],
    )
  ).rows[0].id as string;
  const gone = await makeMember({ lastName: `Gone${t}`, signIn: true });
  const added = await makeMember({ lastName: `New${t}`, signIn: true });
  await $client.query(
    "insert into calendar_editors (calendar_id, member_id) values ($1, $2)",
    [calendar, gone.id],
  );

  await signIn(context, SEEDED.admin);
  await page.goto(`/settings/chapter/calendars/${calendar}`);
  const editors = page.getByRole("region", { name: "Who can edit" });
  await expect(
    editors.getByRole("button", { name: `Remove Pat Gone${t}` }),
  ).toBeVisible();
  // Someone else removes them after this page loaded.
  await $client.query(
    "delete from calendar_editors where calendar_id = $1 and member_id = $2",
    [calendar, gone.id],
  );

  await click(
    editors.getByRole("button", { name: "Add editors", exact: true }),
  );
  const dialog = page.getByRole("dialog", { name: "Add editors" });
  await dialog.getByRole("combobox").fill(`Pat New${t}`);
  await click(dialog.getByRole("option", { name: new RegExp(`Pat New${t}`) }));
  await click(dialog.getByRole("button", { name: "Add 1 editor" }));
  await expect(dialog).toBeHidden();

  const saved = async () =>
    (
      await $client.query(
        "select member_id from calendar_editors where calendar_id = $1",
        [calendar],
      )
    ).rows.map((r) => (r as { member_id: string }).member_id);
  await expect.poll(saved).toEqual([added.id]);
  await shot(page, testInfo, "removed-editor-stays-removed");
});
