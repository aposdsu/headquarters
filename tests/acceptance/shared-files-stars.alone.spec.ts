// Stars for everyone and the Starred box, on screen. A star for everyone shows
// on every member's Shared files, and "no Starred box" is only true while there
// are none, so these run apart and take every one off before and after.
import type { Locator } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  MAIN,
  aheadOfTheRest,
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
  pressStar,
  removeDatedAhead,
  searchFor,
  seedFile,
  seedFolder,
  seedMany,
  seedStar,
  seedStarForEveryone,
  showView,
  sortButton,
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
  if (process.env.DATABASE_URL) {
    await clearStarsForEveryone();
    await removeDatedAhead();
  }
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
  await searchFor(page, t);
  await expect(boxEntry(mainBox(page), t)).toHaveCount(1);
  await toTop(page);
  await focusForTooltip(
    boxEntry(mainBox(page), file.name).getByRole("img", { name: who }),
  );
  await expect(page.getByRole("tooltip")).toContainText(who);
  await shot(page, testInfo, "plain-star");
  await checkAccessibility(page);
  await searchFor(page, "");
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

// ---- where focus goes when a star leaves the Starred box ---------------------

for (const view of ["list", "icons"] as const)
  for (const who of ["a member", "an officer"] as const)
    test(`Confirm taking off the only star in the box, as ${who} in ${view} view, moves focus to the file's star in the main box, or to the main box's heading when it isn't listed there`, async ({
      context,
      page,
    }) => {
      const t = tag();
      const adder = await makeMember({ lastName: `Adder${t}` });
      const reader =
        who === "an officer"
          ? await makeOfficer(`Officer${t}`)
          : await makeMember({ lastName: `Reader${t}`, signIn: true });
      const item = who === "an officer" ? "Unstar for you" : undefined;
      const listed = await seedFile({
        name: `Handbook ${t}`,
        addedBy: adder.id,
        addedAt: aheadOfTheRest(),
      });
      await seedStar(reader.id, { fileId: listed.id });
      await signIn(context, reader.email);
      await page.goto("/files");
      if (view === "icons") await showView(page, "icons");

      await pressStar(
        starButton(boxEntry(starredBox(page), listed.name, view), listed.name),
        item,
      );
      await expect(starredBox(page)).toHaveCount(0);
      await expect(
        starButton(boxEntry(mainBox(page), listed.name, view), listed.name),
      ).toBeFocused();

      // A file in a folder is in the box but not in the top level's list.
      const folder = await seedFolder({
        name: `Rush week ${t}`,
        createdBy: adder.id,
      });
      const inside = await seedFile({
        name: `Agenda ${t}`,
        addedBy: adder.id,
        folderId: folder.id,
      });
      await seedStar(reader.id, { fileId: inside.id });
      await toTop(page);
      await page.reload();
      await pressStar(
        starButton(boxEntry(starredBox(page), inside.name, view), inside.name),
        item,
      );
      await expect(starredBox(page)).toHaveCount(0);
      await expect(
        mainBox(page).getByRole("heading", { name: /^Files/ }),
      ).toBeFocused();
    });

test("Confirm taking off the box's last star, when the one before it is a star for everyone the member can't press, moves focus to that star", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Raman${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  const forAll = await seedFile({ name: `Budget ${t}`, addedBy: officer.id });
  const own = await seedFile({ name: `Agenda ${t}`, addedBy: officer.id });
  await seedStarForEveryone(officer.id, { fileId: forAll.id });
  await seedStar(reader.id, { fileId: own.id });
  await signIn(context, reader.email);
  await page.goto("/files");

  await pressStar(starButton(boxEntry(starredBox(page), own.name), own.name));
  await expect(boxEntry(starredBox(page), t)).toHaveCount(1);
  await expect(
    boxEntry(starredBox(page), forAll.name).getByRole("img", {
      name: `Starred for everyone by Pat Raman${t}`,
    }),
  ).toBeFocused();
});

