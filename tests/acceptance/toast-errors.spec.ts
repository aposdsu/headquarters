import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, needsDatabase, SEEDED, shot } from "./shell-helpers";

// Toasts are raised here by copying an email on the profile page: the
// browser's clipboard is replaced with one that refuses or accepts.

needsDatabase();

const ERROR = "Couldn't copy. Select the text instead.";
const SUCCESS = "Copied.";
/** Comfortably longer than the 4 seconds a toast normally lasts. */
const PAST_TOAST_TIME = 6_000;

async function copyEmail(page: Page, { fails }: { fails: boolean }) {
  await page.addInitScript((refuse) => {
    navigator.clipboard.writeText = () =>
      refuse ? Promise.reject(new Error("refused")) : Promise.resolve();
  }, fails);
  await signIn(page.context(), SEEDED.exec);
  await page.goto("/profile");
  await click(page.getByRole("button", { name: "Copy email" }));
  // A pointer resting on a toast pauses its timer.
  await page.mouse.move(0, 0);
}

test("Confirm an error toast is still showing after 4 seconds", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: true });
  await expect(page.getByText(ERROR)).toBeVisible();
  await page.waitForTimeout(PAST_TOAST_TIME);
  await expect(page.getByText(ERROR)).toBeVisible();
  await shot(page, testInfo, "error-toast-still-showing");
});

test("Confirm an error toast goes away when dismissed", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: true });
  await expect(page.getByText(ERROR)).toBeVisible();
  await click(page.getByRole("button", { name: "Dismiss" }));
  // Shorter than the toast's own 4 seconds, so only dismissing passes.
  await expect(page.getByText(ERROR)).toBeHidden({ timeout: 2_000 });
  await shot(page, testInfo, "error-toast-dismissed");
});

test("Confirm a success toast still disappears on its own", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: false });
  await expect(page.getByText(SUCCESS)).toBeVisible();
  await expect(page.getByText(SUCCESS)).toBeHidden({
    timeout: PAST_TOAST_TIME,
  });
  await shot(page, testInfo, "success-toast-gone");
});
