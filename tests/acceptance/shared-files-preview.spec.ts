import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  MAIN,
  addedByWords,
  chooseFilter,
  entries,
  fileInAddress,
  hasFocusWithin,
  hold,
  makeMember,
  opener,
  openedByAClick,
  previewOf,
  release,
  searchBox,
  seedFile,
  showView,
  sortBy,
  stubGoogleTabs,
  tag,
  type View,
} from "./shared-files-helpers";

// The preview dialog a file opens from the Shared files list (/files?file=<address>):
// where it opens and closes, what it shows for each kind of file, and Previous, Next,
// the arrow keys and swipes through the list. Drive and Google's viewer are the fake
// Google's (fake-google-server.ts), pages and images the fake web's. What the screens
// must show is in shared-files-helpers.ts.
//
// Nothing here reaches Google: a new tab that opens a Google address is answered by
// the test, and the browser can't resolve the fake web's hosts, so those are answered
// the same way.

needsDatabase();

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const TITLE = "Spring Food Drive Wrap-up";
const SITE = "The Daily Chronicle";
const DESCRIPTION =
  "Chapters collected 4,000 pounds of food across the county this spring.";
const NO_PREVIEW = "There's no preview of this file.";
const LOADING = "Loading the preview…";

async function readerIn(context: Parameters<typeof signIn>[0], mark: string) {
  const reader = await makeMember({ lastName: `Reader${mark}`, signIn: true });
  await signIn(context, reader.email);
  return reader;
}

/** Opens Shared files and narrows it to the test's own files. */
async function openList(page: Page, mark: string, count: number) {
  await page.goto("/files");
  await searchBox(page).fill(mark);
  // The address takes the search after a pause in typing. A file opened before
  // then is opened from the whole list, which Back returns to, scrolled to that
  // file's row, with the row above it half off the top of the window.
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(mark);
  await expect(entries(page, mark)).toHaveCount(count);
}

/** Opens a file's preview from its row, tile or name, and waits for the dialog. */
async function openPreview(page: Page, name: string, slug: string) {
  await click(opener(page, name));
  const dialog = previewOf(page);
  await expect(dialog).toBeVisible();
  await expect.poll(() => fileInAddress(page)).toBe(slug);
  return dialog;
}

const nameInHeader = (dialog: ReturnType<typeof previewOf>, name: string) =>
  dialog.getByText(name, { exact: true }).first();

// ---- opening and closing ---------------------------------------------------------

test("Confirm opening a row, a tile or a desktop name opens the preview at /files?file=<the name as an address>, nothing opens in a new tab, the header says what it is, and Back closes it with focus back where it was", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({
    name: `Rush week schedule ${t}`,
    addedBy: adder.id,
    kind: "doc",
    addedAt: daysAgo(3),
    modifiedAt: daysAgo(2),
  });
  await readerIn(context, t);
  const newTabs: string[] = [];
  context.on("page", async (tab) => {
    if (await openedByAClick(tab)) newTabs.push(tab.url());
  });
  await openList(page, t, 1);

  for (const view of ["list", "icons"] as View[]) {
    await test.step(`from ${view === "list" ? (isPhone(page) ? "a row" : "the name") : "a tile"}`, async () => {
      if (view === "icons") await showView(page, "icons");
      const dialog = await openPreview(page, doc.name, doc.slug);
      expect(new URL(page.url()).pathname).toBe("/files");

      // Its header: the name, what it is and who added it, and the button that opens it.
      await expect(nameInHeader(dialog, doc.name)).toBeVisible();
      await expect(dialog).toContainText("Google Doc");
      await expect(dialog).toContainText(addedByWords(adder));
      await expect(
        control(dialog, "Open in Google Drive").first(),
      ).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();

      // 960px wide and 80% tall on desktop, the whole screen on a phone.
      const box = (await dialog.boundingBox())!;
      const view_ = page.viewportSize()!;
      if (isPhone(page)) {
        expect(box.width).toBeGreaterThanOrEqual(view_.width - 2);
        expect(box.height).toBeGreaterThanOrEqual(view_.height - 2);
      } else {
        expect(box.width).toBeGreaterThanOrEqual(958);
        expect(box.width).toBeLessThanOrEqual(962);
        expect(Math.abs(box.height - view_.height * 0.8)).toBeLessThanOrEqual(
          4,
        );
      }
      if (view === "list") await shot(page, testInfo, "preview-of-a-doc");

      // One Back closes it, and focus is on the row or tile again.
      await page.goBack();
      await expect(dialog).toBeHidden();
      expect(fileInAddress(page)).toBeNull();
      await expect
        .poll(() => hasFocusWithin(entries(page, doc.name, view)))
        .toBe(true);
    });
  }
  expect(newTabs, "nothing in the list opens a new tab").toEqual([]);
});

