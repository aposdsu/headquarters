// Folders in Shared files, on screen: opening one (/files/<folder>), and making,
// moving, renaming and removing folders on Manage shared files
// (/files/manage/<folder>). The rules the actions and queries keep are in
// shared-files-folders.test.ts.
//
// What these tests expect on the screen beyond what shared-files-helpers.ts says:
// - a folder is a listitem (phones) or table row (desktop) holding a link named
//   with the folder's name, and on Manage shared files a "More for <name>" button;
// - a folder's page has the folder's name as its h1, a box headed "In this folder",
//   and a way back link named after its parent (in the page on desktop, in the app
//   bar on phones);
// - "Move to…" opens a dialog named "Move <name>" with a radio group, one radio a
//   folder and one "Shared files", and the buttons "Move here" and "Cancel";
// - on desktop each row on Manage shared files has a grip-vertical handle to drag by.
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import {
  MAIN,
  addButton,
  aheadOfTheRest,
  chooseFilter,
  clearFilters,
  dayWord,
  driveFile,
  driveFileNow,
  driveWrites,
  enterLink,
  entries,
  escapeRegExp,
  expectPassed,
  fileIdNamed,
  fileInAddress,
  folderNamed,
  folderOfFile,
  kindIcon,
  makeMember,
  makeOfficer,
  notificationsNaming,
  openAddLink,
  previewOf,
  searchBox,
  seedFile,
  seedFolder,
  showView,
  stillListed,
  tag,
  removeDatedAhead,
} from "./shared-files-helpers";
import type { Locator, Page } from "@playwright/test";

needsDatabase();

test.afterEach(removeDatedAhead);

const ELLIPSIS = "…";
/** Noon or so on March 14 in the chapter's time zone. */
const MAR_14 = new Date("2026-03-14T20:00:00Z");
const LONG_AGO = new Date("2026-01-05T20:00:00Z");

async function officerIn(context: Parameters<typeof signIn>[0], mark: string) {
  const officer = await makeOfficer(`Folders${mark}`);
  await signIn(context, officer.email);
  return officer;
}

const moreFor = (page: Page, name: string) =>
  entries(page, name).getByRole("button", {
    name: `More for ${name}`,
    exact: true,
  });

/**
 * The link in a folder's row that opens it. A file's row can name the folder too
 * ("In Flyers"), and on phones the whole row is its link, so files' links, which
 * carry `file=` in their address, are left out.
 */
const folderLink = (page: Page, name: string) =>
  entries(page, name)
    .getByRole("link", { name: new RegExp(escapeRegExp(name)) })
    .and(page.locator('a:not([href*="file="])'))
    .first();

/** The way back to the parent: in the page on desktop, in the app bar on phones. */
const wayBack = (page: Page, parent: string) =>
  page
    .getByRole(isPhone(page) ? "banner" : "main")
    .getByRole("link", { name: parent, exact: true })
    .first();

const breadcrumbs = (page: Page) =>
  page.getByRole("navigation", { name: "Where you are in Shared files" });

const title = (page: Page) => page.getByRole("heading", { level: 1 });

/** Chooses an item from a row's "…" menu. */
async function fromMenu(page: Page, name: string, item: string) {
  await click(moreFor(page, name));
  await click(page.getByRole("menuitem", { name: item, exact: true }));
}

const moveDialog = (page: Page, name: string) =>
  page.getByRole("dialog", { name: `Move ${name}` });

const place = (dialog: Locator, name: string) =>
  dialog.getByRole("radio", {
    name: new RegExp(`^${escapeRegExp(name)}`),
  });

const moveHere = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Move here", exact: true });

/** The page scrolls while a dragged item is held this close to the window's top or bottom. */
const EDGE = 48;

/** Which way the page must scroll to bring the target clear of the edges, or null. */
const wayTo = (target: Locator) =>
  target.evaluate((el, edge) => {
    const box = el.getBoundingClientRect();
    const y = box.top + box.height / 2;
    const below =
      document.documentElement.scrollHeight -
      window.innerHeight -
      window.scrollY;
    if (y < edge && window.scrollY > 0) return "up";
    if (y > window.innerHeight - edge && below > 1) return "down";
    return null;
  }, EDGE);

