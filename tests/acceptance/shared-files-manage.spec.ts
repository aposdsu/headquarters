import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, needsDatabase, shot, isPhone } from "./shell-helpers";
import {
  MAIN,
  driveFileNow,
  driveWrites,
  entries,
  expectListDrawnAtOnce,
  fileInAddress,
  makeMember,
  makeOfficer,
  nameOfFile,
  notificationsNaming,
  opener,
  openedByAClick,
  previewOf,
  searchBox,
  seedFile,
  showView,
  slugOfFile,
  stillListed,
  stubGoogleTabs,
  tag,
} from "./shared-files-helpers";
import { sidewaysScroll } from "./layout-helpers";

// Renaming and removing a shared file, from the "…" on its row and tile on Manage
// shared files (/files/manage) and from the "…" in its preview. Nothing here changes
// anything in Drive: the test checks the fake Drive's own record and the writes it
// received. What the screens must show is in shared-files-helpers.ts; the dialogs'
// words are the ones the design gives ("Rename file", "Name in APO App", "Name in
// Drive: ...", "Remove <name>?", "Remove file").
//
// Manage shared files lists the files the way Shared files does, so the same search
// field finds a test's own files by their tag.

needsDatabase();

const DAY = 86_400_000;
const ELLIPSIS = "…";

/** The confirmation or form dialog that just opened (a dialog or an alert dialog). */
const dialogs = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

const moreFor = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name: `More for ${name}`, exact: true });

/** Opens Manage shared files narrowed to the test's own files. */
async function openManage(page: Page, mark: string, count: number) {
  await page.goto("/files/manage");
  await searchBox(page).fill(mark);
  await expect(entries(page, mark)).toHaveCount(count);
}

/** The "…" menu of a file's row, opened, and its items' names in order. */
async function openRowMenu(page: Page, name: string) {
  await click(moreFor(entries(page, name), name));
  const menu = page.getByRole("menu").filter({ visible: true }).last();
  await expect(menu).toBeVisible();
  return menu;
}

const itemNames = async (menu: Locator) =>
  (await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.trim());

async function officerIn(context: Parameters<typeof signIn>[0], mark: string) {
  const officer = await makeOfficer(`Officer${mark}`);
  await signIn(context, officer.email);
  return officer;
}

// ---- who gets the "…" ---------------------------------------------------------------

test("Confirm each file's row and tile on Manage shared files has a More for <name> button whose menu holds Move to…, Rename…, Star for everyone and Remove…, and Shared files has none, for an officer or anyone else", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const doc = await seedFile({
    name: `Rush week schedule ${t}`,
    addedBy: officer.id,
  });
  await openManage(page, t, 1);

  const menu = await openRowMenu(page, doc.name);
  expect(await itemNames(menu)).toEqual([
    `Move to${ELLIPSIS}`,
    `Rename${ELLIPSIS}`,
    "Star for everyone",
    `Remove${ELLIPSIS}`,
  ]);
  await shot(page, testInfo, "file-menu");
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // The list every member reads has no "…": nothing in it changes a file, even for
  // an officer who could. (Before the tiles below: the choice of List or Large icons
  // is the member's, kept for both pages.)
  await page.goto("/files");
  await searchBox(page).fill(t);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(
    MAIN(page).getByRole("button", { name: /^More for/ }),
  ).toHaveCount(0);
  await expect(opener(page, doc.name)).toBeVisible();

  // Tiles on Manage shared files have the same button and menu.
  await openManage(page, t, 1);
  await showView(page, "icons");
  const tile = entries(page, doc.name, "icons");
  await click(moreFor(tile, doc.name));
  await expect(
    page.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Confirm a member without 'manage shared files' has no More for button on Shared files and a refused rename or removal changes nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({ name: `Handbook ${t}`, addedBy: adder.id });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);
  await page.goto("/files");
  await searchBox(page).fill(t);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^More for/ })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add file", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("menuitem", { name: /Rename|Remove/ }),
  ).toHaveCount(0);
  expect(await stillListed(doc.id)).toBe(true);
});

// ---- before the page's scripts run ---------------------------------------------------

test("Confirm Manage shared files is drawn for the screen's width before the page's scripts run, and running them changes neither what the list says nor its height", async ({
  context,
}) => {
  await expectListDrawnAtOnce(context, "/files/manage");
});

// ---- renaming ----------------------------------------------------------------------------