test("Confirm Unstar for everyone inside the box keeps focus on the same file's star when the officer's own star moves it further down, and otherwise moves focus to the star that takes its place", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  const both = await seedFile({ name: `Alpha ${t}`, addedBy: officer.id });
  const forAll = await seedFile({ name: `Bravo ${t}`, addedBy: officer.id });
  const own = await seedFile({ name: `Charlie ${t}`, addedBy: officer.id });
  await seedStarForEveryone(officer.id, { fileId: both.id });
  await seedStarForEveryone(officer.id, { fileId: forAll.id });
  await seedStar(officer.id, { fileId: both.id });
  await seedStar(officer.id, { fileId: own.id });
  await signIn(context, officer.email);
  await page.goto("/files");
  await showView(page, "icons");
  const box = starredBox(page);
  const inBox = (name: string) =>
    starButton(boxEntry(box, name, "icons"), name);
  const order = async () =>
    (await boxEntry(box, t, "icons").allInnerTexts()).map((text) =>
      [both, forAll, own].findIndex(({ name }) => text.includes(name)),
    );
  await expect.poll(order).toEqual([0, 1, 2]);

  // Now only the officer's own, so it goes after what's starred for everyone.
  await pressStar(inBox(both.name), "Unstar for everyone");
  await expect.poll(order).toEqual([1, 0, 2]);
  await expect(inBox(both.name)).toBeFocused();

  // Starred by nobody else, so it leaves the box and the next one moves up.
  await pressStar(inBox(forAll.name), "Unstar for everyone");
  await expect.poll(order).toEqual([0, 2]);
  await expect(inBox(both.name)).toBeFocused();
});

test("Confirm a member's own star is kept while the file is starred for everyone, shows as a plain star meanwhile, and can be taken off once that star is removed", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Raman${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  const file = await seedFile({
    name: `Handbook ${t}`,
    addedBy: officer.id,
    addedAt: aheadOfTheRest(),
  });
  await seedStar(reader.id, { fileId: file.id });
  await signIn(context, reader.email);
  await page.goto("/files");
  const row = () => boxEntry(mainBox(page), file.name);
  const star = () => starButton(row(), file.name);
  await expect(star()).toHaveAttribute("aria-pressed", "true");

  await seedStarForEveryone(officer.id, { fileId: file.id });
  await toTop(page);
  await page.reload();
  await expect(
    row().getByRole("img", {
      name: `Starred for everyone by Pat Raman${t}`,
    }),
  ).toBeVisible();
  await expect(star()).toHaveCount(0);
  expect(await ownStars(reader.id)).toEqual([file.id]);

  await clearStarsForEveryone();
  await toTop(page);
  await page.reload();
  await expect(star()).toHaveAttribute("aria-pressed", "true");
  await click(star());
  await expect(star()).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => ownStars(reader.id)).toEqual([]);
  await expect(starredBox(page)).toHaveCount(0);
});

for (const view of ["list", "icons"] as const)
  test(`Confirm an officer who takes stars off by tap or mouse click in the box, in ${view} view, has focus where the keyboard would leave it, with no tooltip over the list and the page not scrolled while the box shows`, async ({
    context,
    page,
  }) => {
    const t = tag();
    const officer = await makeOfficer(`Officer${t}`);
    const files = [];
    for (const word of ["Alpha", "Bravo", "Charlie", "Delta"]) {
      const file = await seedFile({
        name: `${word} ${t}`,
        addedBy: officer.id,
        addedAt: aheadOfTheRest(),
      });
      await seedStar(officer.id, { fileId: file.id });
      files.push(file);
    }
    const [alpha, bravo, charlie, delta] = files.map((f) => f.name) as [
      string,
      string,
      string,
      string,
    ];
    // Enough below them that the page can be scrolled.
    await seedMany(30, officer.id, "Minutes", t);
    await signIn(context, officer.email);
    // So the tooltip's delay can be run past without waiting for it.
    await page.clock.install();
    await page.goto("/files");
    if (view === "icons") await showView(page, "icons");
    const box = starredBox(page);
    const inBox = (name: string) => starButton(boxEntry(box, name, view), name);
    await expect(boxEntry(box, t, view)).toHaveCount(4);

    // As a finger or a mouse does it, which needn't focus what it presses.
    const press = (target: Locator) =>
      isPhone(page) ? target.tap() : target.click();
    const unstar = async (name: string) => {
      await press(inBox(name));
      await press(
        page.getByRole("menuitem", { name: "Unstar for you", exact: true }),
      );
      // Off whatever moves up to where the menu was.
      if (!isPhone(page)) await page.mouse.move(0, 0);
    };
    const scrolled = () => page.evaluate(() => window.scrollY);

    // The first, one from the middle, then the last.
    for (const [gone, next, left] of [
      [alpha, bravo, 3],
      [charlie, delta, 2],
      [delta, bravo, 1],
    ] as const) {
      await page.evaluate(() =>
        window.scrollTo({ top: 100, behavior: "instant" }),
      );
      await unstar(gone);
      await expect(boxEntry(box, t, view)).toHaveCount(left);
      await expect(inBox(next), `after ${gone}`).toBeFocused();
      // The member's own star, so it has words a tooltip could show.
      await expect(inBox(next)).toHaveAttribute("aria-pressed", "true");
      if (!isPhone(page))
        expect(await inBox(next).evaluate((el) => el.matches(":hover"))).toBe(
          false,
        );
      await page.clock.runFor(1000);
      await expect(page.getByRole("tooltip"), `after ${gone}`).toHaveCount(0);
      expect(await scrolled(), `after ${gone}`).toBe(100);
    }

    // The only one: the box goes with it.
    await unstar(bravo);
    await expect(box).toHaveCount(0);
    await expect(
      starButton(boxEntry(mainBox(page), bravo, view), bravo),
    ).toBeFocused();
    await expect.poll(() => ownStars(officer.id)).toEqual([]);
  });