/**
 * Drags a row by its handle and lets go over the target, as a person would: when
 * the target is off the screen, holds near the window's edge until it's there.
 */
async function drag(page: Page, name: string, target: Locator) {
  const handle = kindIcon(entries(page, name), "grip-vertical");
  await handle.hover();
  const from = (await handle.boundingBox())!;
  await page.mouse.down();
  // A first small move is what starts a drag.
  await page.mouse.move(from.x + 20, from.y + 20, { steps: 5 });
  const { width, height } = page.viewportSize()!;
  const way = await wayTo(target);
  if (way) {
    await page.mouse.move(width / 2, way === "up" ? 10 : height - 10, {
      steps: 10,
    });
    await expect
      .poll(() => wayTo(target), {
        message: `${name} held near the edge scrolls the page ${way}`,
        intervals: [50],
        timeout: 20_000,
      })
      .not.toBe(way);
    // Away from the edge the page stops, so the target stays where it is.
    await page.mouse.move(width / 2, height / 2);
  }
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 10,
  });
  await page.mouse.up();
}

test("Confirm a member opens a folder at its own page with the way back naming its parent, folders first and then files, and each folder row shows what's in it and its newest change", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeOfficer(`Maker${t}`);
  const made = { createdBy: adder.id, createdAt: LONG_AGO };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  const flyers = await seedFolder({
    ...made,
    name: `Flyers ${t}`,
    parentId: rush.id,
  });
  const drafts = await seedFolder({
    ...made,
    name: `Drafts ${t}`,
    parentId: flyers.id,
  });
  const empty = await seedFolder({
    ...made,
    name: `Vacant ${t}`,
    parentId: rush.id,
  });
  const doc = await seedFile({
    name: `Agenda ${t}`,
    addedBy: adder.id,
    folderId: rush.id,
    addedAt: LONG_AGO,
    modifiedAt: LONG_AGO,
  });
  await seedFile({
    name: `Poster ${t}`,
    addedBy: adder.id,
    folderId: drafts.id,
    addedAt: LONG_AGO,
    modifiedAt: MAR_14,
  });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);

  await page.goto("/files");
  await expect(folderLink(page, rush.name)).toBeVisible();
  // A file in a folder is in the folder, not in the list above it.
  await expect(entries(page, doc.name)).toHaveCount(0);
  if (isPhone(page)) {
    await expect(entries(page, rush.name)).toContainText(
      "2 folders, 1 file · Updated Mar 14",
    );
  } else {
    await expect(entries(page, rush.name)).toContainText("Folder");
    await expect(entries(page, rush.name)).toContainText(`Maker${t}`);
    await expect(entries(page, rush.name)).toContainText("Mar 14");
  }

  await click(folderLink(page, rush.name));
  await expect(page).toHaveURL(new RegExp(`/files/${rush.slug}(\\?|$)`));
  await expect(title(page)).toHaveText(rush.name);
  await expect(wayBack(page, "Shared files")).toBeVisible();
  await expect(breadcrumbs(page)).toHaveCount(0);
  await expect(
    MAIN(page).getByRole("heading", { name: /^In this folder/ }),
  ).toBeVisible();
  await expect(entries(page, t)).toHaveCount(3);
  const rows = await entries(page, t).allInnerTexts();
  expect(rows[0]).toContain(flyers.name);
  expect(rows[1]).toContain(empty.name);
  expect(rows[2]).toContain(doc.name);
  if (isPhone(page)) {
    await expect(entries(page, flyers.name)).toContainText(
      "1 folder · Updated Mar 14",
    );
    await expect(entries(page, empty.name)).toContainText("Empty");
  }
  // Nothing here changes a folder.
  await expect(
    page.getByRole("button", { name: /^(More for|New folder|Add file)/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "folder-page");
  await checkAccessibility(page);

  await click(folderLink(page, flyers.name));
  await expect(title(page)).toHaveText(flyers.name);
  await expect(wayBack(page, rush.name)).toBeVisible();
  await expect(
    breadcrumbs(page).getByRole("link", { name: "Shared files", exact: true }),
  ).toBeVisible();
  await expect(
    breadcrumbs(page).getByRole("link", { name: rush.name, exact: true }),
  ).toBeVisible();
  await expect(breadcrumbs(page)).toContainText(flyers.name);
  await shot(page, testInfo, "folder-two-down");
  await checkAccessibility(page);
  await click(wayBack(page, rush.name));
  await expect(title(page)).toHaveText(rush.name);

  // Large icons: folders are still first.
  await showView(page, "icons");
  const tiles = entries(page, t, "icons");
  await expect(tiles).toHaveCount(3);
  await expect(tiles.first()).toContainText(flyers.name);
  await click(
    tiles.first().getByRole("link", { name: new RegExp(flyers.name) }),
  );
  await expect(title(page)).toHaveText(flyers.name);

  await page.goto(`/files/${empty.slug}`);
  await expect(
    MAIN(page).getByText("This folder is empty.", { exact: true }),
  ).toBeVisible();
  await page.goto(`/files/manage/${rush.slug}`);
  await expect(
    MAIN(page).getByText("You don't have permission to see this."),
  ).toBeVisible();
  await expect(entries(page, doc.name)).toHaveCount(0);
});

