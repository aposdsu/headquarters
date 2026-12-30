import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeOfficer, seedFile, seedFolder, tag } from "./shared-files-helpers";
import { click, needsDatabase, SEEDED, shot } from "./shell-helpers";

// A toast still showing when a dialog, sheet or drawer opens stays off what
// can be pressed in it. Moving a shared file raises one that stays 8 seconds,
// on a page whose row menus open both a short dialog and a tall one. A
// message's options, which fill the screen, are tried in Messages.
// The sizes are set here, so these run once, not once per project.

needsDatabase();
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Sets its own screen sizes.");
});

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 834, height: 1112 };

// By the button alone: the files are a table or a list, by width.
const rowMenu = (page: Page, name: string) =>
  page
    .getByRole("main")
    .getByRole("button", { name: `More for ${name}`, exact: true });

/** Files to move, and a folder holding enough folders to fill a tall dialog. */
async function setUp(
  page: Page,
  size: typeof PHONE,
  as?: string,
  otherName = "Budget",
) {
  await page.setViewportSize(size);
  const mark = tag();
  const officer = await makeOfficer(`Toastdialog${mark}`);
  await signIn(page.context(), as ?? officer.email);
  const folder = await seedFolder({
    name: `Books ${mark}`,
    createdBy: officer.id,
  });
  for (let i = 10; i < 32; i++) {
    await seedFolder({
      name: `Year ${i} ${mark}`,
      createdBy: officer.id,
      parentId: folder.id,
    });
  }
  const file = (name: string) =>
    seedFile({ name: `${name} ${mark}`, addedBy: officer.id });
  const moved = await file("Agenda");
  const other = await file(otherName);
  await page.goto("/files/manage");
  return { folder, moved, other };
}

/**
 * Opens a row's dialog by keyboard: its menu can open where the toast is, and
 * what is tried here is the dialog's own buttons.
 */
async function openFromMenu(page: Page, file: string, item: string) {
  await rowMenu(page, file).press("Enter");
  await page.getByRole("menuitem", { name: item, exact: true }).press("Enter");
}

/** Moves a file, and returns the toast that says so. */
async function raiseToast(page: Page, file: string, folder: string) {
  await click(rowMenu(page, file));
  await click(page.getByRole("menuitem", { name: "Move to…", exact: true }));
  const dialog = page.getByRole("dialog", { name: `Move ${file}` });
  await click(dialog.getByRole("radio", { name: folder, exact: true }));
  await click(dialog.getByRole("button", { name: "Move here", exact: true }));
  await expect(dialog).toBeHidden();
  const shown = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: `Moved ${file} to ${folder}.` });
  await expect(shown).toBeVisible();
  return shown;
}

/** Waits until none of these has moved for some frames. */
async function atRest(...watched: Locator[]) {
  const handles = await Promise.all(watched.map((one) => one.elementHandle()));
  await watched[0]!.page().evaluate(
    (elements) =>
      new Promise<void>((done) => {
        let last = "";
        let still = 0;
        const look = () => {
          const now = JSON.stringify(
            elements.map((el) => el!.getBoundingClientRect()),
          );
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 20) done();
          else requestAnimationFrame(look);
        };
        look();
      }),
    handles,
  );
}

/** The names of those of these controls that the toast lies over. */
async function under(shown: Locator, controls: Locator) {
  const toast = (await shown.boundingBox())!;
  const covered: string[] = [];
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    if (
      box &&
      box.x < toast.x + toast.width &&
      toast.x < box.x + box.width &&
      box.y < toast.y + toast.height &&
      toast.y < box.y + box.height
    ) {
      covered.push(
        (await control.getAttribute("aria-label")) ??
          (await control.innerText()),
      );
    }
  }
  return covered;
}

/** The toast is off the dialog and its buttons, and Cancel can be pressed. */
async function expectClear(shown: Locator, dialog: Locator) {
  await atRest(shown, dialog);
  const covered = await under(shown, dialog.getByRole("button"));
  await expect(shown, "the toast is still up").toBeVisible();
  expect(covered, "buttons under the toast").toEqual([]);
  expect(await under(shown, dialog), "the toast over the dialog").toEqual([]);
  await dialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click({ timeout: 2_000 });
  await expect(shown, "pressed while the toast showed").toBeVisible();
  await expect(dialog).toBeHidden();
}

test("Confirm on a phone a toast still showing covers no button of a short dialog opened after it", async ({
  page,
}, testInfo) => {
  const { folder, moved, other } = await setUp(page, PHONE);
  const shown = await raiseToast(page, moved.name, folder.name);
  await openFromMenu(page, other.name, "Remove…");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await shot(page, testInfo, "toast-short-dialog-phone");
  await expectClear(shown, dialog);
});

for (const [device, size] of [
  ["phone", PHONE],
  ["tablet", TABLET],
] as const) {
  test(`Confirm on a ${device} a toast still showing covers no button of a tall dialog opened after it`, async ({
    page,
  }, testInfo) => {
    const { folder, moved, other } = await setUp(page, size);
    const shown = await raiseToast(page, moved.name, folder.name);
    await openFromMenu(page, other.name, "Move to…");
    const dialog = page.getByRole("dialog", { name: `Move ${other.name}` });
    await expect(dialog).toBeVisible();
    await atRest(shown, dialog);
    // A tall dialog may give up some height to make room for the toast.
    expect(
      (await dialog.boundingBox())!.height,
      "the dialog still fills most of the screen",
    ).toBeGreaterThanOrEqual(size.height * 0.8 - 1);
    await shot(page, testInfo, `toast-tall-dialog-${device}`);
    await expectClear(shown, dialog);
  });
}

