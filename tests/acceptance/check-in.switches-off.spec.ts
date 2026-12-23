import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";
import { expectGonePage } from "./title-helpers";

// With every feature switch off (second server) the check-in screen and the
// scan page answer not found and nothing links to them. The actions refusing is
// in check-in.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the check-in screen and the scan page answer not found while the check-in switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [`/events/${ID}/check-in`, "/check-in/some-code"]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm each check-in address has one tab title, No longer available, while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [
    "/check-in",
    "/check-in/some-code",
    `/check-in/${ID}/photo`,
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
    await expectGonePage(page);
  }
});

test("Confirm no menu entry or link points to check-in", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await expect(page.getByRole("link", { name: /check-in/i })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /open check-in/i }),
  ).toHaveCount(0);
});