test("Confirm New folder makes a folder at the top level or inside another, shown before the files, and a second of the same name in the same place is refused", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  await seedFile({
    name: `Loose ${t}`,
    addedBy: officer.id,
    addedAt: aheadOfTheRest(),
  });
  const outer = `Rush week ${t}`;
  const inner = `Flyers ${t}`;
  const newFolder = page.getByRole("button", {
    name: "New folder",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "New folder" });
  const field = dialog.getByRole("textbox", { name: "Name" });
  const create = dialog.getByRole("button", {
    name: "Create folder",
    exact: true,
  });

  await page.goto("/files/manage");
  await click(newFolder);
  await expect(field).toBeFocused();
  await expect(dialog.getByText(/^It goes in /)).toHaveCount(0);
  await click(create);
  await expect(dialog.getByText("Give the folder a name.")).toBeVisible();
  await field.fill(outer);
  await click(create);
  await expect(page.getByText("Folder created.")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(folderLink(page, outer)).toBeVisible();
  await expect(entries(page, t)).toHaveCount(2);
  await expect(entries(page, t).first()).toContainText(outer);

  await click(folderLink(page, outer));
  const slug = (await folderNamed(outer))!.slug;
  await expect(page).toHaveURL(new RegExp(`/files/manage/${slug}(\\?|$)`));
  await expect(wayBack(page, "Manage shared files")).toBeVisible();
  await expect(
    MAIN(page).getByText(
      isPhone(page)
        ? "This folder is empty."
        : "This folder is empty. Add a file, or drag one here.",
    ),
  ).toBeVisible();
  await click(newFolder);
  await expect(dialog.getByText(`It goes in ${outer}.`)).toBeVisible();
  await field.fill(inner);
  await checkAccessibility(page);
  await shot(page, testInfo, "new-folder");
  await click(create);
  await expect(dialog).toBeHidden();
  await expect(folderLink(page, inner)).toBeVisible();

  // The same name in the same place, in other capitals, is refused and kept in the field.
  await click(newFolder);
  await field.fill(inner.toUpperCase());
  await click(create);
  await expect(
    dialog.getByText(
      new RegExp(
        `There's already a folder called ${escapeRegExp(inner)} here\\.`,
        "i",
      ),
    ),
  ).toBeVisible();
  await expect(field).toHaveValue(inner.toUpperCase());
  await checkAccessibility(page);
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(entries(page, t)).toHaveCount(1);
});

