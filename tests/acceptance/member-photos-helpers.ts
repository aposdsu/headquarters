// Giving a member a profile photo the way a member does, and reading an
// avatar back: the photo is an image inside the avatar circle, the initials
// are the circle's text.
import type { Browser, Locator } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { click } from "./shell-helpers";
import { choosePhoto, cropDialog, makePhoto } from "./profile-photo-helpers";

/** Signs in as the member in a page of its own, adds a photo on Edit profile and saves it. */
export async function givePhoto(
  browser: Browser,
  member: { id: string; email: string },
) {
  const context = await browser.newContext();
  try {
    await signIn(context, member.email);
    const page = await context.newPage();
    await page.goto(`/members/${member.id}/edit`);
    await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 640, 640));
    await click(cropDialog(page).getByRole("button", { name: "Save photo" }));
    await expect(page.getByText("Photo saved.")).toBeVisible();
  } finally {
    await context.close();
  }
}

/** The member's photo inside `scope` shows: an image that has loaded and has size. */
export async function expectPhoto(scope: Locator) {
  const image = scope.locator("img").first();
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
}

/** No photo inside `scope`: the initials show, with no image over them. */
export async function expectInitialsOnly(scope: Locator, initials: string) {
  await expect(scope).toContainText(initials);
  await expect(scope.locator("img")).toHaveCount(0);
}
