import type { Page } from "@playwright/test";
import { checkAccessibility, expect } from "../support/test";
import {
  BROKEN_TEXT,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import { setBackups, signInMember, test } from "./system-page-helpers";
import { shot } from "./shell-helpers";

// The System page while HQ's Google accounts are disconnected. A broken account
// puts a warning on every admin's pages, so this runs apart from all other
// specs. The rest of the page is in system-page.spec.ts.

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

test("Confirm disconnected Google accounts show when access ended and what's waiting, with a link for an admin to reconnect", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await queueWaiting("sending", 3);
  await queueWaiting("calendar", 2);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const google = box(page, "Google connection");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    2,
  );
  await expect(google.getByText(BROKEN_TEXT).first()).toBeVisible();
  await expect(
    google.getByText(
      /3 emails, 2 calendar changes · oldest from \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/,
    ),
  ).toBeVisible();
  await expect(
    google.getByRole("link", { name: "Google connection" }),
  ).toHaveAttribute("href", "/settings/chapter/google");
  for (const name of [
    "Sending account disconnected",
    "Calendar account disconnected",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-disconnected");
});
