import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import {
  click,
  isPhone,
  needsDatabase,
  requireLocalDatabase,
  shot,
} from "./shell-helpers";

// What each screen shows when HQ refuses a change that would leave nobody who
// can change permissions. Which actions refuse is tested server side.
//
// SHARED STATE: the refusal needs a chapter whose only way to "Change
// permissions" is one position's role. So each test takes every admin away,
// and "Change permissions" from every other role and position override, and
// puts it all back afterwards, whether it passes or fails. A run that's killed
// doesn't, so these only run on a database on this computer. That takes the
// seeded admin's power from every other spec, so this file runs apart from all
// of them.

needsDatabase();

/** The lock of the tests that count on who can change permissions. */
const ADMINS_LOCK = 40_000_078;

/** Tables emptied of these rows for a test, and put back from a copy. */
const TAKEN = [
  { table: "admins", where: "true" },
  { table: "role_permissions", where: "permission = 'change-permissions'" },
  { table: "position_overrides", where: "permission = 'change-permissions'" },
];

type Chapter = {
  email: string;
  name: string;
  groupId: string;
  positionId: string;
  position: string;
  roleId: string;
  role: string;
  grantId: string;
};

let lock: PoolClient | undefined;
let chapter: Chapter | undefined;
let copies: { table: string; rows: string }[] = [];

async function insert(sql: string, values: unknown[]) {
  const { rows } = await getDb().$client.query(sql, values);
  return (rows as { id: string }[])[0]!.id;
}

test.beforeEach(async ({}, testInfo) => {
  requireLocalDatabase();
  testInfo.setTimeout(180_000);
  lock = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMINS_LOCK]);

  const t = tag();
  const member = await makeMember({ lastName: `Only${t}`, signIn: true });
  const position = `Keeper ${t}`;
  const role = `Keys ${t}`;
  const groupId = await insert(
    "insert into groups (name) values ($1) returning id",
    [`Sole ${t}`],
  );
  const positionId = await insert(
    "insert into positions (group_id, name) values ($1, $2) returning id",
    [groupId, position],
  );
  await getDb().$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, member.id, THIS_TERM],
  );
  const roleId = await insert(
    "insert into roles (name) values ($1) returning id",
    [role],
  );
  const grantId = await insert(
    "insert into grants (role_id, term_id, position_id) values ($1, $2, $3) returning id",
    [roleId, THIS_TERM, positionId],
  );
  chapter = {
    email: member.email,
    name: `Pat ${member.lastName}`,
    groupId,
    positionId,
    position,
    roleId,
    role,
    grantId,
  };

  // Every copy is taken before anything is removed.
  const taken = [];
  for (const { table, where } of TAKEN) {
    const { rows } = await getDb().$client.query(
      `select coalesce(json_agg(x), '[]')::text as rows from ${table} x where ${where}`,
    );
    taken.push({ table, rows: (rows as { rows: string }[])[0]!.rows });
  }
  copies = taken;
  for (const { table, where } of TAKEN) {
    await getDb().$client.query(`delete from ${table} where ${where}`);
  }
  await getDb().$client.query(
    `insert into role_permissions (role_id, permission)
       values ($1, 'change-permissions'), ($1, 'manage-groups-and-positions')`,
    [roleId],
  );
});

test.afterEach(async () => {
  const { $client } = getDb();
  try {
    for (const { table, rows } of copies) {
      await $client.query(
        `insert into ${table} select * from json_populate_recordset(null::${table}, $1::json)
           on conflict do nothing`,
        [rows],
      );
    }
    copies = [];
    if (chapter) {
      const { roleId, positionId, groupId } = chapter;
      await $client.query("delete from roles where id = $1", [roleId]);
      await $client.query(
        "delete from position_holders where position_id = $1",
        [positionId],
      );
      await $client.query("delete from positions where id = $1", [positionId]);
      await $client.query("delete from groups where id = $1", [groupId]);
      chapter = undefined;
    }
  } finally {
    await lock?.query("select pg_advisory_unlock($1)", [ADMINS_LOCK]);
    lock?.release();
    lock = undefined;
  }
});

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

const reason = () =>
  `HQ can't do this. ${chapter!.name} is the only person who can change permissions.`;
const NEXT_STEP = "Make someone else an admin first.";

/** The dialog stays open with the reason above its buttons. */
async function expectRefusedInDialog(page: Page, button: string) {
  const open = dialog(page);
  const alert = open.getByRole("alert");
  await expect(alert).toContainText(reason());
  await expect(alert).toContainText(NEXT_STEP);
  await expect(open.getByRole("button", { name: button })).toBeVisible();
  await expect(page.getByText(/Try again\./)).toHaveCount(0);
}

const stillThere = async (sql: string, values: unknown[]) =>
  (await getDb().$client.query(sql, values)).rows.length;

const holds = () =>
  stillThere("select 1 from position_holders where position_id = $1", [
    chapter!.positionId,
  ]);

test("Confirm saving a role that would leave nobody able to change permissions says why in the dialog, and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, chapter!.email);
  await page.goto(`/permissions/roles/${chapter!.roleId}`);
  await page.getByRole("checkbox", { name: /^Change permissions/ }).uncheck();
  await click(page.getByRole("button", { name: "Save changes" }));
  await click(dialog(page).getByRole("button", { name: "Save changes" }));

  await expectRefusedInDialog(page, "Save changes");
  await shot(page, testInfo, "last-admin-save-role");
  expect(
    await stillThere(
      "select 1 from role_permissions where role_id = $1 and permission = 'change-permissions'",
      [chapter!.roleId],
    ),
  ).toBe(1);
});

test("Confirm removing the grant that lets the only person change permissions says why in the dialog, and keeps it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, chapter!.email);
  await page.goto("/permissions?tab=grants");
  const m = main(page);
  if (isPhone(page)) {
    await click(m.getByText(chapter!.role).first());
    await click(page.getByRole("button", { name: /^Remove grant/ }));
  } else {
    await click(
      m
        .getByRole("row", { name: new RegExp(chapter!.role) })
        .getByRole("button"),
    );
  }
  await click(dialog(page).getByRole("button", { name: "Remove grant" }));

  await expectRefusedInDialog(page, "Remove grant");
  await shot(page, testInfo, "last-admin-remove-grant");
  expect(
    await stillThere("select 1 from grants where id = $1", [chapter!.grantId]),
  ).toBe(1);
});

test("Confirm removing the only person who can change permissions from their position says why in the dialog, and keeps them", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, chapter!.email);
  await page.goto(
    `/groups/${chapter!.groupId}/positions/${chapter!.positionId}`,
  );
  await click(page.getByRole("button", { name: `Remove ${chapter!.name}` }));
  await click(
    dialog(page).getByRole("button", { name: "Remove", exact: true }),
  );

  await expectRefusedInDialog(page, "Remove");
  await shot(page, testInfo, "last-admin-remove-holder");
  expect(await holds()).toBe(1);
});

test("Confirm saving Assign positions without the only person who can change permissions says why in the dialog, and keeps them", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, chapter!.email);
  await page.goto("/groups/assign");
  await click(
    main(page).getByRole("button", { name: `Remove ${chapter!.name}` }),
  );
  await click(page.getByRole("button", { name: "Save positions" }));
  // Taking someone off this term asks first.
  await click(dialog(page).getByRole("button", { name: "Save positions" }));

  await expectRefusedInDialog(page, "Save positions");
  await expect(page.getByText("Saved.")).toHaveCount(0);
  await shot(page, testInfo, "last-admin-assign-positions");
  expect(await holds()).toBe(1);
});
