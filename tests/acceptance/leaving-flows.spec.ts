import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officer } from "./closing-helpers";
import { back, expectNoDialog } from "./discard-helpers";
import { grantOnly } from "./invitations-helpers";
import {
  atPath,
  expectLeaveQuestion,
  followLinkAway,
  keepEditing,
  leave,
} from "./leaving-helpers";
import { TABLE } from "./officer-table-helpers";
import { chooseFile, csv, csvFile, main, next } from "./people-import-helpers";
import {
  NEW,
  SAVED_URL,
  closePanels,
  columnHeader,
  openSettings,
  savedReport,
} from "./report-builder-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";

// Leaving the pages that work on a chosen file or set a report up: updating
// members and the report builder. Leaving an import is checked with the rest of
// the import.

needsDatabase();

const UPDATE = "/members/update";
const CUSTOM = "/reports/custom";

async function expectAsksByLinkAndKeeps(page: Page, path: string) {
  await followLinkAway(page);
  await keepEditing(page);
  await atPath(page, path);
}

async function expectFreeToGo(page: Page) {
  expect(await asksBeforeLeaving(page)).toBe(false);
  const target = await followLinkAway(page);
  await atPath(page, target);
  await expectNoDialog(page);
}

test("Confirm leaving a member update with a file chosen asks by a menu link or Back off its first step, never between its steps, and not once updated", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "An officer's update; one width shows it.");
  test.slow();
  const member = await makeMember({ lastName: `Leftover${tag()}` });
  const updater = await makeMember({
    lastName: `Leaver${tag()}`,
    signIn: true,
  });
  await grantOnly(updater.id, "manage-the-roster");
  const fileName = `leaving-${tag()}.csv`;
  const file = csvFile(
    csv([
      ["App ID", "Phone"],
      [member.id, "+1 (619) 555-0144"],
    ]),
    fileName,
  );
  await signIn(context, updater.email);
  await page.goto(TABLE);
  const expectAt = async (step: number, title: string) => {
    await expect(page.getByText(`Step ${step} of 3`)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: title, level: 1 }),
    ).toBeVisible();
    await expectNoDialog(page);
  };
  const openByLink = async () => {
    await click(control(main(page), /^Import$/));
    await atPath(page, UPDATE);
    await expectAt(1, "Choose a file");
  };

  await openByLink();
  await chooseFile(page, file);
  await expect(main(page).getByText(fileName)).toBeVisible();
  await expectAsksByLinkAndKeeps(page, UPDATE);
  await back(page);
  await keepEditing(page);
  await atPath(page, UPDATE);

  await next(page, "Check changes");
  await expectAt(2, "Check changes");
  await next(page, "Back");
  await expectAt(1, "Choose a file");
  await next(page, "Check changes");
  await expectAt(2, "Check changes");
  await back(page);
  await expectAt(1, "Choose a file");

  await back(page);
  await leave(page);
  await atPath(page, TABLE);

  await openByLink();
  await expect(main(page).getByText(fileName)).toHaveCount(0);
  await chooseFile(page, file);
  await next(page, "Check changes");
  await expectAt(2, "Check changes");
  await next(page, "Update 1 member");
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Update 1 member" }),
  );
  await expect(main(page).getByText("1 member updated")).toBeVisible();
  await expectFreeToGo(page);
});

/** Ticks or unticks one of a report's columns, whichever changes it. */
async function toggleColumn(page: Page, name: string) {
  if (isPhone(page)) await openSettings(page);
  else await click(page.getByRole("button", { name: /^Columns/ }));
  const box = page
    .getByRole("dialog")
    .getByRole("checkbox", { name, exact: true });
  const was = await box.isChecked();
  await click(box);
  await expect(box).toBeChecked({ checked: !was });
  await closePanels(page);
}

test("Confirm leaving a new report with a column changed asks by a menu link or Back, and doesn't once it's saved, after Back either", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's table; one width shows it.");
  const t = tag();
  const viewer = await officer(`Builder${t}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(CUSTOM);
  await click(control(page, "New report"));
  await atPath(page, NEW);
  await expect(columnHeader(page, "Name")).toBeVisible();
  expect(await asksBeforeLeaving(page)).toBe(false);

  await toggleColumn(page, "Phone");
  await expect(columnHeader(page, "Phone")).toBeVisible();
  await expectAsksByLinkAndKeeps(page, NEW);
  await back(page);
  await expectLeaveQuestion(page);
  await shot(page, testInfo, "leave-a-report");
  await keepEditing(page);
  await atPath(page, NEW);
  await expect(columnHeader(page, "Phone")).toBeVisible();

  await click(page.getByRole("button", { name: "Save", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Save report" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(`Leaving ${t}`);
  await click(dialog.getByRole("button", { name: "Save report" }));
  await expect(page).toHaveURL(SAVED_URL);
  await expect(
    page.getByRole("heading", { name: `Leaving ${t}` }),
  ).toBeVisible();
  await expectNoDialog(page);
  await expect.poll(() => asksBeforeLeaving(page)).toBe(false);
  const address = page.url();

  await back(page);
  await atPath(page, NEW);
  await expect(columnHeader(page, "Phone")).toBeVisible();
  expect(await asksBeforeLeaving(page)).toBe(false);
  await back(page);
  await atPath(page, CUSTOM);
  await expectNoDialog(page);

  // Saved, and its owner may change it, so a change to it is asked about.
  await page.goto(address);
  await expect(columnHeader(page, "Phone")).toBeVisible();
  await toggleColumn(page, "Phone");
  await expectAsksByLinkAndKeeps(page, new URL(address).pathname);
});

test("Confirm leaving a ready-made report or someone else's shared one with its columns changed never asks", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "An officer's table; one width shows it.");
  const t = tag();
  const saver = await officer(`Sharer${t}`, "view-reports");
  const viewer = await officer(`Looker${t}`, "view-reports");
  const name = `Shared ${t}`;
  await savedReport(saver, { name, search: `Sharer${t}`, shared: true });
  await signIn(context, viewer.email);
  /** Opens one from the list, changes its columns and leaves by a menu link. */
  const lookAround = async (link: string | RegExp, address: RegExp) => {
    await page.goto(CUSTOM);
    await click(main(page).getByRole("link", { name: link }));
    await expect(page).toHaveURL(address);
    await expect(columnHeader(page, "Name")).toBeVisible();
    await toggleColumn(page, "Phone");
    await expectFreeToGo(page);
  };

  await test.step("a ready-made report", () =>
    lookAround(/^Member details/, /\/reports\/new\?ready=/));
  await test.step("someone else's shared report", () =>
    lookAround(name, SAVED_URL));
});