test("Confirm Rename… opens Rename file with Name in APO App focused and selected and the name in Drive under it, an empty name says Give the file a name., Cancel changes nothing, and Save shows Renamed. with the new name in the list", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const title = `Rush_schedule_FINAL_v3 ${t}`;
  const doc = await seedFile({
    name: `Rush week schedule ${t}`,
    title,
    addedBy: officer.id,
    addedAt: new Date(Date.now() - 2 * DAY),
  });
  const other = await seedFile({
    name: `Handbook ${t}`,
    addedBy: officer.id,
    addedAt: new Date(Date.now() - DAY),
  });
  await openManage(page, t, 2);

  const menu = await openRowMenu(page, doc.name);
  await click(menu.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }));
  const dialog = page.getByRole("dialog", { name: "Rename file" });
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole("textbox", { name: "Name in APO App" });
  await expect(field).toHaveValue(doc.name);
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
      el.value.length,
    ]),
    "its text is selected",
  ).toEqual([0, doc.name.length, doc.name.length]);
  await expect(dialog.getByText(`Name in Drive: ${title}`)).toBeVisible();
  await shot(page, testInfo, "rename-file");
  await checkAccessibility(page);

  // An empty name is not saved.
  await field.fill("");
  await click(dialog.getByRole("button", { name: "Save", exact: true }));
  await expect(dialog.getByText("Give the file a name.")).toBeVisible();
  await expect(dialog).toBeVisible();
  await shot(page, testInfo, "rename-file-empty");
  await checkAccessibility(page);

  // Cancel changes nothing.
  await field.fill("Something else");
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(entries(page, doc.name)).toHaveCount(1);
  await expect(entries(page, "Something else")).toHaveCount(0);

  // Save.
  const newName = `Spring rush schedule ${t}`;
  const again = await openRowMenu(page, doc.name);
  await click(again.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }));
  const second = page.getByRole("dialog", { name: "Rename file" });
  await second.getByRole("textbox", { name: "Name in APO App" }).fill(newName);
  await click(second.getByRole("button", { name: "Save", exact: true }));
  await expect(page.getByText("Renamed.", { exact: true })).toBeVisible();
  await expect(second).toBeHidden();
  await expect(entries(page, newName)).toHaveCount(1);
  await expect(entries(page, doc.name)).toHaveCount(0);
  await expect(entries(page, other.name)).toHaveCount(1);
  await shot(page, testInfo, "renamed");

  // Only its name in the app changed: Drive, its address and the other file didn't.
  // (Read once the table has the new name, so nothing is read before the save.)
  await expect.poll(() => nameOfFile(doc.id)).toBe(newName);
  const inDrive = await driveFileNow(doc.driveId!);
  expect(inDrive?.name).toBe(title);
  expect(
    await driveWrites(doc.driveId!),
    "nothing was written to Drive",
  ).toEqual([]);
  expect(await slugOfFile(doc.id)).toBe(doc.slug);
  await page.reload();
  await expect(entries(page, newName)).toHaveCount(1);
  // A link shared before the rename still opens the file, now with its new name.
  await page.goto(`/files?file=${doc.slug}`);
  await expect(previewOf(page)).toBeVisible();
  expect(fileInAddress(page)).toBe(doc.slug);
});

test("Confirm renaming a link keeps its address and the page it opens, and its preview carries the new name", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const linked = await seedFile({
    name: `Food drive ${t}`,
    addedBy: officer.id,
    kind: "page",
  });
  await openManage(page, t, 1);
  const menu = await openRowMenu(page, linked.name);
  await click(menu.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }));
  const dialog = page.getByRole("dialog", { name: "Rename file" });
  const newName = `Food drive wrap-up ${t}`;
  await dialog.getByRole("textbox", { name: "Name in APO App" }).fill(newName);
  await click(dialog.getByRole("button", { name: "Save", exact: true }));
  await expect(page.getByText("Renamed.", { exact: true })).toBeVisible();
  await expect(entries(page, newName)).toHaveCount(1);
  await page.reload();
  await expect(entries(page, newName)).toHaveCount(1);

  // The same link to the same page, at the same address.
  await page.goto(`/files?file=${linked.slug}`);
  const preview = previewOf(page);
  await expect(preview).toBeVisible();
  await expect(
    preview.getByRole("link", { name: /opens in a new tab/ }).first(),
  ).toHaveAttribute("href", linked.url);
  expect(await slugOfFile(linked.id)).toBe(linked.slug);
});

// ---- removing ------------------------------------------------------------------------------

