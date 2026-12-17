import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// The pages: with every feature switch off (second server, port 3101) there
// is no /calendar, and the Events page keeps its List view only, with no view
// switch and no link to /calendar. The actions refusing is in
// events-calendar.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm /calendar answers not found while the month-calendar switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  const response = await context.request.get("/calendar", {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
});

test("Confirm the Events page keeps its List view only, with no view switch and no link to /calendar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await expect(
    page.getByRole("heading", { name: "Events", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "View" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^View and filter/ }),
  ).toHaveCount(0);
  for (const name of ["Day", "Week", "Month"])
    await expect(page.getByRole("radio", { name, exact: true })).toHaveCount(0);
  const menu = await openMenu(page);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs) expect(href).not.toMatch(/^\/calendar/);
});
