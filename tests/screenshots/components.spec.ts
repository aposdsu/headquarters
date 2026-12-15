import { test, expect } from "./test";

// One picture per example on /test/components, in light and dark mode at
// phone width (playwright.screenshots.config.ts), and wider where a part only
// shows there. Add one for each example.

test("fixture example", async ({ page }) => {
  await page.goto("/test/components");
  await expect(page.getByTestId("fixture")).toHaveScreenshot("fixture.png");
});

for (const id of ["requirement-labels", "color-field", "duration-field"]) {
  test(`requirements: ${id}`, async ({ page }) => {
    await page.goto("/test/components");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

test("signed-in shell: app bar and tab bar", async ({ page }) => {
  await page.goto("/test/components/shell");
  await expect(page).toHaveScreenshot("shell.png");
});

test("signed-in shell: menu drawer", async ({ page }) => {
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("dialog")).toHaveScreenshot("shell-menu.png");
});

test("signed-in shell: account menu", async ({ page }) => {
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Avery Lin" }).click();
  await expect(page.getByRole("menu")).toHaveScreenshot(
    "shell-account-menu.png",
  );
});

test("signed-in shell: tablet rail", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await page.goto("/test/components/shell");
  await expect(page).toHaveScreenshot("shell-tablet.png");
});

test("signed-in shell: desktop sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/shell");
  await expect(page).toHaveScreenshot("shell-desktop.png");
});

test("signed-in shell: collapsed desktop sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page).toHaveScreenshot("shell-desktop-collapsed.png");
});

for (const part of [
  "avatars",
  "labels",
  "segmented",
  "tabs",
  "member-rows",
  "member-cards",
]) {
  test(`members: ${part}`, async ({ page }) => {
    await page.goto("/test/components/members");
    await expect(page.getByTestId(part)).toHaveScreenshot(
      `members-${part}.png`,
    );
  });
}

// Google connection (#40): the settings group in its states, and the admins'
// warning banner.
const GOOGLE = "/test/components/settings?group=google";

test("google connection: disconnected sending account", async ({ page }) => {
  await page.goto(GOOGLE);
  await expect(page).toHaveScreenshot("google-connection-broken.png");
});

test("google connection: never connected", async ({ page }) => {
  await page.goto(`${GOOGLE}&state=never`);
  await expect(page).toHaveScreenshot("google-connection-never.png");
});

test("google connection: wrong account signed in", async ({ page }) => {
  await page.goto(`${GOOGLE}&state=connected&came=wrong-account`);
  await expect(page).toHaveScreenshot("google-connection-wrong-account.png");
});

test("google connection: tablet", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await page.goto(GOOGLE);
  await expect(page).toHaveScreenshot("google-connection-tablet.png");
});

test("google connection: desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(GOOGLE);
  await expect(page).toHaveScreenshot("google-connection-desktop.png");
});

test("admins' Google warning banner: phone", async ({ page }) => {
  await page.goto("/test/components/settings?group=warning");
  await expect(page).toHaveScreenshot("google-warning.png");
});

test("admins' Google warning banner: desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/settings?group=warning");
  await expect(page).toHaveScreenshot("google-warning-desktop.png");
});

test("sign-in screen", async ({ page }) => {
  await page.goto("/test/components/sign-in");
  await expect(page.getByTestId("sign-in-screen")).toHaveScreenshot(
    "sign-in-screen.png",
  );
});

test("text field: plain, hint, label link and error", async ({ page }) => {
  await page.goto("/test/components/sign-in");
  await expect(page.getByTestId("input-field")).toHaveScreenshot(
    "input-field.png",
  );
});

test("flash: success and danger", async ({ page }) => {
  await page.goto("/test/components/sign-in");
  await expect(page.getByTestId("flashes")).toHaveScreenshot("flashes.png");
});
