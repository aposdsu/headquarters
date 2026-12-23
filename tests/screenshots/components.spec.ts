import type { Page } from "@playwright/test";
import { test, expect } from "./test";

// One picture per example on /test/components, in light and dark mode at
// phone width (playwright.screenshots.config.ts), and wider where a part only
// shows there. Add one for each example.

test("fixture example", async ({ page }) => {
  await page.goto("/test/components");
  await expect(page.getByTestId("fixture")).toHaveScreenshot("fixture.png");
});

for (const id of [
  "requirement-labels",
  "color-field",
  "duration-field",
  "adjusted-marker",
  "progress-rows",
]) {
  test(`requirements: ${id}`, async ({ page }) => {
    await page.goto("/test/components");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

for (const id of [
  "page-title-testing",
  "page-title-plain",
  "waits-for-switch",
]) {
  test(`feature switches: ${id}`, async ({ page }) => {
    await page.goto("/test/components");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

for (const id of [
  "check-in-fields",
  "check-in-fields-error",
  "check-in-fields-typed",
  "email-addresses",
  "location-field",
  "minutes",
  "rich-text-editor",
  "rich-text-editor-empty",
]) {
  test(`events: ${id}`, async ({ page }) => {
    await page.goto("/test/components/events");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

test("money: money field", async ({ page }) => {
  await page.goto("/test/components/money");
  await expect(page.getByTestId("money-field")).toHaveScreenshot(
    "money-field.png",
  );
});

test("money: budgets", async ({ page }) => {
  await page.goto("/test/components/money");
  await expect(page.getByTestId("budgets")).toHaveScreenshot("budgets.png");
});

for (const id of ["store-items", "store-your-orders"]) {
  test(`store: ${id}`, async ({ page }) => {
    await page.goto("/test/components/store");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

test("events: time picker's list", async ({ page }) => {
  await page.goto("/test/components/events");
  await page.getByRole("combobox", { name: "Start time" }).click();
  await expect(page.getByTestId("time-picker")).toHaveScreenshot(
    "time-picker.png",
  );
});

test("signed-in shell: app bar and tab bar", async ({ page }) => {
  await page.goto("/test/components/shell");
  await expect(page).toHaveScreenshot("shell.png");
});

test("signed-in shell: menu drawer", async ({ page }) => {
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("dialog")).toHaveScreenshot("shell-menu.png");
});

test("signed-in shell: report a bug", async ({ page }) => {
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Report a bug" }).click();
  await expect(
    page.getByRole("dialog", { name: "Report a bug" }),
  ).toHaveScreenshot("shell-report-bug.png");
});

test("signed-in shell: report a bug keeps its five lines on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/shell");
  await page.getByRole("button", { name: "Report a bug" }).click();
  const field = page.getByRole("textbox", { name: "What went wrong?" });
  expect((await field.boundingBox())!.height).toBeGreaterThan(100);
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

test("notifications: rows in every state", async ({ page }) => {
  // Tall enough for every row, so no bar covers one and nothing scrolls.
  await page.setViewportSize({ width: 390, height: 1300 });
  await page.goto("/test/components/notifications");
  await expect(page.getByTestId("notification-rows")).toHaveScreenshot(
    "notification-rows.png",
  );
});

test("notifications: the settings table at its starting values", async ({
  page,
}) => {
  await page.goto("/test/components/notification-settings");
  await expect(page.getByTestId("notification-choices")).toHaveScreenshot(
    "notification-choices.png",
  );
});

test("notifications: the bell with a badge in the app bar", async ({
  page,
}) => {
  await page.goto("/test/components/notifications");
  await expect(page.getByRole("banner")).toHaveScreenshot("bell-app-bar.png");
});

test("notifications: the bell in the desktop sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/notifications");
  await expect(page.getByRole("navigation", { name: "Menu" })).toHaveScreenshot(
    "bell-sidebar.png",
  );
});

test("notifications: the Filter sheet on a phone", async ({ page }) => {
  await page.goto("/test/components/notifications");
  await page.getByRole("button", { name: /^Filter/ }).click();
  await expect(page.getByRole("dialog")).toHaveScreenshot("filter-sheet.png");
});

test("notifications: the Filter popover on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/notifications");
  await page.getByRole("button", { name: /^Filter/ }).click();
  await expect(page.getByLabel("Filter notifications")).toHaveScreenshot(
    "filter-popover.png",
  );
});
// Announcements: the banner in each tone, one of several from the executive
// board, the pop-up window, and the form's two optional sections.
for (const id of [
  "announcement-banner-tones",
  "announcement-banner-exec-paging",
  "announcement-popup-window",
  "announcement-sections-off",
  "announcement-banner-section",
  "announcement-popup-section",
]) {
  test(`announcements: ${id}`, async ({ page }) => {
    await page.goto("/test/components/announcements");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

for (const part of [
  "avatars",
  "labels",
  "segmented",
  "tabs",
  "member-rows",
  "member-cards",
  "row-checkboxes",
  "cell-editors",
  "table-filters",
  "multi-combobox",
  "table-columns",
  "timeline",
]) {
  test(`members: ${part}`, async ({ page }) => {
    await page.goto("/test/components/members");
    await expect(page.getByTestId(part)).toHaveScreenshot(
      `members-${part}.png`,
    );
  });
}

// The combobox with search, closed and then open under its field.
test("members: combobox with search, open", async ({ page }) => {
  await page.goto("/test/components/members");
  const example = page.getByTestId("multi-combobox");
  await example.getByRole("combobox", { name: "Position" }).click();
  await expect(example).toHaveScreenshot("members-multi-combobox-open.png");
});

// Google connection: the settings group in its states, and the admins'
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

// Sign in with Google, on Settings › Account.
const ACCOUNT = "/test/components/settings?group=account";

test("sign in with Google: not connected", async ({ page }) => {
  await page.goto(ACCOUNT);
  await expect(page).toHaveScreenshot("google-sign-in-never.png");
});

test("sign in with Google: connected", async ({ page }) => {
  await page.goto(`${ACCOUNT}&state=connected`);
  await expect(page).toHaveScreenshot("google-sign-in-connected.png");
});

test("sign in with Google: connected with no password", async ({ page }) => {
  await page.goto(`${ACCOUNT}&state=no-password`);
  await expect(page).toHaveScreenshot("google-sign-in-no-password.png");
});

test("sign in with Google: a different Google account", async ({ page }) => {
  await page.goto(`${ACCOUNT}&came=wrong-address`);
  await expect(page).toHaveScreenshot("google-sign-in-wrong-address.png");
});

test("sign-in email: a change waiting to be confirmed", async ({ page }) => {
  await page.goto(`${ACCOUNT}&state=email-waiting`);
  await expect(page).toHaveScreenshot("email-change-waiting.png");
});

test("sign-in email: an expired link", async ({ page }) => {
  await page.goto(`${ACCOUNT}&came=email-expired`);
  await expect(page).toHaveScreenshot("email-change-expired.png");
});

test("sign in with Google: desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${ACCOUNT}&state=connected`);
  await expect(page).toHaveScreenshot("google-sign-in-desktop.png");
});

// The sign-in page learns from the server whether to show its Google button,
// so each shot pins the answer instead of depending on the switch.
async function signInScreen(page: Page, googleOn: boolean) {
  await page.route("**/api/google-sign-in", (route) =>
    route.fulfill({ json: { on: googleOn } }),
  );
  await page.goto("/test/components/sign-in");
  const screen = page.getByTestId("sign-in-screen");
  if (googleOn)
    await screen.getByRole("button", { name: "Sign in with Google" }).waitFor();
  else await page.waitForLoadState("networkidle");
  return screen;
}

test("sign-in screen", async ({ page }) => {
  await expect(await signInScreen(page, false)).toHaveScreenshot(
    "sign-in-screen.png",
  );
});

test("sign-in screen: with Sign in with Google", async ({ page }) => {
  await expect(await signInScreen(page, true)).toHaveScreenshot(
    "sign-in-screen-google.png",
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

test("groups: member picker with its chosen list", async ({ page }) => {
  await page.goto("/test/components/groups");
  await expect(page.getByTestId("member-picker")).toHaveScreenshot(
    "member-picker.png",
  );
});

test("groups: member picker's results on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/groups");
  await page.getByRole("combobox", { name: "Holders for Treasurer" }).fill("e");
  await expect(page.getByTestId("member-picker")).toHaveScreenshot(
    "member-picker-results.png",
  );
});

test("groups: member picker's sheet on a phone", async ({ page }) => {
  await page.goto("/test/components/groups");
  await page.getByRole("combobox", { name: "Holders for Treasurer" }).click();
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "member-picker-sheet.png",
  );
});

test("groups: choosing one of several kinds, its results on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/groups");
  await page.getByRole("combobox", { name: "Give it to" }).fill("e");
  await expect(page.getByTestId("pick-one")).toHaveScreenshot(
    "pick-one-results.png",
  );
});

test("groups: choosing one, with the choice in the field", async ({ page }) => {
  await page.goto("/test/components/groups");
  await expect(page.getByTestId("pick-one-chosen")).toHaveScreenshot(
    "pick-one-chosen.png",
  );
});

test("groups: what changes box", async ({ page }) => {
  await page.goto("/test/components/groups");
  await expect(page.getByTestId("affected")).toHaveScreenshot("affected.png");
});

// Importing a spreadsheet: the step indicator, the file field and the
// preview's result labels.
for (const part of [
  "step-indicator",
  "file-field-empty",
  "file-field-chosen",
  "file-field-error",
  "import-results",
]) {
  test(`import: ${part}`, async ({ page }) => {
    await page.goto("/test/components/import");
    await expect(page.getByTestId(part)).toHaveScreenshot(`import-${part}.png`);
  });
}

test("checklist: done, next, waiting and optional steps", async ({ page }) => {
  await page.goto("/test/components");
  await expect(page.getByTestId("checklist")).toHaveScreenshot("checklist.png");
});

for (const id of [
  "family-tree-diagram",
  "family-tree-path",
  "family-tree-rows",
  "family-tree-person",
]) {
  test(`family tree: ${id}`, async ({ page }) => {
    await page.goto("/test/components/family-tree");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

for (const id of ["file-rows", "file-upload-rows", "add-file-switch"]) {
  test(`files: ${id}`, async ({ page }) => {
    await page.goto("/test/components/files");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

for (const id of [
  "files-list",
  "files-pictures",
  "files-tiles",
  "files-tiles-manage",
  "files-manage",
  "files-filtered",
  "files-no-match",
  "files-empty",
  "files-empty-manage",
  "files-folders",
  "files-folders-manage",
  "files-folders-tiles",
  "files-folder-empty",
  "files-folder-search",
  "files-starred",
  "files-starred-tiles",
  "files-upload",
  "files-upload-folder",
]) {
  test(`shared files: ${id}`, async ({ page }) => {
    await page.goto("/test/components/shared-files");
    await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`);
  });
}

test("shared files: the list's table on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/shared-files");
  await expect(page.getByTestId("files-list")).toHaveScreenshot(
    "files-list-table.png",
  );
});

test("shared files: Manage shared files' table and the tiles on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/test/components/shared-files");
  await expect(page.getByTestId("files-manage")).toHaveScreenshot(
    "files-manage-table.png",
  );
  await expect(page.getByTestId("files-tiles-manage")).toHaveScreenshot(
    "files-tiles-manage-desktop.png",
  );
  await expect(page.getByTestId("files-folders-manage")).toHaveScreenshot(
    "files-folders-manage-table.png",
  );
  await expect(page.getByTestId("files-starred")).toHaveScreenshot(
    "files-starred-table.png",
  );
});

test("home: its blocks with the term line and Customize", async ({ page }) => {
  await page.goto("/test/components/home");
  await expect(page.getByTestId("home-blocks")).toHaveScreenshot(
    "home-blocks.png",
  );
});

test("home: Customize home", async ({ page }) => {
  await page.goto("/test/components/home");
  await page.getByRole("button", { name: "Customize home" }).click();
  await expect(
    page.getByRole("dialog", { name: "Customize home" }),
  ).toHaveScreenshot("customize-home.png");
});