test("Confirm Escape, the x and, on desktop, the backdrop close the preview and put focus back on the row or tile that opened it", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({ name: `Handbook ${t}`, addedBy: adder.id });
  await readerIn(context, t);
  await openList(page, t, 1);

  const closers: [string, () => Promise<void>][] = [
    ["Escape", () => page.keyboard.press("Escape")],
    [
      "the x",
      () =>
        click(
          previewOf(page).getByRole("button", {
            name: "Close",
            exact: true,
          }),
        ),
    ],
  ];
  // A phone's sheet fills the screen, so it has no backdrop to press.
  if (!isPhone(page))
    closers.push(["the backdrop", () => page.mouse.click(8, 8)]);

  for (const view of ["list", "icons"] as View[]) {
    if (view === "icons") await showView(page, "icons");
    for (const [how, close] of closers) {
      const dialog = await openPreview(page, doc.name, doc.slug);
      await close();
      await expect(dialog, how).toBeHidden();
      expect(fileInAddress(page), how).toBeNull();
      await expect
        .poll(() => hasFocusWithin(entries(page, doc.name, view)), how)
        .toBe(true);
    }
  }
});

test("Confirm the address of a file, shared as a link, opens its preview over the list for a member who has never seen it", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({
    name: `Rush week schedule ${t}`,
    addedBy: adder.id,
  });
  await readerIn(context, t);
  await page.goto(`/files?file=${doc.slug}`);
  const dialog = previewOf(page);
  await expect(dialog).toBeVisible();
  await expect(nameInHeader(dialog, doc.name)).toBeVisible();
  await expect(
    dialog.frameLocator("iframe").getByText(`Fake Google viewer: ${doc.title}`),
  ).toBeVisible();
  await click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(MAIN(page).getByRole("heading", { level: 1 })).toBeVisible();
});

// ---- what each kind of file shows --------------------------------------------------

test("Confirm a Drive file's preview is Google's viewer, shows Loading the preview… with the header and Open in Google Drive there at once until the viewer loads, and Open in Google Drive opens the file in a new tab", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({
    name: `Slides ${t}`,
    addedBy: adder.id,
    kind: "slides",
  });
  await readerIn(context, t);
  await openList(page, t, 1);
  await hold("viewer", doc.driveId!);
  try {
    const dialog = await openPreview(page, doc.name, doc.slug);
    await expect(dialog.getByText(LOADING)).toBeVisible();
    await expect(nameInHeader(dialog, doc.name)).toBeVisible();
    await expect(control(dialog, "Open in Google Drive").first()).toBeEnabled();
    await shot(page, testInfo, "preview-loading");

    await release("viewer", doc.driveId!);
    await expect(
      dialog
        .frameLocator("iframe")
        .getByText(`Fake Google viewer: ${doc.title}`),
    ).toBeVisible();
    await expect(dialog.getByText(LOADING)).toBeHidden();
    await expect(dialog.getByText(NO_PREVIEW)).toHaveCount(0);
    await shot(page, testInfo, "preview-of-a-drive-file");
    await checkAccessibility(page);

    // The button opens the file itself, in a new tab.
    await stubGoogleTabs(context);
    const [tab] = await Promise.all([
      context.waitForEvent("page", openedByAClick),
      click(control(dialog, "Open in Google Drive").first()),
    ]);
    await expect.poll(() => tab.url()).toBe(doc.url);
    await tab.close();
  } finally {
    await release("viewer", doc.driveId!);
  }
});

