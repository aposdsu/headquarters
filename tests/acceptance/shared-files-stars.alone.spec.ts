// Stars for everyone and the Starred box, on screen. A star for everyone shows
// on every member's Shared files, and "no Starred box" is only true while there
// are none, so these run apart and take every one off before and after.
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  MAIN,
  boxEntry,
  checkAtTop,
  clearStarsForEveryone,
  entries,
  focusForTooltip,
  mainBox,
  makeMember,
  makeOfficer,
  menuClosed,
  notificationCount,
  otherBrowser,
  ownStars,
  searchBox,
  seedFile,
  seedFolder,
  seedStar,
  seedStarForEveryone,
  showView,
  starButton,
  starredBox,
  starredForEveryoneBy,
  tag,
  toTop,
  toasts,
} from "./shared-files-helpers";

needsDatabase();

test.beforeEach(async () => {
  if (process.env.DATABASE_URL) await clearStarsForEveryone();
});
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await clearStarsForEveryone();
});

test("Confirm Star for everyone shows every member the star and a For everyone label, says Starred for everyone. and notifies nobody, and Unstar for everyone takes it off", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  await signIn(context, officer.email);
  const file = await seedFile({ name: `Handbook ${t}`, addedBy: officer.id });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  const before = await notificationCount(reader.id);
  await page.goto("/files");
  const star = starButton(boxEntry(mainBox(page), file.name), file.name);

  await click(star);
  await click(
    page.getByRole("menuitem", { name: "Star for everyone", exact: true }),
  );
  await expect(toasts(page)).toContainText(["Starred for everyone."]);
  await expect.poll(() => starredForEveryoneBy(file.id)).toBe(officer.id);
  for (const box of [starredBox(page), mainBox(page)]) {
    await expect(
      boxEntry(box, file.name).getByText("For everyone", { exact: true }),
    ).toBeVisible();
  }
  await shot(page, testInfo, "starred-for-everyone");
  await menuClosed(star);
  await checkAtTop(page);
  expect(await ownStars(officer.id)).toEqual([]);
  expect(await notificationCount(reader.id)).toBe(before);

  const theirs = await otherBrowser(context, reader.email);
  const view = await theirs.newPage();
  await view.goto("/files");
  await expect(
    boxEntry(starredBox(view), file.name).getByText("For everyone", {
      exact: true,
    }),
  ).toBeVisible();
  await theirs.close();

  await click(star);
  await expect(page.getByRole("menuitem")).toHaveText([
    "Star for you",
    "Unstar for everyone",
  ]);
  await click(
    page.getByRole("menuitem", { name: "Unstar for everyone", exact: true }),
  );
  await expect(
    toasts(page).filter({ hasText: "Unstarred for everyone." }),
  ).toBeVisible();
  await expect.poll(() => starredForEveryoneBy(file.id)).toBeNull();
  await expect(starredBox(page)).toHaveCount(0);
  await expect(
    boxEntry(mainBox(page), file.name).getByText("For everyone"),
  ).toHaveCount(0);
  expect(await notificationCount(reader.id)).toBe(before);
  await menuClosed(star);
});

