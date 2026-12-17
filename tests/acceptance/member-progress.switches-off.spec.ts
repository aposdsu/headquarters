import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With the requirements switch off, Home has no "My progress" box and the
// progress screens answer as if they don't exist. Runs against the second
// server, which forces every feature switch off.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Home has no My progress box while the requirements feature is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My progress" })).toHaveCount(
    0,
  );
});
