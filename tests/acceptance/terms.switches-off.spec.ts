import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With the chapter-setup switch off (second server, port 3101) the
// Terms pages answer not found, and nothing in Settings or the menu links to them.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Terms pages answer not found while chapter-setup is off, and no link or menu entry points to them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/settings/chapter/terms",
    "/settings/chapter/terms/new",
    "/settings/chapter/terms/00000000-0000-4000-8000-000000000001",
    "/settings/chapter/terms/00000000-0000-4000-8000-000000000001/start",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("link", { name: /^Terms/ })).toHaveCount(0);
  await expect(page.locator('a[href*="/settings/chapter/terms"]')).toHaveCount(
    0,
  );
});
