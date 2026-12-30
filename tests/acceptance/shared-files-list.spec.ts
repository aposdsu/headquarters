import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import {
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
  showMore,
} from "./shell-helpers";
import {
  MAIN,
  addByLink,
  addedByWords,
  anyChip,
  chip,
  chooseFilter,
  clearFilters,
  dayWord,
  entries,
  expectListDrawnAtOnce,
  expectNoBrokenPicture,
  expectPicture,
  fileInAddress,
  fileIdNamed,
  filterChoices,
  hasThumbnail,
  hold,
  kindIcon,
  makeMember,
  makeOfficer,
  onlyUnavailable,
  opener,
  order,
  otherBrowser,
  release,
  runQueuedWorkUntil,
  searchBox,
  seedFile,
  seedFolder,
  seedMany,
  showView,
  sortBy,
  tag,
  thumbnailRequests,
  viewChoice,
  type View,
} from "./shared-files-helpers";
import {
  answers,
  closeAgain,
  openWithoutScripts,
} from "./first-drawing-helpers";
import {
  holdNavigation,
  ready,
  typeAndBack,
  typeAndClick,
  typeThen,
} from "./typed-link-helpers";

// The Shared files list every member reads (/files): what each row and tile says,
// search, sort, the filters, the List and Large icons views, the pictures, and long
// lists. Files are put in the table directly (seedFile), each test with its own
// adders and a tag in every name, so the test finds its own files by searching the
// tag and never reads the order of anyone else's. What the screens must show is in
// shared-files-helpers.ts. Pictures come from the fake Google (Drive's thumbnails)
// and the fake web (pages and images); HQ's picture of a PDF's first page comes
// from the queued work, which the test runs itself.
//
// Pictures show in a phone's rows and in the tiles of Large icons at every width;
// the desktop's List view keeps the kind's icon beside the name.

needsDatabase();

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

/** Opens Shared files as a reader and narrows it to the test's own files. */
async function openList(
  page: Parameters<typeof searchBox>[0],
  mark: string,
  count?: number,
) {
  await page.goto("/files");
  await searchBox(page).fill(mark);
  if (count !== undefined) await expect(entries(page, mark)).toHaveCount(count);
}

async function readerIn(context: Parameters<typeof signIn>[0], mark: string) {
  const reader = await makeMember({ lastName: `Reader${mark}`, signIn: true });
  await signIn(context, reader.email);
  return reader;
}

// ---- what a row and a tile say -------------------------------------------------------

test("Confirm a Drive file reads 'Google Doc · Updated <day>' and a link reads 'Web page · canva.com' or 'PDF · dropbox.com' with no 'Updated', in the rows, the table and the tiles, with who added it and when", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const modified = daysAgo(2);
  const added = daysAgo(3);
  await seedFile({
    name: `Doc ${t}`,
    addedBy: adder.id,
    kind: "doc",
    addedAt: added,
    modifiedAt: modified,
  });
  // The pages are on the fake web, but the list prints the site the link names.
  await seedFile({
    name: `Canva ${t}`,
    addedBy: adder.id,
    kind: "page",
    site: "canva.com",
    addedAt: added,
  });
  await seedFile({
    name: `Dropbox ${t}`,
    addedBy: adder.id,
    kind: "pdf",
    site: "dropbox.com",
    addedAt: added,
  });
  await readerIn(context, t);
  await openList(page, t, 3);

  const doc = entries(page, `Doc ${t}`);
  const canva = entries(page, `Canva ${t}`);
  const dropbox = entries(page, `Dropbox ${t}`);
  await expect(doc).toContainText(adder.lastName);
  await expect(doc).toContainText(dayWord(added.toISOString()));
  if (isPhone(page)) {
    await expect(doc).toContainText(
      `Google Doc · Updated ${dayWord(modified.toISOString())}`,
    );
    await expect(doc).toContainText(addedByWords(adder));
    await expect(canva).toContainText("Web page · canva.com");
    await expect(dropbox).toContainText("PDF · dropbox.com");
  } else {
    // The table has a column for each: the kind, then the dates.
    await expect(doc).toContainText("Google Doc");
    await expect(doc).toContainText(dayWord(modified.toISOString()));
    await expect(canva).toContainText("Web page");
    await expect(dropbox).toContainText("PDF");
    // A link has no date of its own: a dash, said as "Not known".
    for (const link of [canva, dropbox]) {
      await expect(link).toContainText("–");
      await expect(
        link.getByText("Not known").or(link.getByLabel("Not known")).first(),
      ).toBeAttached();
    }
  }
  for (const link of [canva, dropbox])
    await expect(link, "a link has no Updated").not.toContainText("Updated");
  await shot(page, testInfo, "shared-files-list");

  // The tiles say the same, at every width.
  await showView(page, "icons");
  const tile = (name: string) => entries(page, name, "icons");
  await expect(tile(`Doc ${t}`)).toContainText(
    `Updated ${dayWord(modified.toISOString())}`,
  );
  await expect(tile(`Canva ${t}`)).toContainText("Web page · canva.com");
  await expect(tile(`Dropbox ${t}`)).toContainText("PDF · dropbox.com");
  for (const name of [`Canva ${t}`, `Dropbox ${t}`])
    await expect(tile(name)).not.toContainText("Updated");
  await shot(page, testInfo, "shared-files-large-icons");
  await checkAccessibility(page);
});

