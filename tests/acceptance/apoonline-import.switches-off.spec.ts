import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";
import { IMPORT } from "./people-import-helpers";

// With every switch off (second server, port 3101) the import page answers not
// found, so the APOonline import is out of reach too. The apoonline-import
// switch alone being off, with invitations on, is in apoonline-import.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the import page, where an APOonline export is chosen, answers not found while the switches are off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const res = await page.goto(IMPORT);
  expect(res?.status()).toBe(404);
  await expect(page.getByLabel("Choose a file")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Account types" }),
  ).toHaveCount(0);
});
