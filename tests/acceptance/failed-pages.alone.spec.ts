import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { checkAccessibility, expect } from "../support/test";
import { click, isPhone, shot } from "./shell-helpers";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";

// What a member sees when a page can't load. Each test takes a table or a
// column away for as long as it needs, which every page reading it would
// notice, so these run apart from all other specs. The page fails as it would for a fault of HQ's
// own: the menu stays wherever HQ's frame could still be drawn.

const PAGE_FAILED = "Something went wrong. Reload the page.";

/** Runs `body` while the table can't be read, and always puts it back. */
async function without(table: string, body: () => Promise<void>) {
  const { $client } = getDb();
  await $client.query(`alter table ${table} rename to ${table}_away`);
  try {
    await body();
  } finally {
    await $client.query(`alter table ${table}_away rename to ${table}`);
  }
}

/** The same for one column, leaving the rest of its table readable. */
async function withoutColumn(
  table: string,
  column: string,
  body: () => Promise<void>,
) {
  const { $client } = getDb();
  const rename = (from: string, to: string) =>
    $client.query(`alter table ${table} rename column ${from} to ${to}`);
  await rename(column, `${column}_away`);
  try {
    await body();
  } finally {
    await rename(`${column}_away`, column);
  }
}

const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const failed = (page: Page) => page.getByText(PAGE_FAILED);
const reload = (page: Page) =>
  page.getByRole("button", { name: "Reload page", exact: true });

test("Confirm Home that can't load says so under its title with the menu still there, and Reload page loads it", async ({
  page,
  context,
}, testInfo) => {
  await signInMember(context, {});
  // A column, not a table: HQ's frame reads everything else Home reads outside
  // its boxes, other columns of the terms included, and would fail with it.
  // Only Home's own body reads a term's name.
  await withoutColumn("terms", "name", async () => {
    await page.goto("/");
    await expect(failed(page)).toBeVisible();
    await expect(title(page, "Home")).toBeVisible();
    await expect(page.getByRole("navigation").first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle(/\S/);
    await checkAccessibility(page);
    await shot(page, testInfo, "home-failed");
  });
  await click(reload(page));
  await expect(failed(page)).toHaveCount(0);
  await expect(title(page, "Home")).toBeVisible();
});

test("Confirm a Settings page that can't load says so inside Settings, which keeps its title and its other pages", async ({
  page,
  context,
}, testInfo) => {
  await signInMember(context, {});
  // Only the page itself reads what a member chose to be notified about.
  await without("notification_choices", async () => {
    await page.goto("/settings/notifications");
    await expect(failed(page)).toBeVisible();
    await expect(reload(page)).toBeVisible();
    // On phones the frame has the page's name and no list beside it.
    const phone = isPhone(page);
    await expect(
      title(page, phone ? "Notifications" : "Settings"),
    ).toBeVisible();
    if (!phone)
      await expect(
        page
          .getByRole("navigation", { name: "Settings", exact: true })
          .getByRole("link", { name: "Privacy" }),
      ).toBeVisible();
    await shot(page, testInfo, "settings-failed");
  });
});

test("Confirm a system page that can't load says so with the system menu still there", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await without("unrecorded_files", async () => {
      await page.goto("/system/files");
      await expect(failed(page)).toBeVisible();
      // A page below a top-level one doesn't keep its own title, since that
      // may be what failed.
      await expect(title(page, "Something went wrong")).toBeVisible();
      await expect(page.getByRole("navigation").first()).toBeVisible();
      await shot(page, testInfo, "system-files-failed");
    });
  });
});

test("Confirm the System page shows its other boxes when the backups can't be read", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await asSystemAdmin(page, async () => {
    await without("backups", async () => {
      await page.goto("/system");
      // There is no Backups box: a backup that can't be read is a problem
      // line with no link, since there is nowhere to fix it.
      await expect(page.locator("section#backups")).toHaveCount(0);
      await expect(
        page.getByText("Couldn't read the last backup", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(
          "The app's database didn't answer. The rest of this page still works.",
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Couldn't read the last backup" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("meter", { name: /Emails sent today/ }),
      ).toBeVisible();
      await expect(failed(page)).toHaveCount(0);
      await shot(page, testInfo, "backups-unreadable");
    });
  });
});

test("Confirm when HQ's frame itself can't load, a plain page with a title and a language offers Reload the page, which opens the page once the app is back", async ({
  page,
  context,
}, testInfo) => {
  await signInMember(context, {});
  await without("chapter_settings", async () => {
    await page.goto("/announcements");
    await expect(title(page, "Something went wrong")).toBeVisible();
    await expect(page).toHaveTitle("Something went wrong");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByText(
        "Reload the page to try again. If it keeps happening, tell an officer.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await checkAccessibility(page);
    await shot(page, testInfo, "app-failed");
  });
  await click(
    page.getByRole("button", { name: "Reload the page", exact: true }),
  );
  await expect(title(page, "Announcements")).toBeVisible();
});