test("Confirm Move to… moves a file and a folder into another folder or back to the top, never offering the folder itself or one inside it, and closing it over a picked folder asks first", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  const inner = await seedFolder({
    ...made,
    name: `Inner ${t}`,
    parentId: rush.id,
  });
  const books = await seedFolder({ ...made, name: `Books ${t}` });
  const doc = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    addedAt: aheadOfTheRest(),
  });

  await page.goto("/files/manage");
  await fromMenu(page, doc.name, `Move to${ELLIPSIS}`);
  let dialog = moveDialog(page, doc.name);
  await expect(dialog.getByRole("radiogroup")).toBeVisible();
  await expect(place(dialog, "Shared files")).toBeDisabled();
  await expect(dialog.getByText("Here now")).toBeVisible();
  await expect(moveHere(dialog)).toBeDisabled();
  // With no folder picked there's nothing to ask about.
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await fromMenu(page, doc.name, `Move to${ELLIPSIS}`);
  await click(place(dialog, books.name));
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(place(dialog, books.name)).toBeChecked();
  await expect(place(dialog, books.name)).toBeFocused();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await fromMenu(page, doc.name, `Move to${ELLIPSIS}`);
  await expect(moveHere(dialog)).toBeDisabled();
  await click(place(dialog, books.name));
  await checkAccessibility(page);
  await shot(page, testInfo, "move-to");
  await click(moveHere(dialog));
  await expect(
    page.getByText(`Moved ${doc.name} to ${books.name}.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(entries(page, doc.name)).toHaveCount(0);
  await expect.poll(() => folderOfFile(doc.id)).toBe(books.id);

  // Undo puts it back.
  await click(page.getByRole("button", { name: "Undo", exact: true }));
  await expect(entries(page, doc.name)).toHaveCount(1);
  await expect.poll(() => folderOfFile(doc.id)).toBeNull();

  await fromMenu(page, rush.name, `Move to${ELLIPSIS}`);
  dialog = moveDialog(page, rush.name);
  await expect(place(dialog, books.name)).toBeVisible();
  await expect(place(dialog, rush.name)).toHaveCount(0);
  await expect(place(dialog, inner.name)).toHaveCount(0);
  await click(place(dialog, books.name));
  await click(moveHere(dialog));
  await expect(dialog).toBeHidden();
  await expect(entries(page, rush.name)).toHaveCount(0);
  await expect
    .poll(async () => (await folderNamed(rush.name))!.parentId)
    .toBe(books.id);

  // From inside a folder, back up to the top.
  await page.goto(`/files/manage/${books.slug}`);
  await fromMenu(page, rush.name, `Move to${ELLIPSIS}`);
  dialog = moveDialog(page, rush.name);
  await expect(place(dialog, books.name)).toBeDisabled();
  await click(place(dialog, "Shared files"));
  await click(moveHere(dialog));
  await expect(dialog).toBeHidden();
  await expect(entries(page, rush.name)).toHaveCount(0);
  await expect
    .poll(async () => (await folderNamed(rush.name))!.parentId)
    .toBeNull();
  expect(await driveWrites(doc.driveId!)).toEqual([]);
});

test("Confirm on desktop a file or folder dragged by its handle onto a folder or the way back moves there, a folder dropped on itself stays put, and phones have no handle", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  const books = await seedFolder({ ...made, name: `Books ${t}` });
  const doc = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    addedAt: aheadOfTheRest(),
  });
  await page.goto("/files/manage");
  await expect(entries(page, doc.name)).toHaveCount(1);
  if (isPhone(page)) {
    await expect(kindIcon(MAIN(page), "grip-vertical")).toHaveCount(0);
    return;
  }

  await drag(page, rush.name, folderLink(page, rush.name));
  await drag(page, doc.name, folderLink(page, books.name));
  await expect(
    page.getByText(`Moved ${doc.name} to ${books.name}.`),
  ).toBeVisible();
  await expect(entries(page, doc.name)).toHaveCount(0);
  await expect.poll(() => folderOfFile(doc.id)).toBe(books.id);
  // The drop on itself, made first, did nothing.
  expect((await folderNamed(rush.name))!.parentId).toBeNull();
  await expect(title(page)).toHaveText("Manage shared files");
  await shot(page, testInfo, "dragged");

  await drag(page, rush.name, folderLink(page, books.name));
  await expect(entries(page, rush.name)).toHaveCount(0);
  await expect
    .poll(async () => (await folderNamed(rush.name))!.parentId)
    .toBe(books.id);

  await page.goto(`/files/manage/${books.slug}`);
  await drag(page, doc.name, wayBack(page, "Manage shared files"));
  await expect(entries(page, doc.name)).toHaveCount(0);
  await expect.poll(() => folderOfFile(doc.id)).toBeNull();
});

test("Confirm on desktop holding a dragged file or folder near the top or bottom of the window scrolls a long list, so it can be dropped on a folder that was off the screen", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no handle to drag by.");
  const t = tag();
  const officer = await officerIn(context, t);
  const made = { createdBy: officer.id };
  // A folder of the test's own, so nothing else is in the list.
  const shelf = await seedFolder({ ...made, name: `Shelf ${t}` });
  for (let i = 0; i < 30; i++)
    await seedFolder({
      ...made,
      name: `Box${i} ${t}`,
      parentId: shelf.id,
      createdAt: new Date(LONG_AGO.getTime() - i * 60_000),
    });
  // Files come after every folder.
  const doc = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    folderId: shelf.id,
  });
  await page.goto(`/files/manage/${shelf.slug}`);
  await expect(entries(page, t)).toHaveCount(31);
  const order = await entries(page, t).allInnerTexts();
  const nameIn = (row: string) => /Box\d+ \w+/.exec(row)![0];
  const top = nameIn(order[0]!);
  const second = nameIn(order[1]!);
  const bottom = nameIn(order[29]!);

  // Up, from the end of the list to its first folder.
  await entries(page, doc.name).scrollIntoViewIfNeeded();
  await expect(folderLink(page, top)).not.toBeInViewport();
  await drag(page, doc.name, folderLink(page, top));
  await expect(page.getByText(`Moved ${doc.name} to ${top}.`)).toBeVisible();
  await expect(entries(page, doc.name)).toHaveCount(0);
  const topId = (await folderNamed(top))!.id;
  await expect.poll(() => folderOfFile(doc.id)).toBe(topId);

  // Down, from the start of the list to its last folder.
  await entries(page, second).scrollIntoViewIfNeeded();
  await expect(folderLink(page, bottom)).not.toBeInViewport();
  await drag(page, second, folderLink(page, bottom));
  await expect(page.getByText(`Moved ${second} to ${bottom}.`)).toBeVisible();
  await expect(entries(page, second)).toHaveCount(0);
  const bottomId = (await folderNamed(bottom))!.id;
  await expect
    .poll(async () => (await folderNamed(second))!.parentId)
    .toBe(bottomId);
  await shot(page, testInfo, "dragged-down-a-long-list");
});

test("Confirm Rename… and Move to… start afresh each time they open, with no name, error or chosen folder left from before", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const books = await seedFolder({
    name: `Books ${t}`,
    createdBy: officer.id,
  });
  const addedAt = aheadOfTheRest();
  const agenda = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    addedAt,
  });
  const poster = await seedFile({
    name: `Poster ${t}`,
    addedBy: officer.id,
    addedAt,
  });
  await page.goto("/files/manage");

  // A rename that was refused and given up, then another file's.
  const rename = page.getByRole("dialog", { name: "Rename file" });
  const field = rename.getByRole("textbox", { name: "Name in APO App" });
  const save = rename.getByRole("button", { name: "Save", exact: true });
  const refusal = rename.getByText("Give the file a name.");
  await fromMenu(page, agenda.name, `Rename${ELLIPSIS}`);
  await field.fill("");
  await click(save);
  await expect(refusal).toBeVisible();
  await click(rename.getByRole("button", { name: "Cancel", exact: true }));
  await expect(rename).toBeHidden();
  await fromMenu(page, poster.name, `Rename${ELLIPSIS}`);
  await expect(field).toHaveValue(poster.name);
  await expect(refusal).toHaveCount(0);
  await shot(page, testInfo, "rename-afresh");

  // A rename that was saved, then another file's.
  const newName = `Flyer ${t}`;
  await field.fill(newName);
  await click(save);
  await expect(rename).toBeHidden();
  await expect(entries(page, newName)).toHaveCount(1);
  await fromMenu(page, agenda.name, `Rename${ELLIPSIS}`);
  await expect(field).toHaveValue(agenda.name);
  await expect(refusal).toHaveCount(0);
  await click(rename.getByRole("button", { name: "Cancel", exact: true }));
  await expect(rename).toBeHidden();

  // A folder chosen and given up, then the same file's Move to… again.
  const dialog = moveDialog(page, agenda.name);
  await fromMenu(page, agenda.name, `Move to${ELLIPSIS}`);
  await click(place(dialog, books.name));
  await expect(place(dialog, books.name)).toBeChecked();
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  await fromMenu(page, agenda.name, `Move to${ELLIPSIS}`);
  await expect(place(dialog, books.name)).toBeVisible();
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(moveHere(dialog)).toBeDisabled();
  await shot(page, testInfo, "move-afresh");
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  expect(await folderOfFile(agenda.id)).toBeNull();
});

test("Confirm Rename… renames a folder and Remove folder… takes it and everything inside out of Shared files after saying what goes, without touching Drive or telling anyone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  // Someone who would be told.
  await makeMember({ lastName: `Member${t}` });
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  const flyers = await seedFolder({
    ...made,
    name: `Flyers ${t}`,
    parentId: rush.id,
  });
  const vacant = await seedFolder({ ...made, name: `Vacant ${t}` });
  const doc = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    folderId: rush.id,
  });
  const deep = await seedFile({
    name: `Poster ${t}`,
    addedBy: officer.id,
    folderId: flyers.id,
  });
  await page.goto("/files/manage");

  await click(moreFor(page, rush.name));
  await expect(page.getByRole("menuitem")).toHaveText([
    `Move to${ELLIPSIS}`,
    `Rename${ELLIPSIS}`,
    "Star for everyone",
    `Remove folder${ELLIPSIS}`,
  ]);
  await click(page.getByRole("menuitem", { name: `Rename${ELLIPSIS}` }));
  const rename = page.getByRole("dialog", { name: "Rename folder" });
  const field = rename.getByRole("textbox", { name: "Name" });
  await expect(field).toHaveValue(rush.name);
  await expect(rename.getByText("Name in Drive")).toHaveCount(0);
  const newName = `Spring rush ${t}`;
  await field.fill(newName);
  await checkAccessibility(page);
  await click(rename.getByRole("button", { name: "Save", exact: true }));
  await expect(page.getByText("Renamed.", { exact: true })).toBeVisible();
  await expect(rename).toBeHidden();
  await expect(folderLink(page, newName)).toBeVisible();
  await expect(entries(page, rush.name)).toHaveCount(0);

  await fromMenu(page, vacant.name, `Remove folder${ELLIPSIS}`);
  const nothing = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .filter({ hasText: `Remove the ${vacant.name} folder?` });
  await expect(nothing).toContainText("Nothing is in it.");
  await click(nothing.getByRole("button", { name: "Cancel", exact: true }));
  await expect(nothing).toBeHidden();
  await expect(entries(page, vacant.name)).toHaveCount(1);

  await fromMenu(page, newName, `Remove folder${ELLIPSIS}`);
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .filter({ hasText: `Remove the ${newName} folder?` });
  await expect(confirm).toContainText(
    "Its 2 files and 1 folder come out of Shared files too. The files stay in Google Drive, and nobody is notified.",
  );
  await shot(page, testInfo, "remove-folder");
  await checkAccessibility(page);
  await click(
    confirm.getByRole("button", { name: "Remove folder", exact: true }),
  );
  await expect(page.getByText("Removed from the list.")).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(entries(page, newName)).toHaveCount(0);
  await expect.poll(() => stillListed(doc.id)).toBe(false);
  expect(await stillListed(deep.id)).toBe(false);
  expect(await folderNamed(flyers.name)).toBeNull();
  for (const file of [doc, deep]) {
    expect((await driveFileNow(file.driveId!))?.trashed).toBe(false);
    expect(await driveWrites(file.driveId!)).toEqual([]);
  }
  // Every name here carries the tag, so anything said about them would too.
  expect(await notificationsNaming(t)).toBe(0);
});

test("Confirm a search or filter inside a folder looks in it and every folder in it, lists the files flat with the folder each is in, and clearing it brings the folders back", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Seeker${t}`);
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  const flyers = await seedFolder({
    ...made,
    name: `Flyers ${t}`,
    parentId: rush.id,
  });
  const top = await seedFile({
    name: `Agenda ${t}`,
    addedBy: officer.id,
    folderId: rush.id,
  });
  const deep = await seedFile({
    name: `Poster ${t}`,
    addedBy: officer.id,
    folderId: flyers.id,
    kind: "pdf",
  });
  const outside = await seedFile({
    name: `Outside ${t}`,
    addedBy: officer.id,
    kind: "pdf",
  });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);
  await page.goto(`/files/${rush.slug}`);
  await expect(entries(page, t)).toHaveCount(2);

  await searchBox(page).fill(t);
  await expect(entries(page, deep.name)).toContainText(`In ${flyers.name}`);
  await expect(entries(page, top.name)).toContainText(`In ${rush.name}`);
  await expect(entries(page, outside.name)).toHaveCount(0);
  await expect(entries(page, t)).toHaveCount(2);
  await expect(folderLink(page, flyers.name)).toHaveCount(0);
  await shot(page, testInfo, "search-in-folder");
  await checkAccessibility(page);

  await searchBox(page).fill("");
  await expect(folderLink(page, flyers.name)).toBeVisible();
  await expect(entries(page, deep.name)).toHaveCount(0);

  await chooseFilter(page, "Kind", "PDFs");
  await expect(entries(page, deep.name)).toContainText(`In ${flyers.name}`);
  await expect(entries(page, t)).toHaveCount(1);
  await click(clearFilters(page));
  await expect(folderLink(page, flyers.name)).toBeVisible();
  await expect(entries(page, top.name)).toHaveCount(1);
  await expect(entries(page, deep.name)).toHaveCount(0);
});

