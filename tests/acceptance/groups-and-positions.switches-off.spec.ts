import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the groups-and-positions switch off (second server, port 3101) its
// addresses answer not found, even for an admin, and no menu entry or link
// points to it. Its actions answering not found is in
// groups-and-positions.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

// The seed's Executive Board group and its President position
// (server/db/seed.ts, fixedId(3, 1) and fixedId(4, 1)).
const GROUP_ID = "00000003-0000-4000-8000-000000000001";
const POSITION_ID = "00000004-0000-4000-8000-000000000001";

test("Confirm the groups and positions addresses answer not found while groups-and-positions is off, and nothing in the menu or Settings points to them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/groups",
    "/groups/assign",
    `/groups?group=${GROUP_ID}`,
    `/groups?position=${POSITION_ID}`,
    `/groups/${GROUP_ID}`,
    `/groups/${GROUP_ID}/positions/${POSITION_ID}`,
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  for (const path of ["/", "/settings"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    const menu = await openMenu(page);
    await expect(
      menu.getByRole("link", { name: /Groups and positions/ }),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("main")
        .getByRole("link", { name: /Groups and positions|Assign positions/ }),
    ).toHaveCount(0);
  }
});
