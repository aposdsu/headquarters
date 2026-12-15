import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./37-shell-helpers";

// Ticket 114, the calendar-reading switch off (second server, port 3101): the
// Free time page answers not found and nothing links to it, even for an officer
// who can create events. The server refusing is in 114-free-time.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Free time page answers not found for an officer who can create events", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get("/free-time");
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain("How many people are free");
});

test("Confirm no menu entry points to Free time", async ({ context, page }) => {
  await signIn(context, SEEDED.exec);
  for (const path of ["/", "/events"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(menu.getByRole("link", { name: "Free time" })).toHaveCount(0);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toContain("free-time");
  }
});