test("Confirm a member without 'manage shared files' sees something starred for everyone with a plain star naming who starred it, not a button", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Raman${t}`);
  // The name HQ gives a member made with no first name of their own.
  const who = `Starred for everyone by Pat Raman${t}`;
  const folder = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: officer.id,
  });
  const file = await seedFile({ name: `Handbook ${t}`, addedBy: officer.id });
  await seedStarForEveryone(officer.id, { fileId: file.id });
  await seedStarForEveryone(officer.id, { folderId: folder.id });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);
  await page.goto("/files");

  for (const box of [starredBox(page), mainBox(page)]) {
    for (const { name } of [file, folder]) {
      const row = boxEntry(box, name);
      await expect(
        row.getByText("For everyone", { exact: true }),
      ).toBeVisible();
      await expect(row.getByRole("img", { name: who })).toBeVisible();
      await expect(starButton(row, name)).toHaveCount(0);
      await expect(row.getByRole("button", { name: /star/i })).toHaveCount(0);
    }
  }
  // Searched, the list is short enough for the tooltip to be open and the page
  // unscrolled when it's checked.
  await searchBox(page).fill(t);
  await expect(boxEntry(mainBox(page), t)).toHaveCount(1);
  await toTop(page);
  await focusForTooltip(
    boxEntry(mainBox(page), file.name).getByRole("img", { name: who }),
  );
  await expect(page.getByRole("tooltip")).toContainText(who);
  await shot(page, testInfo, "plain-star");
  await checkAccessibility(page);
  await searchBox(page).fill("");
  await expect(boxEntry(mainBox(page), folder.name)).toHaveCount(1);

  await showView(page, "icons");
  const tile = boxEntry(mainBox(page), file.name, "icons");
  await expect(tile.getByText("For everyone", { exact: true })).toBeVisible();
  await expect(tile.getByRole("img", { name: who })).toBeVisible();
  await expect(starButton(tile, file.name)).toHaveCount(0);
  // A folder's compact tile says so too, at phone width as well: a filled star
  // alone would read as the member's own.
  for (const box of [starredBox(page), mainBox(page)]) {
    const folderTile = boxEntry(box, folder.name, "icons");
    await expect(
      folderTile.getByText("For everyone", { exact: true }),
    ).toBeVisible();
    await expect(folderTile.getByRole("img", { name: who })).toBeVisible();
    await expect(starButton(folderTile, folder.name)).toHaveCount(0);
  }
  await shot(page, testInfo, "plain-star-tiles");
  await checkAtTop(page);
});

test("Confirm the Starred box opens Shared files with what's starred for everyone first and then the member's own, each with the folder it's in, and there's no box with nothing starred", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  // Named so that it comes first in its group by name.
  const alumni = await seedFolder({
    ...made,
    name: `Alumni ${t}`,
    parentId: rush.id,
  });
  // Added in the reverse of their names' order, so the list's own sort can't pass.
  const seeded = async (word: string, day: number, folderId?: string) =>
    seedFile({
      name: `${word} ${t}`,
      addedBy: officer.id,
      // Just now, so what other tests left behind doesn't push it off page one.
      addedAt: new Date(Date.now() - (10 - day) * 100),
      ...(folderId ? { folderId } : {}),
    });
  const budget = await seeded("Budget", 1, rush.id);
  const zebra = await seeded("Zebra", 5);
  const agenda = await seeded("Agenda", 2);
  const yearbook = await seeded("Yearbook", 3, rush.id);

  await page.goto("/files");
  await expect(entries(page, zebra.name)).toHaveCount(1);
  await expect(starredBox(page)).toHaveCount(0);

  await seedStarForEveryone(officer.id, { folderId: alumni.id });
  await seedStarForEveryone(officer.id, { fileId: budget.id });
  await seedStarForEveryone(officer.id, { fileId: zebra.id });
  await seedStar(reader.id, { fileId: agenda.id });
  await seedStar(reader.id, { fileId: yearbook.id });
  // Starred both ways: listed once, with what's for everyone.
  await seedStar(reader.id, { fileId: zebra.id });
  await toTop(page);
  await page.reload();

  const box = starredBox(page);
  await expect(
    box.getByRole("heading", { name: /^Starred\s*5$/ }),
  ).toBeVisible();
  const rows = boxEntry(box, t);
  await expect(rows).toHaveCount(5);
  const texts = await rows.allInnerTexts();
  for (const [i, item] of [alumni, budget, zebra, agenda, yearbook].entries()) {
    expect(texts[i]).toContain(item.name);
  }
  await expect(boxEntry(box, alumni.name)).toContainText(`In ${rush.name}`);
  await expect(boxEntry(box, budget.name)).toContainText(`In ${rush.name}`);
  await expect(boxEntry(box, yearbook.name)).toContainText(`In ${rush.name}`);
  await expect(boxEntry(box, zebra.name)).not.toContainText(`In ${rush.name}`);
  // Above the main box.
  const starredAt = (await box.boundingBox())!;
  const filesAt = (await mainBox(page).boundingBox())!;
  expect(starredAt.y + starredAt.height).toBeLessThanOrEqual(filesAt.y);
  // What's starred still shows where it lives.
  await expect(boxEntry(mainBox(page), zebra.name)).toHaveCount(1);
  await shot(page, testInfo, "starred-box");
  await checkAtTop(page);

  await showView(page, "icons");
  await expect(boxEntry(starredBox(page), t, "icons")).toHaveCount(5);
  await checkAtTop(page);

  // Only at the top level.
  await page.goto(`/files/${rush.slug}`);
  await expect(mainBox(page).getByText(budget.name)).toBeVisible();
  await expect(starredBox(page)).toHaveCount(0);
});

test("Confirm in Large icons the Starred box shows everything starred for everyone before the member's own, folders before files in each, and a folder inside another says which", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);
  const made = { createdBy: officer.id };
  const rush = await seedFolder({ ...made, name: `Rush week ${t}` });
  // Each folder's name sorts after its group's file, so names alone would put
  // the file first.
  const theirs = await seedFolder({
    ...made,
    name: `Xylophone ${t}`,
    parentId: rush.id,
  });
  const mine = await seedFolder({
    ...made,
    name: `Yardwork ${t}`,
    parentId: rush.id,
  });
  const forAll = await seedFile({ name: `Budget ${t}`, addedBy: officer.id });
  const own = await seedFile({ name: `Agenda ${t}`, addedBy: officer.id });
  await seedStarForEveryone(officer.id, { folderId: theirs.id });
  await seedStarForEveryone(officer.id, { fileId: forAll.id });
  await seedStar(reader.id, { folderId: mine.id });
  await seedStar(reader.id, { fileId: own.id });

  await page.goto("/files");
  await showView(page, "icons");
  const tiles = boxEntry(starredBox(page), t, "icons");
  await expect(tiles).toHaveCount(4);
  const texts = await tiles.allInnerTexts();
  for (const [i, item] of [theirs, forAll, mine, own].entries()) {
    expect(texts[i]).toContain(item.name);
  }
  for (const folder of [theirs, mine]) {
    await expect(
      boxEntry(starredBox(page), folder.name, "icons").getByText(
        `In ${rush.name}`,
        { exact: true },
      ),
    ).toBeVisible();
  }
  await shot(page, testInfo, "starred-tiles-order");
  await checkAtTop(page);
});

test("Confirm Manage shared files has no Starred box or personal stars, keeps the For everyone label, and stars and unstars for everyone from the More menu", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  await signIn(context, officer.email);
  const file = await seedFile({ name: `Handbook ${t}`, addedBy: officer.id });
  const folder = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: officer.id,
  });
  await seedStar(officer.id, { fileId: file.id });
  await page.goto("/files/manage");
  await expect(entries(page, file.name)).toHaveCount(1);
  await expect(starredBox(page)).toHaveCount(0);
  await expect(MAIN(page).getByRole("button", { name: /^Star / })).toHaveCount(
    0,
  );

  const fromMenu = async (name: string, item: string) => {
    const more = entries(page, name).getByRole("button", {
      name: `More for ${name}`,
      exact: true,
    });
    await click(more);
    await click(page.getByRole("menuitem", { name: item, exact: true }));
    await menuClosed(more);
  };
  const label = (name: string) =>
    entries(page, name).getByText("For everyone", { exact: true });

  await fromMenu(file.name, "Star for everyone");
  await expect(toasts(page)).toContainText(["Starred for everyone."]);
  await expect(label(file.name)).toBeVisible();
  await expect.poll(() => starredForEveryoneBy(file.id)).toBe(officer.id);
  await fromMenu(folder.name, "Star for everyone");
  await expect(label(folder.name)).toBeVisible();
  await expect(starredBox(page)).toHaveCount(0);
  await expect(entries(page, t)).toHaveCount(2);
  await shot(page, testInfo, "manage-starred");
  await checkAtTop(page);

  // A folder's tile has "…" in the star button's place, so the filled star and
  // the label are what mark it, at phone width too.
  await showView(page, "icons");
  const folderTile = entries(page, folder.name, "icons");
  await expect(
    folderTile.getByText("For everyone", { exact: true }),
  ).toBeVisible();
  await expect(
    folderTile.getByRole("img", {
      name: `Starred for everyone by Pat Officer${t}`,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "manage-starred-tiles");
  await checkAtTop(page);
  await showView(page, "list");

  await fromMenu(file.name, "Unstar for everyone");
  await expect(
    toasts(page).filter({ hasText: "Unstarred for everyone." }),
  ).toBeVisible();
  await expect(label(file.name)).toHaveCount(0);
  await expect.poll(() => starredForEveryoneBy(file.id)).toBeNull();
  // The officer's own star was never touched.
  expect(await ownStars(officer.id)).toEqual([file.id]);
});
