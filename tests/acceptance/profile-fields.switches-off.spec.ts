import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With the roster switch off (second server, port 3101) the profile fields
// settings answer not found, even for an admin, and Settings lists no Profile
// fields group. /settings itself still opens.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the profile fields settings answer not found while the roster is off, and Settings lists no Profile fields group", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/settings/chapter/profile-fields",
    "/settings/chapter/profile-fields/new",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(200);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Profile fields/ }),
  ).toHaveCount(0);
});