test("Confirm a file that no longer opens shows a No longer available label in its row and tile, with a plain name that opens nothing, and the advice for officers isn't on Shared files", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({
    name: `Gone ${t}`,
    addedBy: adder.id,
    kind: "doc",
    unavailable: true,
  });
  await seedFile({ name: `Fine ${t}`, addedBy: adder.id, kind: "doc" });
  await readerIn(context, t);
  await openList(page, t, 2);

  const row = entries(page, `Gone ${t}`);
  await expect(row).toContainText("No longer available");
  await expect(row).toContainText(adder.lastName);
  await expect(opener(page, `Gone ${t}`)).toHaveCount(0);
  await expect(opener(page, `Fine ${t}`)).toBeVisible();
  // The advice is for people who can fix it, on Manage shared files.
  await expect(MAIN(page)).not.toContainText("Google can't open it anymore");

  // Pressing its name opens nothing.
  await row.getByText(`Gone ${t}`, { exact: false }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(fileInAddress(page)).toBeNull();

  // A tile says it in place of "Updated".
  await openList(page, t, 2);
  await showView(page, "icons");
  const tile = entries(page, `Gone ${t}`, "icons");
  await expect(tile).toContainText("No longer available");
  await expect(tile).not.toContainText("Updated");
  await expect(kindIcon(tile, "circle-alert")).toBeVisible();
});

// ---- search ----------------------------------------------------------------------------