test("Confirm Add file inside a folder on Manage shared files adds the file to that folder", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const rush = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: officer.id,
  });
  const file = await driveFile({ name: `Agenda ${t}` });
  const dialog = await openAddLink(page, `/files/manage/${rush.slug}`);
  await enterLink(dialog, file.link);
  await expectPassed(dialog, file.name);
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${file.name}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(entries(page, file.name)).toHaveCount(1);
  await expect(title(page)).toHaveText(rush.name);
  await shot(page, testInfo, "added-in-folder");
  expect(await folderOfFile(await fileIdNamed(file.name))).toBe(rush.id);
});

test("Confirm pasting a link that's already added says who added it and where, and Show it closes Add file and opens that folder with the file's preview", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerIn(context, t);
  const rush = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: officer.id,
  });
  const addedAt = new Date();
  const day = dayWord(addedAt.toISOString());
  const seed = (name: string, folderId?: string) =>
    seedFile({
      name,
      addedBy: officer.id,
      kind: "page",
      addedAt,
      folderId,
    });
  const inside = await seed(`Inside ${t}`, rush.id);
  const top = await seed(`On top ${t}`);
  const addFile = page.getByRole("dialog", { name: "Add file" });

  for (const { file, line, path } of [
    {
      file: inside,
      line: `on ${day}, in ${escapeRegExp(rush.name)}\\.`,
      path: `/files/manage/${rush.slug}`,
    },
    // At the top level the line ends at the date.
    { file: top, line: `on ${day}\\.`, path: "/files/manage" },
  ]) {
    const dialog = await openAddLink(page);
    await enterLink(dialog, file.url);
    await expect(
      dialog.getByText("It's already in shared files."),
    ).toBeVisible();
    await expect(
      dialog.getByText(new RegExp(`Added by .*${officer.lastName} ${line}`)),
    ).toBeVisible();
    await click(
      dialog
        .getByRole("link", { name: "Show it" })
        .or(dialog.getByRole("button", { name: "Show it" })),
    );
    await expect(addFile).toHaveCount(0);
    await expect(previewOf(page)).toBeVisible();
    await expect(previewOf(page)).toContainText(file.name);
    expect(new URL(page.url()).pathname).toBe(path);
    expect(fileInAddress(page)).toBe(file.slug);
    await shot(page, testInfo, `shown-${file.slug}`);
  }
});