// Its middle is half the screen down, where a sheet of the same height would
// start at the bottom. A name this long makes the dialog that tall.
test("Confirm on a tablet a toast still showing does not overlap a dialog taller than half the screen", async ({
  page,
}, testInfo) => {
  const long = "Budget for the spring retreat ".repeat(32).trim();
  const { folder, moved, other } = await setUp(page, TABLET, undefined, long);
  const shown = await raiseToast(page, moved.name, folder.name);
  await openFromMenu(page, other.name, "Remove…");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await atRest(shown, dialog);
  const { height } = (await dialog.boundingBox())!;
  expect(height).toBeGreaterThan(TABLET.height * 0.5);
  expect(height).toBeLessThan(TABLET.height * 0.8);
  await shot(page, testInfo, "toast-mid-dialog-tablet");
  await expectClear(shown, dialog);
});

test("Confirm on a tablet a tall dialog's Cancel button does not move when the toast goes", async ({
  page,
}) => {
  const { folder, moved, other } = await setUp(page, TABLET);
  const shown = await raiseToast(page, moved.name, folder.name);
  await openFromMenu(page, other.name, "Move to…");
  const dialog = page.getByRole("dialog", { name: `Move ${other.name}` });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeVisible();
  await atRest(shown, dialog);
  const before = await cancel.boundingBox();
  await expect(shown, "measured with the toast up").toBeVisible();
  // A pointer left over a toast keeps it up.
  await page.mouse.move(0, 0);
  await expect(shown).toBeHidden({ timeout: 15_000 });
  await atRest(dialog);
  expect(await cancel.boundingBox(), "Cancel is where it was").toEqual(before);
});

test("Confirm on a phone a toast still showing covers no link of the menu drawer scrolled to its end", async ({
  page,
}, testInfo) => {
  // An admin's menu is longer than the screen.
  const { folder, moved } = await setUp(page, PHONE, SEEDED.admin);
  const shown = await raiseToast(page, moved.name, folder.name);
  await click(page.getByRole("button", { name: "Open menu" }));
  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  await atRest(shown, drawer);
  await drawer.evaluate((root) => {
    for (const el of [root, ...root.querySelectorAll("*")])
      el.scrollTop = el.scrollHeight;
  });
  await atRest(shown, drawer);
  const links = drawer.getByRole("link");
  await expect(links.last()).toBeInViewport();
  const covered = await under(shown, links);
  await shot(page, testInfo, "toast-menu-drawer");
  await expect(shown, "the toast is still up").toBeVisible();
  expect(covered, "links under the toast").toEqual([]);
});

/** A real finger held on a message until its options are there. */
async function hold(page: Page, target: Locator, options: Locator) {
  const at = (await target.boundingBox())!;
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
  });
  await expect(options).toBeVisible();
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

// On the test-only Messages page, which needs no messages service. Archiving
// one chat raises a toast that stays 8 seconds, with another still to open.
test("Confirm on a phone a toast still showing covers no option of a message's options, and one can be pressed", async ({
  page,
}, testInfo) => {
  await page.setViewportSize(PHONE);
  await page.goto("/test/components/messages?chat=jl");
  const words = [1, 2, 3, 4, 5, 6].map((n) => `Meet at gate ${n}`);
  const said = (text: string) =>
    page.getByRole("log").getByText(text, { exact: true });
  for (const text of words) {
    await page
      .getByRole("textbox", { name: "Message Jordan Lee", exact: true })
      .fill(text);
    await click(page.getByRole("button", { name: "Send", exact: true }));
    await expect(said(text)).toBeVisible();
  }
  await expect(page.getByText("Sending…")).toHaveCount(0);

  await click(page.getByRole("button", { name: /^Back/ }));
  await page
    .getByRole("button", { name: "Options for Maya Chen", exact: true })
    .press("Enter");
  const archive = { name: "Archive", exact: true };
  await click(
    page
      .getByRole("menuitem", archive)
      .or(page.getByRole("dialog").getByRole("button", archive)),
  );
  const shown = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Archived" });
  await expect(shown).toBeVisible();
  await click(
    page
      .getByRole("region", { name: "Messages", exact: true })
      .getByRole("link", { name: /^Jordan Lee/ }),
  );
  await expect(said(words.at(-1)!)).toBeVisible();
  await atRest(shown, said(words.at(-1)!));

  // The lowest message a finger can still reach: the toast can lie over the
  // ones under it.
  const toastTop = (await shown.boundingBox())!.y;
  let lowest: Locator | undefined;
  for (const text of words) {
    const box = (await said(text).boundingBox())!;
    if (box.y + box.height / 2 < toastTop) lowest = said(text);
  }
  expect(lowest, "a message above the toast").toBeDefined();
  const menu = page.getByRole("menu", { name: "Message options" });
  await hold(page, lowest!, menu);
  await atRest(shown, menu);

  const options = menu.getByRole("menuitem");
  const covered = await under(shown, options);
  await shot(page, testInfo, "toast-message-options");
  await expect(shown, "the toast is still up").toBeVisible();
  expect(covered, "options under the toast").toEqual([]);
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await options.last().click({ timeout: 2_000 });
  await expect(menu).toBeHidden();
  await expect(shown, "pressed while the toast showed").toBeVisible();
});
