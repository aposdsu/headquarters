import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officer } from "./closing-helpers";
import { back, expectNoDialog } from "./discard-helpers";
import { INVITATIONS, grantOnly, makeInviter } from "./invitations-helpers";
import {
  atPath,
  expectLeaveQuestion,
  followLinkAway,
  keepEditing,
  leave,
} from "./leaving-helpers";
import { TABLE } from "./officer-table-helpers";
import {
  IMPORT,
  chooseFile,
  csv,
  csvFile,
  expectStep,
  main,
  next,
} from "./people-import-helpers";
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

// Leaving the pages that work on a chosen file or set a report up: importing
// members, updating them, and the report builder.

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

test("Confirm a member import with a file chosen asks before a menu link or Back off its first step, never between its steps, and not once imported", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const importer = await makeInviter(`Leaver${t}`);
  const fileName = `leaving-${t}.csv`;
  const file = csvFile(
    csv([
      ["Name", "Email"],
      [`Left Behind${t}`, ""],
    ]),
    fileName,
  );
  await signIn(context, importer.email);
  await page.goto(INVITATIONS);
  const openByLink = async () => {
    await click(control(page, /^Import$/).first());
    await atPath(page, IMPORT);
    await expectStep(page, 1, "Choose a file");
  };
  const expectAt = async (step: number, title: string) => {
    await expectStep(page, step, title);
    await expectNoDialog(page);
  };

  await openByLink();
  expect(await asksBeforeLeaving(page)).toBe(false);
  await chooseFile(page, file);
  await expect(main(page).getByText(fileName)).toBeVisible();
  await expectAsksByLinkAndKeeps(page, IMPORT);
  await back(page);
  await keepEditing(page);
  await atPath(page, IMPORT);

  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await next(page, "Back");
  await expectAt(1, "Choose a file");
  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await back(page);
  await expectAt(1, "Choose a file");
  await expect(main(page).getByText(fileName)).toBeVisible();

  await back(page);
  await expectLeaveQuestion(page);
  await shot(page, testInfo, "leave-an-import-by-back");
  await leave(page);
  await atPath(page, INVITATIONS);

  await openByLink();
  await expect(main(page).getByText(fileName)).toHaveCount(0);
  await chooseFile(page, file);
  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await next(page, "Preview import");
  await expectAt(3, "Check the preview");
  await next(page, "Import 1 person");
  await expect(page.getByText("1 person imported")).toBeVisible();
  await expectFreeToGo(page);
});

test("Confirm a member update with a file chosen asks before a menu link or Back off its first step, never between its steps, and not once updated", async ({
  context,
  page,
}) => {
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
      ["HQ ID", "Phone"],
      [member.id, "(619) 555-0144"],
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

test("Confirm a new report with a column changed asks before a menu link or Back, and doesn't once it's saved, after Back either", async ({
  context,
  page,
}, testInfo) => {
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

test("Confirm a ready-made report with its columns changed never asks before leaving", async ({
  context,
  page,
}) => {
  const viewer = await officer(`Looker${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(CUSTOM);
  await click(main(page).getByRole("link", { name: /^Member details/ }));
  await expect(page).toHaveURL(/\/reports\/new\?ready=/);
  await expect(columnHeader(page, "Name")).toBeVisible();

  await toggleColumn(page, "Phone");
  await expectFreeToGo(page);
});

test("Confirm someone else's shared report with its columns changed never asks before leaving", async ({
  context,
  page,
}) => {
  const t = tag();
  const saver = await officer(`Sharer${t}`, "view-reports");
  const other = await officer(`Reader${t}`, "view-reports");
  const name = `Shared ${randomUUID().slice(0, 8)}`;
  await savedReport(saver, { name, search: `Sharer${t}`, shared: true });
  await signIn(context, other.email);
  await page.goto(CUSTOM);
  await click(main(page).getByRole("link", { name }));
  await expect(page).toHaveURL(SAVED_URL);
  await expect(columnHeader(page, "Email")).toBeVisible();

  await toggleColumn(page, "Phone");
  await expectFreeToGo(page);
});