test("Confirm searching narrows the list by name, a search that finds nothing says No files match with Clear search, and the search stays after a reload", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Alpha ${t}`, addedBy: adder.id });
  await seedFile({ name: `Bravo ${t}`, addedBy: adder.id });
  await readerIn(context, t);
  await openList(page, t, 2);

  await searchBox(page).fill(`Alpha ${t}`);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(entries(page, `Alpha ${t}`)).toBeVisible();
  await page.reload();
  await expect(searchBox(page)).toHaveValue(`Alpha ${t}`);
  await expect(entries(page, t)).toHaveCount(1);

  const nothing = `zzz${t}`;
  await searchBox(page).fill(nothing);
  await expect(
    MAIN(page).getByText(`No files match "${nothing}".`),
  ).toBeVisible();
  await shot(page, testInfo, "no-files-match");
  await checkAccessibility(page);
  await click(control(MAIN(page), "Clear search").first());
  await expect(searchBox(page)).toHaveValue("");
  await expect(searchBox(page)).toBeFocused();
  await searchBox(page).fill(t);
  await expect(entries(page, t)).toHaveCount(2);
});

// ---- sorting --------------------------------------------------------------------------

test("Confirm the Sort menu orders the list by name, date added or last updated, choosing the checked item again reverses it, it starts on newest added first, and the order stays after a reload", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  // Added: Bravo, Charlie, Alpha (newest first). Updated: Charlie, Alpha, Bravo.
  for (const [word, added, updated] of [
    ["Alpha", 3, 8],
    ["Bravo", 1, 12],
    ["Charlie", 2, 4],
  ] as const)
    await seedFile({
      name: `${word} ${t}`,
      addedBy: adder.id,
      kind: "doc",
      addedAt: daysAgo(added),
      modifiedAt: daysAgo(updated),
    });
  await readerIn(context, t);
  await openList(page, t, 3);
  const shows = (...words: string[]) =>
    expect.poll(() => order(page, t)).toEqual(words);

  await shows("Bravo", "Charlie", "Alpha");
  await sortBy(page, "Name");
  await shows("Alpha", "Bravo", "Charlie");
  await sortBy(page, "Name");
  await shows("Charlie", "Bravo", "Alpha");
  await sortBy(page, "Last updated");
  await shows("Charlie", "Alpha", "Bravo");
  await sortBy(page, "Last updated");
  await shows("Bravo", "Alpha", "Charlie");
  await sortBy(page, "Date added");
  await shows("Bravo", "Charlie", "Alpha");
  await sortBy(page, "Date added");
  await shows("Alpha", "Charlie", "Bravo");

  // The order is in the address, so a reload keeps it.
  await sortBy(page, "Name");
  await shows("Alpha", "Bravo", "Charlie");
  await page.reload();
  await expect(searchBox(page)).toHaveValue(t);
  await shows("Alpha", "Bravo", "Charlie");

  // It sorts the tiles the same way.
  await showView(page, "icons");
  await expect
    .poll(() => order(page, t, "icons"))
    .toEqual(["Alpha", "Bravo", "Charlie"]);
  await sortBy(page, "Date added");
  await expect
    .poll(() => order(page, t, "icons"))
    .toEqual(["Bravo", "Charlie", "Alpha"]);
});

test("Confirm on desktop the table's Name, Added and Last updated headers sort the list, the sorted header says which way, and pressing it again reverses it", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones have no table headers; Sort does the same.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  for (const [word, added, updated] of [
    ["Alpha", 3, 8],
    ["Bravo", 1, 12],
    ["Charlie", 2, 4],
  ] as const)
    await seedFile({
      name: `${word} ${t}`,
      addedBy: adder.id,
      kind: "doc",
      addedAt: daysAgo(added),
      modifiedAt: daysAgo(updated),
    });
  await readerIn(context, t);
  await openList(page, t, 3);
  const header = (name: string) =>
    MAIN(page)
      .getByRole("columnheader")
      .filter({ hasText: new RegExp(`^${name}(?! by)`) });
  const press = (name: string) => click(header(name).getByRole("button"));
  const shows = (...words: string[]) =>
    expect.poll(() => order(page, t)).toEqual(words);

  // To start: newest added first.
  await expect(header("Added")).toHaveAttribute("aria-sort", "descending");
  await shows("Bravo", "Charlie", "Alpha");
  // Names read A to Z first.
  await press("Name");
  await expect(header("Name")).toHaveAttribute("aria-sort", "ascending");
  await shows("Alpha", "Bravo", "Charlie");
  await press("Name");
  await expect(header("Name")).toHaveAttribute("aria-sort", "descending");
  await shows("Charlie", "Bravo", "Alpha");
  // Dates read newest first.
  await press("Last updated");
  await expect(header("Last updated")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await shows("Charlie", "Alpha", "Bravo");
  await press("Added");
  await expect(header("Added")).toHaveAttribute("aria-sort", "descending");
  await shows("Bravo", "Charlie", "Alpha");
  await press("Added");
  await expect(header("Added")).toHaveAttribute("aria-sort", "ascending");
  await shows("Alpha", "Charlie", "Bravo");
  // The Sort menu is the same sort.
  await sortBy(page, "Name");
  await expect(header("Name")).toHaveAttribute("aria-sort", "ascending");
});

// ---- filters ----------------------------------------------------------------------------

test("Confirm the Kind filter offers Any kind, Google Docs, Google Sheets, Google Slides, PDFs, Images, Web pages and Other files, each keeps only that kind with a chip to remove it, and Any kind brings them all back", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const kinds = [
    ["Google Docs", "Doc", "doc"],
    ["Google Sheets", "Sheet", "sheet"],
    ["Google Slides", "Slides", "slides"],
    ["PDFs", "Pdf", "pdf"],
    ["Images", "Image", "image"],
    ["Web pages", "Page", "page"],
    ["Other files", "Other", "file"],
  ] as const;
  for (const [, word, kind] of kinds)
    await seedFile({ name: `${word} ${t}`, addedBy: adder.id, kind });
  await readerIn(context, t);
  await openList(page, t, 7);

  expect(await filterChoices(page, "Kind")).toEqual([
    "Any kind",
    ...kinds.map(([label]) => label),
  ]);
  for (const [label, word] of kinds) {
    await chooseFilter(page, "Kind", label);
    await expect.poll(() => order(page, t), label).toEqual([word]);
    await expect(chip(page, "Kind", label)).toBeVisible();
  }
  await shot(page, testInfo, "filtered-by-kind");

  // The chip takes the filter away.
  await click(chip(page, "Kind", "Other files"));
  await expect(entries(page, t)).toHaveCount(7);
  await chooseFilter(page, "Kind", "PDFs");
  await expect(entries(page, t)).toHaveCount(1);
  await chooseFilter(page, "Kind", "Any kind");
  await expect(entries(page, t)).toHaveCount(7);
  await expect(chip(page, "Kind", "PDFs")).toHaveCount(0);
});

test("Confirm filters with nothing to show say No results with Clear filters, which brings the list back, and a filter stays after a reload", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Alpha ${t}`, addedBy: adder.id, kind: "doc" });
  await readerIn(context, t);
  await openList(page, t, 1);

  await chooseFilter(page, "Kind", "Images");
  await expect(MAIN(page).getByText("No results.")).toBeVisible();
  await shot(page, testInfo, "nothing-matches-these-filters");
  await checkAccessibility(page);
  await page.reload();
  await expect(chip(page, "Kind", "Images")).toBeVisible();
  await expect(MAIN(page).getByText("No results.")).toBeVisible();
  await click(clearFilters(page));
  await expect(entries(page, t)).toHaveCount(1);
  await expect(chip(page, "Kind", "Images")).toHaveCount(0);
});

