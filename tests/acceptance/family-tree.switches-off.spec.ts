import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { TREE, bigOf, signInAs, world } from "./family-tree-helpers";
import { control, needsDatabase, openMenu } from "./shell-helpers";

// With the family-tree switch off (the second server) its addresses answer not
// found, even to someone who may edit the tree, and no menu entry or link
// points to it. Its actions refusing is in family-tree.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the family tree's addresses answer not found while family-tree is off, and no menu entry or link points to it", async ({
  page,
}) => {
  const w = await world();
  const family = await w.family("Redwood");
  const big = await w.person("Priya");
  const little = await w.person("Alex");
  await bigOf(big, little);
  await signInAs(page, w, "edit-the-family-tree", "manage-families");

  // This server has every switch off, the roster's too, so the Members page
  // and profiles (where the button and the family row would be) are gone.
  for (const path of [
    TREE,
    `${TREE}?member=${little.id}`,
    `${TREE}/families`,
    `${TREE}/families/new`,
    `${TREE}/families/${family.id}`,
    `${TREE}/everyone/${family.id}`,
    "/members",
    `/members/${little.id}`,
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  for (const path of ["/", "/events", "/settings"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    const menu = await openMenu(page);
    await expect(control(menu, /Family tree|Manage families/)).toHaveCount(0);
    await expect(page.locator(`a[href^="${TREE}"]`)).toHaveCount(0);
  }
});
