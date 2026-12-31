import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the roles-and-grants switch off (second server, port 3101) its
// addresses answer not found, even for an admin, and no menu entry or link
// points to it. Its actions answering not found is in roles-and-grants.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

// Any role id: the whole path is off, so no page under it exists.
const ROLE_ID = "00000005-0000-4000-8000-0000000000aa";

test("Confirm the permissions addresses answer not found while roles-and-grants is off, and nothing in the menu or Settings points to them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/permissions",
    "/permissions?tab=grants",
    "/roles",
    "/roles?tab=admins",
    "/permissions/roles/new",
    `/permissions/roles/${ROLE_ID}`,
    "/permissions/grants/new",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  for (const path of ["/", "/settings"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    const menu = await openMenu(page);
    await expect(menu.getByRole("link", { name: "Permissions" })).toHaveCount(
      0,
    );
    await expect(
      menu.getByRole("link", { name: "Role assignments" }),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("main")
        .getByRole("link", {
          name: /Permissions|Role assignments|Assign a role|New role/,
        }),
    ).toHaveCount(0);
  }
});
