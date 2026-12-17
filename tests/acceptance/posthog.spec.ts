import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { makeMember } from "./notifications-helpers";

// "Record my visits", on Settings, then Privacy (/settings/privacy). That the
// stored setting stops the recording is in posthog.test.ts, since nothing
// records outside the live site. Each test makes its own member.

needsDatabase();

const PAGE = "/settings/privacy";

const record = (page: Page) =>
  page.getByRole("switch", { name: "Record my visits" });

async function stored(email: string) {
  const [account] = await getDb()
    .select({ on: accounts.recordVisits })
    .from(accounts)
    .where(eq(accounts.email, email));
  return account!.on;
}

test("Confirm Record my visits is on to start, and turning it off is saved and can be turned on again", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto(PAGE);

  await expect(record(page)).toBeChecked();
  await expect(page.getByText(/HQ records how members use it/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Privacy notice" }),
  ).toHaveAttribute("href", "/privacy");
  await shot(page, info, "record-my-visits-on");

  await click(record(page));
  await expect(record(page)).not.toBeChecked();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your visits aren.t recorded\./)).toBeVisible();
  await expect.poll(() => stored(m.email)).toBe(false);
  await page.reload();
  await expect(record(page)).not.toBeChecked();
  await shot(page, info, "record-my-visits-off");

  await click(record(page));
  await expect(record(page)).toBeChecked();
  await expect.poll(() => stored(m.email)).toBe(true);
});

test("Confirm Settings opens Privacy, and the phone's list says whether visits are recorded", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/settings");
  const link = page
    .getByRole("main")
    .getByRole("link", { name: /^Privacy(?! notice)/ });
  if (isPhone(page))
    await expect(link).toContainText("Recording your visits is on");
  await click(link);
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));

  await click(record(page));
  await expect.poll(() => stored(m.email)).toBe(false);
  if (isPhone(page)) {
    await page.goto("/settings");
    await expect(link).toContainText("Recording your visits is off");
  }
});
