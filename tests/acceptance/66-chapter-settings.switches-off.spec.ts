import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./37-shell-helpers";

// Ticket 66: with the chapter-setup switch off (second server, port 3101)
// only /settings/chapter/... is switched off. /settings itself still opens
// and lists no Chapter groups, even for an admin.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the chapter settings addresses answer not found while chapter-setup is off, and Settings lists no Chapter groups", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/settings/chapter/general", "/settings/chapter/menu"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(200);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /^General/ })).toHaveCount(0);
  await expect(main.getByRole("link", { name: /^Menu/ })).toHaveCount(0);
});