test("Confirm a viewer that hasn't loaded in 10 seconds gives way to There's no preview of this file. with the open button, and it keeps waiting until then", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const doc = await seedFile({ name: `Stuck ${t}`, addedBy: adder.id });
  await readerIn(context, t);
  // The page's clock is moved, not waited for.
  await page.clock.install();
  await openList(page, t, 1);
  await hold("viewer", doc.driveId!);
  try {
    const dialog = await openPreview(page, doc.name, doc.slug);
    await expect(dialog.getByText(LOADING)).toBeVisible();

    await page.clock.fastForward(4_000);
    await expect(dialog.getByText(LOADING)).toBeVisible();
    await expect(dialog.getByText(NO_PREVIEW)).toHaveCount(0);

    await page.clock.fastForward(7_000);
    await expect(dialog.getByText(NO_PREVIEW)).toBeVisible();
    await expect(dialog.getByText(LOADING)).toBeHidden();
    await expect(control(dialog, "Open in Google Drive").last()).toBeVisible();
    await shot(page, testInfo, "no-preview");
    await checkAccessibility(page);
  } finally {
    await release("viewer", doc.driveId!);
  }
});

test("Confirm a PDF kept elsewhere is shown in Google's viewer, with Open link in a new tab, and a Drive PDF the same with Open in Google Drive", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const elsewhere = await seedFile({
    name: `Pledge handbook ${t}`,
    addedBy: adder.id,
    kind: "pdf",
    addedAt: daysAgo(2),
  });
  const inDrive = await seedFile({
    name: `Rush flyer ${t}`,
    addedBy: adder.id,
    kind: "pdf",
    addedAt: daysAgo(1),
    drive: true,
  });
  await readerIn(context, t);
  await openList(page, t, 2);

  let dialog = await openPreview(page, elsewhere.name, elsewhere.slug);
  await expect(
    dialog
      .frameLocator("iframe")
      .getByText(`Fake Google viewer: ${elsewhere.slug}.pdf`),
  ).toBeVisible();
  await expect(control(dialog, "Open in Google Drive")).toHaveCount(0);
  await context.route("http://files.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><head><title>PDF</title></head><body><main>PDF</main></body></html>`,
    }),
  );
  const [tab] = await Promise.all([
    context.waitForEvent("page", openedByAClick),
    click(control(dialog, "Open link").first()),
  ]);
  await expect.poll(() => tab.url()).toBe(elsewhere.url);
  await tab.close();
  await click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect(dialog).toBeHidden();

  dialog = await openPreview(page, inDrive.name, inDrive.slug);
  await expect(
    dialog
      .frameLocator("iframe")
      .getByText(`Fake Google viewer: ${inDrive.title}`),
  ).toBeVisible();
  await expect(control(dialog, "Open in Google Drive").first()).toBeVisible();
  await expect(control(dialog, "Open link")).toHaveCount(0);
});

test("Confirm an image's preview is the whole image from HQ, centred and not cropped, and an image that can't be loaded says There's no preview of this file. with Open link", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const photo = await seedFile({
    name: `Banner ${t}`,
    addedBy: adder.id,
    kind: "image",
    addedAt: daysAgo(2),
  });
  const gone = await seedFile({
    name: `Missing ${t}`,
    addedBy: adder.id,
    kind: "image",
    url: `http://news.test/img/missing-${t}.png`,
    addedAt: daysAgo(1),
  });
  await readerIn(context, t);
  await openList(page, t, 2);

  let dialog = await openPreview(page, photo.name, photo.slug);
  const image = dialog.locator("img").first();
  await expect
    .poll(() =>
      image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth),
    )
    .toBe(400);
  const facts = await image.evaluate((el: HTMLImageElement) => {
    const box = el.getBoundingClientRect();
    return {
      src: el.currentSrc || el.src,
      fit: getComputedStyle(el).objectFit,
      width: box.width,
      middle: box.left + box.width / 2,
    };
  });
  expect(new URL(facts.src, page.url()).origin, "from HQ").toBe(
    new URL(page.url()).origin,
  );
  expect(facts.fit, "never cropped").not.toBe("cover");
  expect(facts.width, "up to its own size").toBeLessThanOrEqual(401);
  const around = (await dialog.boundingBox())!;
  expect(Math.abs(facts.middle - (around.x + around.width / 2))).toBeLessThan(
    3,
  );
  await expect(dialog.getByText(NO_PREVIEW)).toHaveCount(0);
  await checkAccessibility(page);
  await click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect(dialog).toBeHidden();

  dialog = await openPreview(page, gone.name, gone.slug);
  await expect(dialog.getByText(NO_PREVIEW)).toBeVisible();
  await expect(control(dialog, "Open link").last()).toBeVisible();
});