test("Confirm taking the box's last star off by tap or mouse click, after another one on a freshly opened page, leaves the page at the top and not at the file's row far down", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  // All dated ahead, newest first: Alpha, thirty others, then Zulu far down,
  // and still among the files listed at once. A millisecond apart, so nothing
  // else's date falls between them.
  const start = aheadOfTheRest().getTime();
  const add = (name: string, place: number) =>
    seedFile({
      name,
      kind: "file",
      addedBy: officer.id,
      addedAt: new Date(start + place),
    });
  const zulu = await add(`Zulu ${t}`, 0);
  for (let i = 1; i <= 30; i++) await add(`Minutes${i} ${t}`, i);
  const alpha = await add(`Alpha ${t}`, 31);
  for (const file of [alpha, zulu])
    await seedStar(officer.id, { fileId: file.id });
  await signIn(context, officer.email);
  await page.goto("/files");
  const box = starredBox(page);
  const inBox = (name: string) => starButton(boxEntry(box, name), name);
  const below = starButton(boxEntry(mainBox(page), zulu.name), zulu.name);
  await expect(boxEntry(box, t)).toHaveCount(2);
  await expect(boxEntry(box, t).last()).toContainText(zulu.name);
  await expect(below).toBeAttached();
  await expect(below).not.toBeInViewport();

  const press = (target: Locator) =>
    isPhone(page) ? target.tap() : target.click();
  const unstar = async (name: string) => {
    await press(inBox(name));
    await press(
      page.getByRole("menuitem", { name: "Unstar for you", exact: true }),
    );
  };
  // Nothing has been pressed or typed on the page before this.
  await unstar(alpha.name);
  await expect(inBox(zulu.name)).toBeFocused();
  await unstar(zulu.name);
  await expect(box).toHaveCount(0);
  await expect(below).toBeFocused();
  // Long enough for a scroll that had started to show.
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(below).not.toBeInViewport();
});

test("Confirm an officer who takes a star off in the box with the keyboard sees the tooltip of the star that takes focus", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones show no tooltip for an icon button");
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  const names = [];
  for (const word of ["Alpha", "Bravo"]) {
    const file = await seedFile({
      name: `${word} ${t}`,
      addedBy: officer.id,
      addedAt: aheadOfTheRest(),
    });
    await seedStar(officer.id, { fileId: file.id });
    names.push(file.name);
  }
  const [alpha, bravo] = names as [string, string];
  await signIn(context, officer.email);
  await page.goto("/files");
  const inBox = (name: string) =>
    starButton(boxEntry(starredBox(page), name), name);

  await pressStar(inBox(alpha), "Unstar for you");
  await expect(boxEntry(starredBox(page), t)).toHaveCount(1);
  await expect(inBox(bravo)).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("Starred by you");
});

test("Confirm focus that has left a Starred box star for the Sort menu isn't pulled back to it when the list is next drawn again", async ({
  context,
  page,
}) => {
  // Sort is a menu only where the window is wider than a phone's.
  test.skip(isPhone(page), "Phones have a Sort sheet");
  const t = tag();
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  const file = await seedFile({ name: `Handbook ${t}`, addedBy: reader.id });
  await seedStar(reader.id, { fileId: file.id });
  await signIn(context, reader.email);
  await page.goto("/files");
  const star = starButton(boxEntry(starredBox(page), file.name), file.name);
  await star.focus();
  await expect(star).toBeFocused();

  await click(sortButton(page));
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(sortButton(page)).toBeFocused();

  // The page's right-hand margin, where there's nothing to focus.
  const { width, height } = page.viewportSize()!;
  await page.mouse.click(width - 4, height / 2);
  const onBody = () =>
    page.evaluate(() => document.activeElement === document.body);
  expect(await onBody(), "focus is on nothing").toBe(true);

  // Turning a tablet, or narrowing the window, draws the list another way
  // without focusing anything.
  const table = page.getByRole("main").getByRole("table");
  await page.setViewportSize({ width: 820, height });
  await expect(table).toHaveCount(0);
  expect(await onBody(), "after the list is drawn as rows").toBe(true);
  await page.setViewportSize({ width, height });
  await expect(table.first()).toBeVisible();
  expect(await onBody(), "after it is a table again").toBe(true);
});