test("Confirm Remove… asks Remove <name>? with what happens to the Drive file, Cancel keeps it, and Remove file shows Removed from the list. and takes it out of the list without touching Drive or telling anyone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  // Someone who would be told.
  await makeMember({ lastName: `Member${t}` });
  const doc = await seedFile({
    name: `Rush week schedule ${t}`,
    addedBy: officer.id,
  });
  const keep = await seedFile({ name: `Handbook ${t}`, addedBy: officer.id });
  await openManage(page, t, 2);

  const menu = await openRowMenu(page, doc.name);
  await click(menu.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }));
  const confirm = dialogs(page).filter({ hasText: `Remove ${doc.name}?` });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    "It stays in Google Drive, where anyone with its link can still open it.",
  );
  await expect(confirm).not.toContainText("Members won't see it");
  await expect(confirm).not.toContainText("The page or file it links to");
  await shot(page, testInfo, "remove-file");
  await checkAccessibility(page);

  // Cancel keeps it.
  await click(confirm.getByRole("button", { name: "Cancel", exact: true }));
  await expect(confirm).toBeHidden();
  await expect(entries(page, doc.name)).toHaveCount(1);
  expect(await stillListed(doc.id)).toBe(true);

  // Remove file.
  const again = await openRowMenu(page, doc.name);
  await click(again.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }));
  const second = dialogs(page).filter({ hasText: `Remove ${doc.name}?` });
  await click(second.getByRole("button", { name: "Remove file", exact: true }));
  await expect(
    page.getByText("Removed from the list.", { exact: true }),
  ).toBeVisible();
  await expect(second).toBeHidden();
  await expect(entries(page, doc.name)).toHaveCount(0);
  await expect(entries(page, keep.name)).toHaveCount(1);
  await shot(page, testInfo, "removed");

  await expect.poll(() => stillListed(doc.id)).toBe(false);
  expect(await stillListed(keep.id)).toBe(true);
  const inDrive = await driveFileNow(doc.driveId!);
  expect(inDrive, "the file is still in Drive").not.toBeNull();
  expect(inDrive?.trashed).toBe(false);
  expect(
    await driveWrites(doc.driveId!),
    "nothing was written to Drive",
  ).toEqual([]);
  // Every name here carries the tag, so anything said about them would too.
  expect(await notificationsNaming(t), "Nobody is notified.").toBe(0);

  // The address of a file that's gone opens nothing.
  await page.goto(`/files?file=${doc.slug}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(MAIN(page)).toBeVisible();
});

test("Confirm removing a link from outside Drive says the page or file it links to isn't changed, and removing a file that no longer opens works the same", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const link = await seedFile({
    name: `Canva flyer ${t}`,
    addedBy: officer.id,
    kind: "page",
    site: "canva.com",
  });
  const gone = await seedFile({
    name: `Gone ${t}`,
    addedBy: officer.id,
    kind: "doc",
    unavailable: true,
  });
  await openManage(page, t, 2);

  const menu = await openRowMenu(page, link.name);
  await click(menu.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }));
  const confirm = dialogs(page).filter({ hasText: `Remove ${link.name}?` });
  await expect(confirm).toContainText(
    "The page or file it links to isn't changed.",
  );
  await expect(confirm).not.toContainText("Members won't see it");
  await expect(confirm).not.toContainText("Google Drive");
  await checkAccessibility(page);
  await click(
    confirm.getByRole("button", { name: "Remove file", exact: true }),
  );
  await expect(
    page.getByText("Removed from the list.", { exact: true }),
  ).toBeVisible();
  // The dialog closing is what comes after the removal; while it is open the page
  // behind it is hidden from the accessibility tree and no row can be found.
  await expect(confirm).toBeHidden();
  await expect(entries(page, link.name)).toHaveCount(0);
  await expect(entries(page, gone.name)).toHaveCount(1);
  await expect.poll(() => stillListed(link.id)).toBe(false);

  // The first toast may still be showing, so the second removal is told by the
  // dialog closing and by the list, not by the toast's words.
  const second = await openRowMenu(page, gone.name);
  await click(second.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }));
  const again = dialogs(page).filter({ hasText: `Remove ${gone.name}?` });
  await click(again.getByRole("button", { name: "Remove file", exact: true }));
  await expect(again).toBeHidden();
  await expect(
    MAIN(page).getByText(`No files match "${t}".`),
    "the search that found both files finds nothing now",
  ).toBeVisible();
  await expect(entries(page, t)).toHaveCount(0);
  await expect.poll(() => stillListed(gone.id)).toBe(false);
});

// ---- files that no longer open ---------------------------------------------------------------

test("Confirm on Manage shared files a file that no longer opens says why and what to do, a Drive file and a link in their own words, and its menu starts with the way to open it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const drive = await seedFile({
    name: `Gone doc ${t}`,
    addedBy: officer.id,
    kind: "doc",
    unavailable: true,
  });
  const link = await seedFile({
    name: `Gone page ${t}`,
    addedBy: officer.id,
    kind: "page",
    unavailable: true,
  });
  await openManage(page, t, 2);

  const driveRow = entries(page, drive.name);
  await expect(driveRow).toContainText("No longer available");
  await expect(driveRow).toContainText(
    "Google can't open it anymore. Fix its sharing in Drive, or remove it.",
  );
  const linkRow = entries(page, link.name);
  await expect(linkRow).toContainText("No longer available");
  await expect(linkRow).toContainText(
    "The link doesn't open anymore. Ask its owner to share it again, or remove it.",
  );
  await expect(opener(page, drive.name)).toHaveCount(0);
  await shot(page, testInfo, "manage-unavailable");
  await checkAccessibility(page);

  const driveMenu = await openRowMenu(page, drive.name);
  expect(await itemNames(driveMenu)).toEqual([
    "Open in Google Drive",
    `Move to${ELLIPSIS}`,
    `Rename${ELLIPSIS}`,
    "Star for everyone",
    `Remove${ELLIPSIS}`,
  ]);
  // It opens the file where it lives, in a new tab, for an owner who can still reach it.
  await stubGoogleTabs(context);
  const [tab] = await Promise.all([
    context.waitForEvent("page", openedByAClick),
    click(driveMenu.getByRole("menuitem", { name: "Open in Google Drive" })),
  ]);
  await expect.poll(() => tab.url()).toBe(drive.url);
  await tab.close();

  const linkMenu = await openRowMenu(page, link.name);
  expect((await itemNames(linkMenu))[0]).toBe("Open link");
  await page.keyboard.press("Escape");
});

// ---- from the preview --------------------------------------------------------------------------

test("Confirm the preview of a file on Manage shared files has the More for <name> menu and Shared files' preview has none, and Rename… and Remove… work from it", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const renamed = await seedFile({
    name: `Alpha ${t}`,
    addedBy: officer.id,
    kind: "page",
    addedAt: new Date(Date.now() - 2 * DAY),
  });
  const removed = await seedFile({
    name: `Bravo ${t}`,
    addedBy: officer.id,
    kind: "page",
    addedAt: new Date(Date.now() - DAY),
  });
  // Shared files' preview has no "…".
  await page.goto(`/files?file=${renamed.slug}`);
  const readers = previewOf(page);
  await expect(readers).toBeVisible();
  await expect(moreFor(readers, renamed.name)).toHaveCount(0);

  // Manage shared files' does.
  await page.goto(`/files/manage?file=${renamed.slug}`);
  let preview = previewOf(page);
  await expect(preview).toBeVisible();
  await click(moreFor(preview, renamed.name));
  await click(page.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }));
  const dialog = page.getByRole("dialog", { name: "Rename file" });
  await expect(dialog).toBeVisible();
  const newName = `Alpha renamed ${t}`;
  await dialog.getByRole("textbox", { name: "Name in APO App" }).fill(newName);
  await click(dialog.getByRole("button", { name: "Save", exact: true }));
  await expect(page.getByText("Renamed.", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await openManage(page, t, 2);
  await expect(entries(page, newName)).toHaveCount(1);

  // Removing from a preview leaves the list without it.
  await page.goto(`/files/manage?file=${removed.slug}`);
  preview = previewOf(page);
  await expect(preview).toBeVisible();
  await click(moreFor(preview, removed.name));
  await click(page.getByRole("menuitem", { name: `Remove${ELLIPSIS}` }));
  const confirm = dialogs(page).filter({ hasText: `Remove ${removed.name}?` });
  await expect(confirm).toBeVisible();
  await click(
    confirm.getByRole("button", { name: "Remove file", exact: true }),
  );
  await expect(
    page.getByText("Removed from the list.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(fileInAddress(page), "its preview is closed").toBeNull();
  await searchBox(page).fill(t);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(entries(page, removed.name)).toHaveCount(0);
  await expect.poll(() => stillListed(removed.id)).toBe(false);
  expect(await stillListed(renamed.id)).toBe(true);
});

test("Confirm Manage shared files as a table scrolls inside its box, never the whole page, on a narrow desktop", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const officer = await makeOfficer(
    `Featherstonehaughvanderbiltworthington ${t}`,
  );
  await seedFile({
    name: `Featherstonehaughvanderbiltworthington rush week schedule ${t}`,
    addedBy: officer.id,
    kind: "doc",
  });
  await signIn(context, officer.email);
  // The list is a table only from this width; narrower ones draw rows.
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/files/manage");
  await expect(page.getByRole("table")).toContainText(t);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "manage-shared-files-table");
});