test("Confirm a web page's preview is its link preview card, one link that opens the page in a new tab, and a page with no card says There's no preview of this file. with Open link", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const article = await seedFile({
    name: `Food drive ${t}`,
    addedBy: adder.id,
    kind: "page",
    addedAt: daysAgo(2),
  });
  const bare = await seedFile({
    name: `Bare page ${t}`,
    addedBy: adder.id,
    kind: "page",
    url: `http://news.test/notitle?t=${t}`,
    addedAt: daysAgo(1),
  });
  await readerIn(context, t);
  await openList(page, t, 2);

  let dialog = await openPreview(page, article.name, article.slug);
  await expect(dialog).toContainText("Web page");
  await expect(dialog).toContainText("news.test");
  const card = dialog.getByRole("link", {
    name: `${TITLE}, ${SITE}, opens in a new tab`,
  });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("href", article.url);
  await expect(card).toHaveAttribute("target", "_blank");
  await expect(card).toContainText(DESCRIPTION);
  await expect(dialog.getByText(LOADING)).toBeHidden();
  await expect(control(dialog, "Open link").first()).toBeVisible();
  await shot(page, testInfo, "preview-of-a-web-page");
  await checkAccessibility(page);
  await context.route("http://news.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><head><title>Page</title></head><body><main>Page</main></body></html>`,
    }),
  );
  const [tab] = await Promise.all([
    context.waitForEvent("page", openedByAClick),
    card.click(),
  ]);
  await expect.poll(() => tab.url()).toContain("news.test/article");
  await tab.close();
  await click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect(dialog).toBeHidden();

  dialog = await openPreview(page, bare.name, bare.slug);
  await expect(dialog.getByText(NO_PREVIEW)).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: /opens in a new tab/ }),
  ).toHaveCount(0);
  await expect(control(dialog, "Open link").last()).toBeVisible();
});

// ---- moving through the list ----------------------------------------------------------

test("Confirm Previous, Next and the Left and Right arrow keys move through the list as it is sorted, skipping a file that no longer opens, they're off at the ends, and one Back closes the preview", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const files: Record<string, Awaited<ReturnType<typeof seedFile>>> = {};
  for (const [word, unavailable] of [
    ["Alpha", false],
    ["Bravo", false],
    ["Charlie", true],
    ["Delta", false],
    ["Echo", false],
  ] as const)
    files[word] = await seedFile({
      name: `${word} ${t}`,
      addedBy: adder.id,
      kind: "doc",
      unavailable,
    });
  await readerIn(context, t);
  await openList(page, t, 5);
  await sortBy(page, "Name");

  const dialog = await openPreview(page, files.Alpha!.name, files.Alpha!.slug);
  const previous = dialog.getByRole("button", {
    name: "Previous",
    exact: true,
  });
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  const on = async (word: string) => {
    await expect.poll(() => fileInAddress(page)).toBe(files[word]!.slug);
    await expect(nameInHeader(dialog, files[word]!.name)).toBeVisible();
    await expect(
      dialog
        .frameLocator("iframe")
        .getByText(`Fake Google viewer: ${files[word]!.title}`),
    ).toBeVisible();
  };

  await on("Alpha");
  await expect(previous).toBeDisabled();
  await click(next);
  await on("Bravo");
  await click(next);
  await on("Delta");
  await click(previous);
  await on("Bravo");
  await click(previous);
  await on("Alpha");

  // The arrow keys do the same, when focus is not in a field.
  await page.keyboard.press("ArrowRight");
  await on("Bravo");
  await page.keyboard.press("ArrowRight");
  await on("Delta");
  await page.keyboard.press("ArrowLeft");
  await on("Bravo");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await on("Echo");
  await expect(next).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await on("Echo");

  // Each move replaced the address, so one Back leaves the preview.
  await page.goBack();
  await expect(dialog).toBeHidden();
  expect(fileInAddress(page)).toBeNull();
  await expect(entries(page, t)).toHaveCount(5);
});

