import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) the closing queue answers not
// found and nothing links to it.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the closing queue answers not found while the events switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get("/closing-queue");
  expect(response.status()).toBe(404);
});

test("Confirm no menu entry points to the closing queue while the events switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Closing queue" })).toHaveCount(
    0,
  );
});
