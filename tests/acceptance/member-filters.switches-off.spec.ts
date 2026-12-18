import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, control, needsDatabase, openMenu } from "./shell-helpers";

// With every switch off (second server) neither page the filters live on is
// there: the Members page and the officer table answer not found, and no menu
// entry or link offers saved filters. The server refusing with only
// member-filters off is in member-filters.test.ts; this server has the roster
// off too, so it can't show those two pages without their filters.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Members page and the officer table, with their Filter, Saved filters and Save this filter, are nowhere while the switches are off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/members", "/members/manage"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByText(/Saved filters|Save this filter/)).toHaveCount(
      0,
    );
  }
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(control(menu, /saved filters|member filters/i)).toHaveCount(0);
    await expect(page.getByText(/Saved filters|Save this filter/)).toHaveCount(
      0,
    );
  }
});
