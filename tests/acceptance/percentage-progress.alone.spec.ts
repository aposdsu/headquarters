import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { removeMeetings, setUpMeetings } from "./percentage-progress-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// The chapter's "so far" view of percentage requirements. It's one setting for
// the whole chapter, so this runs apart from the other specs and puts it back.

needsDatabase();

// A row's left figure is matched from the start of its text: the year and
// all-time line under it says the same words after "This year".
const MAIN = (page: Page) => page.getByRole("main");

const forgetSoFar = () =>
  getDb().$client.query(
    "delete from chapter_settings where name = 'progressSoFar'",
  );

let undo: (() => Promise<unknown>)[] = [];
test.beforeEach(async ({}, testInfo) => {
  const release = await holdChapterSettings(testInfo, "exclusive");
  undo = [release];
  undo.unshift(await keepGeneralSettings());
  undo.unshift(forgetSoFar);
  await forgetSoFar();
});
test.afterEach(async () => {
  await removeMeetings();
  for (const step of undo) await step();
});

async function choose(
  page: Page,
  option: "Including events to come" | "So far",
) {
  const radio = page.getByRole("radio", { name: new RegExp(`^${option}`) });
  await expect(radio).toBeVisible();
  await click(radio);
  await click(
    page
      .locator("form")
      .filter({ has: radio })
      .getByRole("button", { name: "Save changes" }),
  );
  await expect(page.getByText("Saved.", { exact: true }).first()).toBeVisible();
}

test("Confirm with the 'so far' view turned on in chapter settings, progress reads 3 of 4 so far (75%)", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 3, missed: 1, left: 8 });
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/general");
  await expect(
    page.getByRole("heading", { name: "Requirements" }),
  ).toBeVisible();
  await expect(
    page.getByText("How percentage requirements show"),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: /^Including events to come/ }),
  ).toBeChecked();
  await expect(
    page.getByText("Attended 3 of 12, needs 6 of the 8 left."),
  ).toBeVisible();
  await expect(page.getByText("3 of 4 so far (75%).")).toBeVisible();
  await choose(page, "So far");
  await shot(page, testInfo, "settings-percentage-view");

  await page.goto(`/requirements/${s.requirementId}`);
  await expect(
    MAIN(page)
      .getByRole("row")
      .filter({ hasText: s.lastName })
      .getByText("3 of 4 so far (75%)"),
  ).toBeVisible();

  await context.clearCookies();
  await signIn(context, s.member.email);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    const main = MAIN(page);
    await expect(main.getByText("3 of 4 so far (75%)")).toBeVisible();
    await expect(main.getByText("75% required", { exact: true })).toBeVisible();
    await expect(
      main.getByRole("img", { name: "33%, needs 6 of the 8 left" }),
    ).toBeVisible();
    await expect(main.getByText(/^3 of 12 attended/)).toHaveCount(0);
  }
  await shot(page, testInfo, "percentage-progress-so-far");

  // Back to the whole term, and the usual wording returns.
  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/general");
  await choose(page, "Including events to come");
  await context.clearCookies();
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  await expect(MAIN(page).getByText(/^3 of 12 attended/)).toBeVisible();
});
