import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";
import { openSearch } from "./search-helpers";

// With every feature switch off (second server) the leaderboards page answers
// not found and no menu entry, link or search result points to it. The page
// has no actions of its own: it only reads credit and members.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the leaderboards page answers not found while the leaderboards switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of ["/leaderboards", "/leaderboards?term=fall-2026"]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).not.toContain("Group by PNM class");
  }
});

test("Confirm no menu entry, link or search result points to the leaderboards", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(menu.getByRole("link", { name: "Leaderboards" })).toHaveCount(
      0,
    );
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toMatch(/^\/leaderboards/);
  }

  await page.goto("/");
  const field = await openSearch(page);
  await field.fill("leaderboards");
  await expect(page.getByText('Nothing matches "leaderboards".')).toBeVisible();
  await expect(page.getByRole("option", { name: /Leaderboards/ })).toHaveCount(
    0,
  );
});
