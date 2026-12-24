// A member's own stars in Shared files, on screen. Stars for everyone show to
// every member, so those are in shared-files-stars.alone.spec.ts; the rules the
// actions and queries keep are in shared-files-stars.test.ts.
//
// What these tests expect on the screen beyond what shared-files-helpers.ts says:
// for someone with "manage shared files" a star button opens a menu (a dropdown
// at every width) of menu items "Star for you" and "Star for everyone", "Unstar
// for ..." for what's on.
import type { Locator } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  aheadOfTheRest,
  boxEntry,
  checkAtTop,
  focusForTooltip,
  mainBox,
  makeMember,
  makeOfficer,
  menuClosed,
  otherBrowser,
  ownStars,
  pressStar,
  searchFor,
  seedFile,
  seedFolder,
  seedStar,
  showView,
  starButton,
  starredBox,
  starredForEveryoneBy,
  tag,
  toTop,
  toasts,
  removeDatedAhead,
} from "./shared-files-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

needsDatabase();

test.afterEach(removeDatedAhead);

test("Confirm a member's star on a file and on a folder turns on at once with no toast, stays after a reload, shows to nobody else and turns off again", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const folder = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: adder.id,
  });
  const file = await seedFile({
    name: `Rush week schedule ${t}`,
    addedBy: adder.id,
    addedAt: aheadOfTheRest(),
  });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  const other = await makeMember({ lastName: `Other${t}`, signIn: true });
  await signIn(context, reader.email);
  await page.goto("/files");

  const fileStar = starButton(boxEntry(mainBox(page), file.name), file.name);
  const folderStar = starButton(
    boxEntry(mainBox(page), folder.name),
    folder.name,
  );
  await expect(fileStar).toHaveAttribute("aria-pressed", "false");
  await expect(folderStar).toHaveAttribute("aria-pressed", "false");

  // The star shows as on while the change is still on its way.
  let send!: () => void;
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  try {
    await click(fileStar);
    await expect(fileStar).toHaveAttribute("aria-pressed", "true");
    expect(await ownStars(reader.id)).toEqual([]);
  } finally {
    send();
  }
  await expect.poll(() => ownStars(reader.id)).toEqual([file.id]);
  // No menu for someone who can only star for themself.
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await click(folderStar);
  await expect(folderStar).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => ownStars(reader.id))
    .toEqual([file.id, folder.id].sort());
  await expect(toasts(page)).toHaveCount(0);

  await toTop(page);
  await page.reload();
  await expect(fileStar).toHaveAttribute("aria-pressed", "true");
  await expect(folderStar).toHaveAttribute("aria-pressed", "true");
  // A star alone is the member's own.
  const inStarred = boxEntry(starredBox(page), file.name);
  await expect(inStarred).toBeVisible();
  await expect(inStarred.getByText("For everyone")).toHaveCount(0);
  // Searched, the list is short enough for the tooltip to be open and the page
  // unscrolled when it's checked.
  await searchFor(page, t);
  await expect(boxEntry(mainBox(page), t)).toHaveCount(1);
  await toTop(page);
  await focusForTooltip(fileStar);
  await expect(page.getByRole("tooltip")).toContainText("Starred by you");
  await shot(page, testInfo, "starred-by-me");
  await checkAccessibility(page);
  await searchFor(page, "");
  await expect(folderStar).toBeVisible();

  // From the keyboard, off and on again, focus stays on the star that was pressed.
  // Keys go to the page: pressing through the locator would focus it again first.
  await fileStar.focus();
  for (const [key, pressed, starred] of [
    ["Enter", "false", [folder.id]],
    ["Space", "true", [file.id, folder.id].sort()],
  ] as const) {
    const saved = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await page.keyboard.press(key);
    await expect(fileStar).toHaveAttribute("aria-pressed", pressed);
    await (await saved).finished();
    await expect.poll(() => ownStars(reader.id)).toEqual(starred);
    await expect(fileStar).toBeFocused();
  }

  const theirs = await otherBrowser(context, other.email);
  const view = await theirs.newPage();
  await view.goto("/files");
  await expect(
    starButton(boxEntry(mainBox(view), file.name), file.name),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(starredBox(view).getByText(t)).toHaveCount(0);
  await theirs.close();

  await click(fileStar);
  await expect(fileStar).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => ownStars(reader.id)).toEqual([folder.id]);
  await expect(toasts(page)).toHaveCount(0);
  await toTop(page);
  await page.reload();
  await expect(fileStar).toHaveAttribute("aria-pressed", "false");

  // Large icons tiles have the same button.
  await showView(page, "icons");
  const tileStar = starButton(
    boxEntry(mainBox(page), file.name, "icons"),
    file.name,
  );
  await click(tileStar);
  await expect(tileStar).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => ownStars(reader.id))
    .toEqual([file.id, folder.id].sort());
  await shot(page, testInfo, "starred-tiles");
  await checkAtTop(page);
});

