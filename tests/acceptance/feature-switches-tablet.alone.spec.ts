// The Feature switches list at a tablet's width (820px), between a phone's and a
// computer's. The column beside the list needs a computer's width, so here
// pressing a feature opens its own page, as on a phone. These change the
// switches' stored rows, which the whole chapter shares, so this file runs apart
// from all other specs. It runs once, at the width set below, whatever the
// project's own.
import { expect } from "../support/test";
import {
  box,
  expectSwitchPage,
  labelOf,
  openFeature,
  radio,
  saveButton,
  seedStates,
  signInSwitchAdmin,
  test,
} from "./feature-switches-page-helpers";
import { click, shot } from "./shell-helpers";

const LIST = "/system/feature-switches";
const AUDIT = labelOf("audit-log");

test.use({ viewport: { width: 820, height: 1180 } });

test("Confirm on a tablet the column beside the list isn't shown and pressing a feature opens its own page", async ({
  page,
  context,
}, testInfo) => {
  await seedStates((name) =>
    ["audit-log", "notifications", "roster"].includes(name)
      ? "off"
      : "everyone",
  );
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  expect(page.viewportSize()?.width).toBe(820);
  await expectSwitchPage(page, "Feature switches");
  await expect(box(page, "Choose a feature")).toHaveCount(0);

  await openFeature(page, AUDIT);
  await expect(page).toHaveURL(/\/system\/feature-switches\/audit-log$/);
  await expectSwitchPage(page, AUDIT);
  await expect(box(page, "History")).toBeVisible();
  await click(radio(page, "Everyone"));
  await expect(saveButton(page)).toBeVisible();
  await shot(page, testInfo, "tablet-feature-own-page");
});