test("Confirm the Added by filter keeps only the files one person added, and the Status filter (a checkbox in the phones' Filter dialog) keeps only the files that open or that no longer open", async ({
  context,
  page,
}) => {
  const t = tag();
  const alice = await makeMember({ lastName: `Alice${t}` });
  const ben = await makeMember({ lastName: `Ben${t}` });
  await seedFile({
    name: `Alpha ${t}`,
    addedBy: alice.id,
    addedAt: daysAgo(3),
  });
  await seedFile({
    name: `Bravo ${t}`,
    addedBy: alice.id,
    addedAt: daysAgo(2),
    unavailable: true,
  });
  await seedFile({
    name: `Charlie ${t}`,
    addedBy: ben.id,
    addedAt: daysAgo(1),
  });
  await readerIn(context, t);
  await openList(page, t, 3);

  const people = await filterChoices(page, "Added by");
  expect(people.join("\n")).toContain(alice.lastName);
  expect(people.join("\n")).toContain(ben.lastName);
  await chooseFilter(page, "Added by", new RegExp(alice.lastName));
  await expect.poll(() => order(page, t)).toEqual(["Bravo", "Alpha"]);
  await chooseFilter(page, "Added by", new RegExp(ben.lastName));
  await expect.poll(() => order(page, t)).toEqual(["Charlie"]);
  await click(anyChip(page, "Added by"));
  await expect(entries(page, t)).toHaveCount(3);

  if (isPhone(page)) {
    await onlyUnavailable(page, true);
    await expect.poll(() => order(page, t)).toEqual(["Bravo"]);
    await checkAccessibility(page);
    await onlyUnavailable(page, false);
  } else {
    expect(await filterChoices(page, "Status")).toEqual([
      "Any",
      "Opens",
      "No longer available",
    ]);
    await chooseFilter(page, "Status", "No longer available");
    await expect.poll(() => order(page, t)).toEqual(["Bravo"]);
    await chooseFilter(page, "Status", "Opens");
    await expect(entries(page, t)).toHaveCount(2);
    await expect(entries(page, `Bravo ${t}`)).toHaveCount(0);
    await chooseFilter(page, "Status", "Any");
  }
  await expect(entries(page, t)).toHaveCount(3);
  await checkAccessibility(page);
});

test("Confirm on a phone the Filter dialog's Clear all takes every filter off, and the green Show button names how many files it leaves", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "The Filter dialog is the phones'.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Alpha ${t}`, addedBy: adder.id, kind: "doc" });
  await seedFile({ name: `Bravo ${t}`, addedBy: adder.id, kind: "pdf" });
  await seedFile({ name: `Charlie ${t}`, addedBy: adder.id, kind: "pdf" });
  await readerIn(context, t);
  await openList(page, t, 3);

  await click(MAIN(page).getByRole("button", { name: /^Filter/ }));
  const sheet = page.getByRole("dialog", { name: "Filter files" });
  await expect(sheet).toBeVisible();
  await click(sheet.getByRole("combobox", { name: "Kind" }));
  await click(page.getByRole("option", { name: "PDFs", exact: true }));
  await expect(
    sheet.getByRole("button", { name: /^Show 2 files$/ }),
  ).toBeVisible();
  await click(sheet.getByRole("button", { name: "Clear all" }));
  await expect(
    sheet.getByRole("button", { name: /^Show 3 files$/ }),
  ).toBeVisible();
  await click(sheet.getByRole("button", { name: /^Show 3 files$/ }));
  await expect(entries(page, t)).toHaveCount(3);
  await expect(chip(page, "Kind", "PDFs")).toHaveCount(0);
});

// ---- the two views --------------------------------------------------------------------

/**
 * Leaves Shared files and opens it again with nothing in the address until it opens
 * in this view. The choice is saved just after it is made, so a visit that comes too
 * soon may still show the old one; a view that is never kept never turns up.
 */
