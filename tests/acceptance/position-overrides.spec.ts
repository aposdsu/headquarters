import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, tag } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import {
  box,
  dialog,
  newGroup,
  newPosition,
  openPosition,
  person,
  query,
  sweep,
} from "./groups-page-helpers";

// A position's Permissions box: changing one permission for its holders.
// Whether a change really gives or takes away a permission, and the last-admin
// refusal, are tested in position-overrides.test.ts (Vitest): the seeded admin
// here isn't the only person who can change permissions, so the refusal can't
// be reached.

needsDatabase();

let t = "";
test.beforeEach(() => {
  t = tag();
});
test.afterEach(async () => {
  if (!process.env.DATABASE_URL) return;
  await sweep(t);
  await query("delete from roles where name like $1", [`%${t}%`]);
});

async function makePosition() {
  const name = `Historian ${t}`;
  const id = await newPosition(await newGroup(`Overrides ${t}`), name);
  return { id, name };
}

const overrides = (id: string) =>
  query(
    "select permission, effect from position_overrides where position_id = $1",
    [id],
  );

test("Confirm an admin changes one permission for a position, sees it labelled, and can undo the change and put it back", async ({
  context,
  page,
}, testInfo) => {
  const position = await makePosition();
  await signIn(context, SEEDED.admin);
  const permissions = box(
    await openPosition(page, position.id, position.name),
    "Permissions",
  );
  await expect(permissions.getByText("None", { exact: true })).toBeVisible();

  await click(control(permissions, "Edit"));
  const form = dialog(page);
  await expect(form).toContainText("Edit permissions");
  await expect(form).toContainText("Applies to later holders too.");
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toContainText("Choose a permission.");
  await form
    .getByLabel("Permission")
    .selectOption({ label: "Edit all calendars" });
  await form.getByLabel("Change").selectOption({ label: "Remove" });
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toBeHidden();
  await expect(permissions).toContainText("Edit all calendars");
  await expect(permissions.getByText("Removed", { exact: true })).toBeVisible();
  await shot(page, testInfo, "permission-changed");

  await click(
    permissions.getByRole("button", {
      name: "Undo the change to Edit all calendars",
    }),
  );
  await expect(page.getByText("Removed the change.")).toBeVisible();
  await expect.poll(() => overrides(position.id)).toEqual([]);
  await click(page.getByRole("button", { name: "Undo", exact: true }));
  await expect
    .poll(() => overrides(position.id))
    .toEqual([{ permission: "edit-all-calendars", effect: "take-away" }]);
});

test("Confirm someone who can't change permissions sees what a position gives, with no way to edit it", async ({
  context,
  page,
}) => {
  const position = await makePosition();
  const officer = await person(`Mg${t}`);
  const [role] = await query<{ id: string }>(
    "insert into roles (name) values ($1) returning id",
    [`Positions ${t}`],
  );
  await query(
    "insert into role_permissions (role_id, permission) values ($1, 'manage-groups-and-positions')",
    [role!.id],
  );
  await query(
    "insert into grants (role_id, term_id, member_id) values ($1, $2, $3)",
    [role!.id, THIS_TERM, officer.id],
  );
  await signIn(context, officer.email);
  const permissions = box(
    await openPosition(page, position.id, position.name),
    "Permissions",
  );
  await expect(permissions).toBeVisible();
  await expect(control(permissions, "Edit")).toHaveCount(0);
});