test("Confirm Previous and Next follow the list's filter, sort and search, and on desktop the header says where the file is in it", async ({
  context,
  page,
}) => {
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  const files: Record<string, Awaited<ReturnType<typeof seedFile>>> = {};
  for (const [word, kind] of [
    ["Alpha", "doc"],
    ["Bravo", "sheet"],
    ["Charlie", "doc"],
    ["Delta", "doc"],
  ] as const)
    files[word] = await seedFile({
      name: `${word} ${t}`,
      addedBy: adder.id,
      kind,
    });
  await readerIn(context, t);
  await openList(page, t, 4);
  await sortBy(page, "Name");

  // Filtered: only the docs, so Bravo is skipped.
  await chooseFilter(page, "Kind", "Google Docs");
  await expect(entries(page, t)).toHaveCount(3);
  let dialog = await openPreview(page, files.Alpha!.name, files.Alpha!.slug);
  const previous = () =>
    dialog.getByRole("button", { name: "Previous", exact: true });
  const next = () => dialog.getByRole("button", { name: "Next", exact: true });
  if (!isPhone(page)) await expect(dialog).toContainText("1 of 3");
  await click(next());
  await expect.poll(() => fileInAddress(page)).toBe(files.Charlie!.slug);
  if (!isPhone(page)) await expect(dialog).toContainText("2 of 3");
  await click(next());
  await expect.poll(() => fileInAddress(page)).toBe(files.Delta!.slug);
  await expect(next()).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Sorted the other way round.
  await sortBy(page, "Name");
  await expect.poll(() => entries(page, t).count()).toBe(3);
  dialog = await openPreview(page, files.Delta!.name, files.Delta!.slug);
  await expect(previous()).toBeDisabled();
  await click(next());
  await expect.poll(() => fileInAddress(page)).toBe(files.Charlie!.slug);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Searched: only what the search finds.
  await searchBox(page).fill(`Charlie ${t}`);
  await expect(entries(page, t)).toHaveCount(1);
  dialog = await openPreview(page, files.Charlie!.name, files.Charlie!.slug);
  await expect(previous()).toBeDisabled();
  await expect(next()).toBeDisabled();
  if (!isPhone(page)) await expect(dialog).toContainText("1 of 1");
});

test("Confirm on a phone swiping the preview sideways moves to the next file (a swipe to the left) or the one before it (to the right)", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Swiping is for phones and tablets.");
  const t = tag();
  const adder = await makeMember({ lastName: `Adder${t}` });
  // Web pages, whose preview is a card, so the swipe starts on the preview's own
  // background and not inside Google's viewer.
  const files: Record<string, Awaited<ReturnType<typeof seedFile>>> = {};
  for (const word of ["Alpha", "Bravo", "Charlie"])
    files[word] = await seedFile({
      name: `${word} ${t}`,
      addedBy: adder.id,
      kind: "page",
    });
  await readerIn(context, t);
  await openList(page, t, 3);
  await sortBy(page, "Name");
  const dialog = await openPreview(page, files.Bravo!.name, files.Bravo!.slug);
  const touch = await context.newCDPSession(page);
  const swipe = async (from: number, to: number) => {
    const y = 560;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: from, y }],
    });
    for (let step = 1; step <= 8; step++)
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from + ((to - from) * step) / 8, y }],
      });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };

  await swipe(330, 60);
  await expect.poll(() => fileInAddress(page)).toBe(files.Charlie!.slug);
  await expect(nameInHeader(dialog, files.Charlie!.name)).toBeVisible();
  await swipe(60, 330);
  await expect.poll(() => fileInAddress(page)).toBe(files.Bravo!.slug);
  await swipe(60, 330);
  await expect.poll(() => fileInAddress(page)).toBe(files.Alpha!.slug);
  await expect(nameInHeader(dialog, files.Alpha!.name)).toBeVisible();
});