async function comesBackAs(page: Page, view: View) {
  await expect(async () => {
    await page.goto("/");
    await page.goto("/files");
    await expect(viewChoice(page, view)).toBeChecked({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

test("Confirm the list starts as List, Large icons shows tiles that open the file, a member's choice is kept when they leave, come back or sign in somewhere else, and another member still starts on List", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Alpha ${t}`, addedBy: adder.id, kind: "doc" });
  const reader = await readerIn(context, t);
  await openList(page, t, 1);
  await expect(viewChoice(page, "list")).toBeChecked();
  await expect(viewChoice(page, "icons")).not.toBeChecked();

  await showView(page, "icons");
  await expect(entries(page, t, "icons")).toHaveCount(1);
  await expect(opener(page, `Alpha ${t}`)).toBeVisible();

  // Leaving and coming back to /files with nothing in the address.
  await comesBackAs(page, "icons");
  await searchBox(page).fill(t);
  await expect(entries(page, t, "icons")).toHaveCount(1);

  // The choice belongs to the member, not to the browser.
  const elsewhere = await otherBrowser(context, reader.email);
  try {
    const other = await elsewhere.newPage();
    await comesBackAs(other, "icons");
  } finally {
    await elsewhere.close();
  }

  // Another member has their own.
  const second = await makeMember({ lastName: `Second${t}`, signIn: true });
  const theirs = await otherBrowser(context, second.email);
  try {
    const other = await theirs.newPage();
    await other.goto("/files");
    await expect(viewChoice(other, "list")).toBeChecked();
  } finally {
    await theirs.close();
  }

  // Going back to List is kept too.
  await showView(page, "list");
  await comesBackAs(page, "list");
});

// ---- pictures --------------------------------------------------------------------------

test("Confirm a Drive file's tile, and on a phone its row, show Google's thumbnail filling the preview, cropped from its top centre, with an empty alt and served by HQ", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({
    name: `Doc ${t}`,
    addedBy: adder.id,
    kind: "doc",
  });
  await readerIn(context, t);
  const otherSites = new Set<string>();
  page.on("request", (request) => {
    const url = request.url();
    if (request.resourceType() !== "image" || /^(data|blob):/.test(url)) return;
    const origin = new URL(url).origin;
    if (origin !== new URL(page.url()).origin) otherSites.add(origin);
  });
  await openList(page, t, 1);
  if (isPhone(page)) {
    await expectPicture(page, entries(page, t), "square");
    await shot(page, testInfo, "row-with-thumbnail");
  }
  await showView(page, "icons");
  await expectPicture(page, entries(page, t, "icons"), "tile");
  await shot(page, testInfo, "tile-with-thumbnail");
  expect(
    await thumbnailRequests(doc.driveId!),
    "HQ asked Google for it",
  ).toBeGreaterThan(0);
  expect([...otherSites], "no picture loads from another site").toEqual([]);
});

test("Confirm the kind's icon shows while a thumbnail loads, when Google has none and when it fails, never a broken image, and the thumbnail takes its place once it loads", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({
    name: `None ${t}`,
    addedBy: adder.id,
    drive: { thumbnail: "none" },
  });
  const fails = await seedFile({
    name: `Fails ${t}`,
    addedBy: adder.id,
    drive: { thumbnail: "fails" },
  });
  const slow = await seedFile({ name: `Slow ${t}`, addedBy: adder.id });
  await hold("thumbnail", slow.driveId!);
  try {
    await readerIn(context, t);
    await openList(page, t, 3);
    await showView(page, "icons");
    const tile = (name: string) => entries(page, `${name} ${t}`, "icons");
    const settled = (name: string) =>
      expect
        .poll(() =>
          tile(name)
            .locator("img")
            .evaluateAll((imgs) =>
              imgs.every((img) => (img as HTMLImageElement).complete),
            ),
        )
        .toBe(true);

    // Google has none, or can't give it: the icon, and nothing broken.
    await expect
      .poll(() => thumbnailRequests(fails.driveId!), "HQ asked for it")
      .toBeGreaterThan(0);
    for (const name of ["None", "Fails"]) {
      await settled(name);
      await expect(kindIcon(tile(name), "file-text"), name).toBeVisible();
      await expectNoBrokenPicture(tile(name));
    }

    // While it loads: the icon, and nothing broken.
    await expect
      .poll(() => thumbnailRequests(slow.driveId!), "HQ asked for it")
      .toBeGreaterThan(0);
    await expect(kindIcon(tile("Slow"), "file-text")).toBeVisible();
    await expectNoBrokenPicture(tile("Slow"));
    await shot(page, testInfo, "tile-while-loading");

    await release("thumbnail", slow.driveId!);
    await expectPicture(page, tile("Slow"), "tile");
  } finally {
    await release("thumbnail", slow.driveId!);
  }
});

test("Confirm a web page shows its page's preview image, an image kept elsewhere shows the image itself, and a page with no preview image keeps the kind's icon", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Page ${t}`, addedBy: adder.id, kind: "page" });
  await seedFile({ name: `Image ${t}`, addedBy: adder.id, kind: "image" });
  await seedFile({
    name: `Plain ${t}`,
    addedBy: adder.id,
    kind: "page",
    url: `http://news.test/fallback?t=${t}`,
  });
  await readerIn(context, t);
  await openList(page, t, 3);
  await showView(page, "icons");
  const tile = (name: string) => entries(page, `${name} ${t}`, "icons");

  await expectPicture(page, tile("Page"), "tile");
  await expectPicture(page, tile("Image"), "tile");
  await expect
    .poll(() =>
      tile("Plain")
        .locator("img")
        .evaluateAll((imgs) =>
          imgs.every((img) => (img as HTMLImageElement).complete),
        ),
    )
    .toBe(true);
  await expect(kindIcon(tile("Plain"), "link")).toBeVisible();
  await expectNoBrokenPicture(tile("Plain"));
});

test("Confirm a PDF kept elsewhere shows the kind's icon until the work queued when it was added draws its first page, then shows that picture, and a PDF that can't be drawn keeps its icon", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Adder${t}`);
  await signIn(context, officer.email);
  await addByLink(
    page,
    `http://files.test/Pledge%20handbook.pdf?t=${t}`,
    `Handbook ${t}`,
  );
  await addByLink(page, `http://files.test/corrupt.pdf?t=${t}`, `Corrupt ${t}`);
  const id = await fileIdNamed(`Handbook ${t}`);
  await openList(page, t, 2);
  await showView(page, "icons");
  const tile = (name: string) => entries(page, `${name} ${t}`, "icons");
  // Nothing is drawn yet: the icon.
  await expect(kindIcon(tile("Handbook"), "file")).toBeVisible();
  await expectNoBrokenPicture(tile("Handbook"));

  await runQueuedWorkUntil(() => hasThumbnail(id));
  await page.reload();
  await expectPicture(page, tile("Handbook"), "tile");
  // Not the 1x1 stand-in a page or Google would give: HQ drew the page.
  const drawn = await tile("Handbook")
    .locator("img")
    .first()
    .evaluate((img: HTMLImageElement) => img.naturalWidth);
  expect(drawn, "a drawn page, not a placeholder").toBeGreaterThan(8);
  await shot(page, testInfo, "pdf-first-page");

  await expect(kindIcon(tile("Corrupt"), "file")).toBeVisible();
  await expectNoBrokenPicture(tile("Corrupt"));
});