test("Confirm for someone with 'manage shared files' the star opens a menu with Star for you and Star for everyone, and Star for you stars it for them alone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Officer${t}`);
  await signIn(context, officer.email);
  const file = await seedFile({
    name: `Handbook ${t}`,
    addedBy: officer.id,
    addedAt: aheadOfTheRest(),
  });
  await page.goto("/files");
  const star = starButton(boxEntry(mainBox(page), file.name), file.name);
  const items = page.getByRole("menuitem");
  // Searched, so the page needn't scroll to reach the star, and the open menu is
  // checked with nothing under the top bar.
  await searchFor(page, t);
  await expect(boxEntry(mainBox(page), t)).toHaveCount(1);
  await click(star);
  await expect(items).toHaveText(["Star for you", "Star for everyone"]);
  await shot(page, testInfo, "star-menu");
  await checkAccessibility(page);
  // Opening the menu stars nothing.
  expect(await ownStars(officer.id)).toEqual([]);
  await click(
    page.getByRole("menuitem", { name: "Star for you", exact: true }),
  );
  await expect.poll(() => ownStars(officer.id)).toEqual([file.id]);
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(toasts(page)).toHaveCount(0);
  expect(await starredForEveryoneBy(file.id)).toBeNull();

  await click(star);
  await expect(items).toHaveText(["Unstar for you", "Star for everyone"]);
  await click(
    page.getByRole("menuitem", { name: "Unstar for you", exact: true }),
  );
  await expect.poll(() => ownStars(officer.id)).toEqual([]);
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await menuClosed(star);
});

test("Confirm closing the preview of a file that is in both the Starred box and the main list puts focus back on the link it was opened from", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const file = await seedFile({
    name: `Handbook ${t}`,
    addedBy: adder.id,
    addedAt: aheadOfTheRest(),
  });
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await seedStar(reader.id, { fileId: file.id });
  await signIn(context, reader.email);
  await page.goto("/files");

  const name = new RegExp(`${file.name}.*opens a preview`);
  const linkIn = (box: Locator) =>
    box.getByRole("link", { name }).or(box.getByRole("button", { name }));
  const preview = page.getByRole("dialog").filter({ hasText: file.name });
  for (const box of [mainBox(page), starredBox(page)]) {
    await click(linkIn(box));
    await expect(preview).toBeVisible();
    await click(preview.getByRole("button", { name: "Close", exact: true }));
    await expect(preview).toBeHidden();
    await expect(linkIn(box)).toBeFocused();
  }
});

for (const view of ["list", "icons"] as const)
  for (const who of ["a member", "an officer"] as const)
    test(`Confirm taking off ${who}'s star inside the Starred box, in ${view} view, moves focus to the star that takes its place, or to the box's last one`, async ({
      context,
      page,
    }) => {
      const t = tag();
      const adder = await makeMember({ lastName: `Adder${t}` });
      const reader =
        who === "an officer"
          ? await makeOfficer(`Officer${t}`)
          : await makeMember({ lastName: `Reader${t}`, signIn: true });
      // An officer's star opens a menu; a member's is pressed straight off.
      const item = who === "an officer" ? "Unstar for you" : undefined;
      const files = [];
      for (const word of ["Alpha", "Bravo", "Charlie"]) {
        const file = await seedFile({
          name: `${word} ${t}`,
          addedBy: adder.id,
        });
        await seedStar(reader.id, { fileId: file.id });
        files.push(file);
      }
      const [alpha, bravo, charlie] = files as [
        (typeof files)[0],
        (typeof files)[0],
        (typeof files)[0],
      ];
      await signIn(context, reader.email);
      await page.goto("/files");
      if (view === "icons") await showView(page, "icons");
      const box = starredBox(page);
      const inBox = (name: string) =>
        starButton(boxEntry(box, name, view), name);
      await expect(boxEntry(box, t, view)).toHaveCount(3);

      // One from the middle: the next one moves into its place.
      await pressStar(inBox(bravo.name), item);
      await expect(boxEntry(box, t, view)).toHaveCount(2);
      await expect(inBox(charlie.name)).toBeFocused();

      // The last one: what is now last.
      await pressStar(inBox(charlie.name), item);
      await expect(boxEntry(box, t, view)).toHaveCount(1);
      await expect(inBox(alpha.name)).toBeFocused();
      await expect.poll(() => ownStars(reader.id)).toEqual([alpha.id]);
    });
