import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// The pages: with every feature switch off (second
// server, port 3101) Google Calendar settings answer not found, no menu entry
// or link points to them, and the Events page shows nothing about Google
// Calendar. The actions refusing is in calendar-reading.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Google Calendar settings page answers not found", async ({
  context,
}) => {
  await signIn(context, SEEDED.plain);
  const response = await context.request.get("/settings/google-calendar");
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain("Connect Google Calendar");
});

test("Confirm no menu entry or link points to Google Calendar settings", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toContain("google-calendar");
    await expect(page.getByText("Google Calendar")).toHaveCount(0);
  }
});

test("Confirm the Events page shows nothing about Google Calendar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/events");
  // With every switch off there is nothing to filter, so no panel to open.
  await expect(
    page.getByRole("button", { name: /^(View and filter|Filter)/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Events", level: 1 }),
  ).toBeAttached();
  await expect(page.getByText(/google/i)).toHaveCount(0);
  await expect(page.getByText("Your Google calendars")).toHaveCount(0);
  await expect(page.getByText("Google Calendar settings")).toHaveCount(0);
  await expect(page.getByText("See your own events")).toHaveCount(0);
  await expect(page.getByText("Connect Google Calendar")).toHaveCount(0);
});