// ---- before the page's scripts run ---------------------------------------------------

test("Confirm Shared files is drawn for the screen's width before the page's scripts run, and running them changes neither what the list says nor its height", async ({
  context,
}) => {
  await expectListDrawnAtOnce(context, "/files");
});

test("Confirm Shared files on a tablet shows the word Sort on its button before the page's scripts run", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "A phone's button is the icon alone.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedFile({ name: `Alpha ${t}`, addedBy: adder.id });
  await readerIn(context, t);

  const { tab, runScripts } = await openWithoutScripts(context, "/files");
  await tab.setViewportSize({ width: 820, height: 1180 });
  const sort = MAIN(tab).getByRole("button", { name: "Sort", exact: true });

  await expect(sort).toHaveText("Sort", { useInnerText: true });

  runScripts();
  const menu = tab.getByRole("menu");
  await answers(sort, menu);
  await closeAgain(tab, menu);

  await expect(sort).toHaveText("Sort", { useInnerText: true });
});

// ---- long lists --------------------------------------------------------------------------

test("Confirm on desktop a long list is paged with Rows per page of 25, 50 and 100 and no All, counts '1–50 of 120', pages with Previous and Next, and keeps its page in the address", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedMany(120, adder.id, "Row", t);
  await readerIn(context, t);
  await openList(page, t);
  const m = MAIN(page);
  await expect(m.getByText("1–50 of 120", { exact: true })).toBeVisible();
  await expect(entries(page, t)).toHaveCount(50);
  const field = m.getByRole("combobox", { name: "Rows per page" });
  const offered = (await field.locator("option").allInnerTexts()).map((o) =>
    o.trim(),
  );
  expect(offered).toEqual(["25", "50", "100"]);
  await expect(m.getByRole("button", { name: "Previous" })).toBeDisabled();

  await click(m.getByRole("button", { name: "Next" }));
  await expect(m.getByText("51–100 of 120", { exact: true })).toBeVisible();
  await expect(entries(page, t)).toHaveCount(50);
  await expect(entries(page, t).first()).toContainText("Row050");
  await expect(m.getByRole("button", { name: "Previous" })).toBeEnabled();
  // The page is in the address.
  await page.reload();
  await expect(m.getByText("51–100 of 120", { exact: true })).toBeVisible();

  await field.selectOption({ label: "25" });
  await expect(entries(page, t)).toHaveCount(25);
  await expect(m.getByText(/^\d+–25 of 120$/)).toBeVisible();
  await field.selectOption({ label: "100" });
  await expect(entries(page, t)).toHaveCount(100);
  await expect(m.getByText("1–100 of 120", { exact: true })).toBeVisible();
  await click(m.getByRole("button", { name: "Next" }));
  await expect(m.getByText("101–120 of 120", { exact: true })).toBeVisible();
  await expect(entries(page, t)).toHaveCount(20);
  await expect(m.getByRole("button", { name: "Next" })).toBeDisabled();

  // A list that fits on one page has no paging.
  await searchBox(page).fill(`Row000 ${t}`);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(m.getByText("Rows per page")).toBeHidden();
});

