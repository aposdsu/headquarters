import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./37-shell-helpers";

// Ticket 87, criterion 8, the pages: with every feature switch off (second
// server, port 3101) the requirements pages answer not found and no menu entry
// or link points to them. The actions refusing is in 87-requirements.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";

test("Confirm the requirements pages answer not found while the requirements switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [
    "/requirements",
    "/requirements/new",
    `/requirements/${ID}`,
    `/requirements/${ID}/edit`,
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).not.toContain("New requirement");
  }
});

test("Confirm no menu entry or link points to the requirement pages", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(
      page.getByRole("link", { name: "Manage requirements" }),
    ).toHaveCount(0);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toMatch(/^\/requirements/);
  }
});
