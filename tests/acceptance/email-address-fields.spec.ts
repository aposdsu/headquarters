import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { removeCalendar, seedCalendar } from "./calendar-sharing-helpers";
import { clickReady, openFilter } from "./events-calendar-helpers";
import { SEEDED, click, needsDatabase } from "./shell-helpers";

// Forms that take an email address refuse what the server would refuse, before
// anything is sent: a last part that is too short, an address over 254
// characters and two dots in a row.

needsDatabase();

const NOT_AN_ADDRESS = "Enter an email address, like name@example.com.";

/** Counts the server calls a page makes from now on. */
function countSaves(page: import("@playwright/test").Page) {
  const seen = { sent: 0 };
  page.on("request", (request) => {
    if (request.headers()["next-action"]) seen.sent += 1;
  });
  return seen;
}

test(
  "Confirm Address for replies on Settings, General says to enter an email address for name@example.c before anything is sent",
  {
    tag: "@desktop",
  },
  async ({ context, page }) => {
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/general");
    const field = page.getByRole("textbox", { name: /^Address for replies/ });
    await field.fill("name@example.c");
    const seen = countSaves(page);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText(NOT_AN_ADDRESS)).toBeVisible();
    await expect(field).toBeFocused();
    expect(seen.sent).toBe(0);
  },
);

test(
  "Confirm Share calendar marks an address over 254 characters as not an email address and leaves Share off",
  {
    tag: "@desktop",
  },
  async ({ context, page }) => {
    const calendar = await seedCalendar();
    try {
      await signIn(context, SEEDED.admin);
      await page.goto("/events?view=list");
      const filter = await openFilter(page);
      await clickReady(
        filter.getByRole("button", { name: `Share ${calendar.name} calendar` }),
      );
      const sheet = page.getByRole("dialog", {
        name: `Share ${calendar.name} calendar`,
      });
      await expect(sheet).toBeVisible();
      const field = sheet.getByRole("textbox");
      const tooLong = `${"a".repeat(290)}@example.com`;
      expect(tooLong.length).toBeGreaterThan(254);
      await field.fill(tooLong);
      await field.press("Enter");
      await expect(sheet.getByText("Not an email address.")).toBeVisible();
      await expect(
        sheet.getByRole("button", { name: /^Share with/ }),
      ).toBeDisabled();
    } finally {
      await removeCalendar(calendar.id);
    }
  },
);

test("Confirm the sign-in form says a..b@example.com isn't an email address and sends nothing", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("a..b@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Whatever-123");
  const seen = { sent: 0 };
  page.on("request", (request) => {
    if (request.url().includes("/sign-in/email")) seen.sent += 1;
  });
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
  await expect(page.getByText(NOT_AN_ADDRESS)).toBeVisible();
  expect(seen.sent).toBe(0);
});