test("Confirm on a phone a long list shows 50 rows with '50 of 120' and Show more, which adds the rest and then goes with the count, and keeps how many are shown in the address", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only phones show more instead of paging.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  await seedMany(120, adder.id, "Row", t);
  await readerIn(context, t);
  await openList(page, t);
  const m = MAIN(page);
  await expect(entries(page, t)).toHaveCount(50);
  await expect(m.getByText("50 of 120", { exact: true })).toBeVisible();
  // The desktop's controls aren't on a phone.
  await expect(m.getByText("Rows per page")).toBeHidden();

  await click(await showMore(m, 50));
  await expect(entries(page, t)).toHaveCount(100);
  await expect(m.getByText("100 of 120", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Showing 100 of 120.", { exact: true }),
  ).toBeAttached();
  // Focus moves to the first new row.
  await expect(entries(page, t).nth(50)).toContainText("Row050");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.activeElement?.closest("tr, li, [role=row]")?.textContent ??
          "",
      ),
    )
    .toContain("Row050");
  await page.reload();
  await expect(entries(page, t)).toHaveCount(100);

  await click(await showMore(m, 100));
  await expect(entries(page, t)).toHaveCount(120);
  // With none left, the count goes too, with nothing in its place.
  await expect(m.getByText("120 of 120", { exact: true })).toHaveCount(0);
  await expect(m.getByText(/That's all/)).toHaveCount(0);
  await expect(m.getByRole("button", { name: /^Show / })).toHaveCount(0);

  // A list of 50 or fewer has nothing under it.
  await searchBox(page).fill(`Row000 ${t}`);
  await expect(entries(page, t)).toHaveCount(1);
  await expect(
    page.getByText(/That's all|\d+ of \d+$/).filter({ visible: true }),
  ).toHaveCount(0);
  await expect(m.getByRole("button", { name: /^Show / })).toHaveCount(0);
});

// ---- following a link right after typing ----------------------------------------------

test.describe("following a link right after typing in Search files", () => {
  // A service worker's requests can't be held back by the test.
  test.use({ serviceWorkers: "block" });

  /** A reader on the list, with one file of the test's own shown by its tag. */
  async function onList(
    context: Parameters<typeof signIn>[0],
    page: Page,
    address: (t: string) => string,
  ) {
    const t = tag();
    const adder = await makeMember({ lastName: `Adder${t}` });
    const file = await seedFile({ name: `Alpha ${t}`, addedBy: adder.id });
    const folder = await seedFolder({
      name: `Folder ${t}`,
      createdBy: adder.id,
    });
    await readerIn(context, t);
    await page.goto(address(t));
    return { t, file, folder };
  }

  /** The menu's Members on a desktop; a phone's is in a drawer, so its bell. */
  const menuLink = (page: Page) =>
    isPhone(page)
      ? {
          href: "/notifications",
          link: page
            .getByRole("link", { name: /^Notifications/ })
            .filter({ visible: true })
            .first(),
        }
      : {
          href: "/members",
          link: page
            .getByRole("link", { name: "Members", exact: true })
            .filter({ visible: true })
            .first(),
        };

  for (const how of ["clicked", "opened with Enter"] as const)
    for (const what of ["a menu link", "a folder"] as const)
      test(`Confirm ${what} opens when it's ${how} right after typing in Search files`, async ({
        context,
        page,
      }, testInfo) => {
        test.skip(
          isPhone(page) && (what === "a folder" || how !== "clicked"),
          "Only the menu's links differ on a phone, which has no Enter key.",
        );
        const { t, folder } = await onList(context, page, () => "/files");
        const { href, link } =
          what === "a folder"
            ? {
                href: `/files/${folder.slug}`,
                link: MAIN(page).getByRole("link", {
                  name: new RegExp(folder.name),
                }),
              }
            : menuLink(page);
        await expect(link).toBeVisible();
        await ready(page, searchBox(page));
        const hold = await holdNavigation(page, (url) => url.pathname === href);

        if (how === "clicked") {
          await typeAndClick(searchBox(page), `Alpha ${t}`, link);
        } else {
          await link.focus();
          await typeThen(page, searchBox(page), `Alpha ${t}`, () =>
            page.keyboard.press("Enter"),
          );
        }

        await hold.passed();
        await expect(page).toHaveURL((url) => url.pathname === href);
        await shot(page, testInfo, "followed-after-typing");
      });

  for (const opens of [
    "the search window",
    "the menu drawer",
    "the account menu",
  ] as const)
    test(`Confirm opening ${opens} right after typing in Search files still searches for the words`, async ({
      context,
      page,
    }, testInfo) => {
      test.skip(
        opens === "the search window" && isPhone(page),
        "A phone's way to Search is inside the menu drawer.",
      );
      test.skip(
        opens === "the menu drawer" && !isPhone(page),
        "Only a phone has the menu button.",
      );
      const { t } = await onList(context, page, () => "/files");
      const control = (
        opens === "the search window"
          ? page.getByRole("link", { name: "Search", exact: true })
          : page.getByRole("button", {
              name:
                opens === "the menu drawer"
                  ? "Open menu"
                  : new RegExp(`Reader${t}$`),
            })
      ).filter({ visible: true });
      const opened =
        opens === "the account menu"
          ? page.getByRole("menu")
          : page.getByRole("dialog");
      await expect(control).toBeVisible();
      await ready(page, searchBox(page));

      // These have an address of their own for when JavaScript is off; with it
      // on, they open over the page and the member stays.
      if (opens === "the account menu") {
        // It opens on the press of a real pointer, which a script's click isn't.
        const box = (await control.boundingBox())!;
        await typeThen(page, searchBox(page), `Alpha ${t}`, () =>
          page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
        );
      } else {
        await typeAndClick(searchBox(page), `Alpha ${t}`, control);
      }

      await expect(opened).toBeVisible();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get("q") === `Alpha ${t}`,
      );
      await shot(page, testInfo, "searched-behind");
      await page.keyboard.press("Escape");
      await expect(opened).toHaveCount(0);
      await expect(searchBox(page)).toHaveValue(`Alpha ${t}`);
    });

  test("Confirm a file opened right after typing in Search files shows its preview and keeps what was typed", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), "The list's address works the same at any width.");
    const { t, file } = await onList(context, page, (t) => `/files?q=${t}`);
    const link = opener(page, file.name);
    await expect(link).toBeVisible();
    await ready(page, searchBox(page));
    const hold = await holdNavigation(
      page,
      (url) => url.searchParams.get("file") === file.slug,
    );

    await typeAndClick(searchBox(page), `Alpha ${t}`, link);

    await hold.passed();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("q") === `Alpha ${t}` &&
        url.searchParams.get("file") === file.slug,
    );
    await expect(page.getByRole("dialog", { name: file.name })).toBeVisible();
    await shot(page, testInfo, "preview-after-typing");
  });

  test("Confirm sorting by the Name header right after typing in Search files sorts and keeps what was typed", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Phones have no table headers.");
    const { t } = await onList(context, page, (t) => `/files?q=${t}`);
    const header = MAIN(page)
      .getByRole("columnheader", { name: /Name/ })
      .getByRole("button");
    await expect(header).toBeVisible();
    await ready(page, searchBox(page));
    const hold = await holdNavigation(
      page,
      (url) => url.searchParams.get("sort") === "name",
    );

    await typeAndClick(searchBox(page), `Alpha ${t}`, header);

    await hold.passed();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("q") === `Alpha ${t}` &&
        url.searchParams.get("sort") === "name",
    );
  });

  test("Confirm a Ctrl-click right after typing in Search files opens the link elsewhere and the search still runs", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Phones have no Ctrl-click.");
    const { t } = await onList(context, page, () => "/files");
    const { href, link } = menuLink(page);
    await ready(page, searchBox(page));
    const box = (await link.boundingBox())!;
    const opened = context.waitForEvent("page");

    await page.keyboard.down("ControlOrMeta");
    await typeThen(page, searchBox(page), `Alpha ${t}`, () =>
      page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
    );
    await page.keyboard.up("ControlOrMeta");

    const other = await opened;
    await expect(other).toHaveURL((url) => url.pathname === href);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/files" && url.searchParams.get("q") === `Alpha ${t}`,
    );
    await other.close();
  });

  test("Confirm Back right after typing in Search files goes back and stays there", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Back works the same at any width.");
    const t = tag();
    const adder = await makeMember({ lastName: `Adder${t}` });
    await seedFile({ name: `Alpha ${t}`, addedBy: adder.id });
    await readerIn(context, t);
    // The page's clock, to run past the pause without waiting for it.
    await page.clock.install();
    await page.goto("/notifications");
    // Followed inside HQ, so Back changes the page without loading it afresh.
    await click(
      page
        .getByRole("link", { name: "Shared files", exact: true })
        .filter({ visible: true })
        .first(),
    );
    await expect(page).toHaveURL(/\/files$/);
    await ready(page, searchBox(page));

    await typeAndBack(searchBox(page), `Alpha ${t}`);

    await expect(page).toHaveURL(/\/notifications$/);
    await page.clock.runFor(2_000);
    await expect(page).toHaveURL(/\/notifications$/);
  });
});
