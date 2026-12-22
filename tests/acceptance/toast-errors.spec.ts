import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  entries,
  makeOfficer,
  searchBox,
  seedFile,
  seedFolder,
  tag,
} from "./shared-files-helpers";
import { click, needsDatabase, SEEDED, shot } from "./shell-helpers";

// Toasts are raised here by copying an email on the profile page: the
// browser's clipboard is replaced with one that refuses or accepts. The tests
// about focus use Manage shared files instead, where moving a file raises a
// toast with Undo on a page whose rows have menus.

needsDatabase();

const ERROR = "Couldn't copy. Select the text instead.";
const SUCCESS = "Copied.";
/** Comfortably longer than the 4 seconds a toast normally lasts. */
const PAST_TOAST_TIME = 6_000;

async function copyEmail(page: Page, { fails }: { fails: boolean }) {
  await page.addInitScript((refuse) => {
    navigator.clipboard.writeText = () =>
      refuse ? Promise.reject(new Error("refused")) : Promise.resolve();
  }, fails);
  await signIn(page.context(), SEEDED.exec);
  await page.goto("/profile");
  await click(page.getByRole("button", { name: "Copy email" }));
  // A pointer resting on a toast pauses its timer.
  await page.mouse.move(0, 0);
}

test("Confirm an error toast is still showing after 4 seconds", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: true });
  await expect(page.getByText(ERROR)).toBeVisible();
  await page.waitForTimeout(PAST_TOAST_TIME);
  await expect(page.getByText(ERROR)).toBeVisible();
  await shot(page, testInfo, "error-toast-still-showing");
});

test("Confirm an error toast goes away when dismissed", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: true });
  await expect(page.getByText(ERROR)).toBeVisible();
  await click(page.getByRole("button", { name: "Dismiss" }));
  // Shorter than the toast's own 4 seconds, so only dismissing passes.
  await expect(page.getByText(ERROR)).toBeHidden({ timeout: 2_000 });
  await shot(page, testInfo, "error-toast-dismissed");
});

test("Confirm a success toast still disappears on its own", async ({
  page,
}, testInfo) => {
  await copyEmail(page, { fails: false });
  await expect(page.getByText(SUCCESS)).toBeVisible();
  await expect(page.getByText(SUCCESS)).toBeHidden({
    timeout: PAST_TOAST_TIME,
  });
  await shot(page, testInfo, "success-toast-gone");
});

const moreFor = (page: Page, name: string) =>
  entries(page, name).getByRole("button", {
    name: `More for ${name}`,
    exact: true,
  });

const undoButton = (page: Page) =>
  page.getByRole("button", { name: "Undo", exact: true });

/**
 * Manage shared files with three files and a folder, as someone who may move
 * them. Moving a file raises a toast with Undo.
 */
async function openManageFiles(page: Page) {
  const mark = tag();
  const officer = await makeOfficer(`Toastfocus${mark}`);
  await signIn(page.context(), officer.email);
  const folder = await seedFolder({
    name: `Books ${mark}`,
    createdBy: officer.id,
  });
  const file = (name: string) =>
    seedFile({ name: `${name} ${mark}`, addedBy: officer.id });
  const moved = await file("Agenda");
  const holder = await file("Budget");
  const other = await file("Poster");
  await page.goto("/files/manage");
  return { folder, moved, holder, other };
}

async function moveFile(page: Page, file: string, folder: string) {
  await click(moreFor(page, file));
  await click(page.getByRole("menuitem", { name: "Move to…", exact: true }));
  const dialog = page.getByRole("dialog", { name: `Move ${file}` });
  await click(dialog.getByRole("radio", { name: folder }));
  await click(dialog.getByRole("button", { name: "Move here", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(entries(page, file)).toHaveCount(0);
  await expect(undoButton(page)).toBeVisible();
}

/** Puts focus on a row's menu button: somewhere for a toast to leave it. */
async function focusMenuButton(page: Page, file: string) {
  const button = moreFor(page, file);
  await button.focus();
  await expect(button).toBeFocused();
  return button;
}

/** Presses the toast's Undo from the keyboard, which takes the toast away. */
async function undoFromKeyboard(page: Page) {
  await undoButton(page).focus();
  await expect(undoButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(undoButton(page)).toHaveCount(0);
}

test("Confirm a menu opened after pressing a toast's button with the pointer stays open and keeps focus", async ({
  page,
}, testInfo) => {
  const { folder, moved, holder, other } = await openManageFiles(page);
  await moveFile(page, moved.name, folder.name);
  const focused = await focusMenuButton(page, holder.name);

  // The press has to leave the toast showing, so that opening the menu is what
  // happens next and not the toast's own fade. The click is stopped before the
  // button's action hears it; the press itself is a real one.
  await page.evaluate(() =>
    window.addEventListener("click", (e) => e.stopImmediatePropagation(), {
      capture: true,
      once: true,
    }),
  );
  await click(undoButton(page));
  await expect(focused).toBeFocused();

  await click(moreFor(page, other.name));
  // The arrow key reaches the menu only if the menu is open and holds focus.
  await page.keyboard.press("ArrowDown");
  const move = page.getByRole("menuitem", { name: "Move to…", exact: true });
  await expect(move).toBeFocused();
  await shot(page, testInfo, "menu-open-after-toast-press");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: `Move ${other.name}` }),
  ).toBeVisible();
});

test("Confirm pressing a toast's button from the keyboard gives focus back to where it was", async ({
  page,
}) => {
  const { folder, moved, holder } = await openManageFiles(page);
  await moveFile(page, moved.name, folder.name);
  const focused = await focusMenuButton(page, holder.name);
  await undoFromKeyboard(page);
  await expect(focused).toBeFocused();
  await expect(entries(page, moved.name)).toHaveCount(1);
});

test("Confirm after a toast's button is clicked with the mouse, a later toast's button pressed from the keyboard still gives focus back", async ({
  page,
}) => {
  const { folder, moved, holder, other } = await openManageFiles(page);
  await moveFile(page, moved.name, folder.name);
  await click(undoButton(page));
  await expect(undoButton(page)).toHaveCount(0);
  await expect(entries(page, moved.name)).toHaveCount(1);

  await moveFile(page, other.name, folder.name);
  const focused = await focusMenuButton(page, holder.name);
  await undoFromKeyboard(page);
  await expect(focused).toBeFocused();
});

test("Confirm someone typing in a field who clicks a toast's button keeps typing in that field", async ({
  page,
}, testInfo) => {
  const { folder, moved } = await openManageFiles(page);
  await moveFile(page, moved.name, folder.name);
  const search = searchBox(page);
  await search.focus();
  await expect(search).toBeFocused();

  // Looked at while the button is still held down, before the toast can go.
  await undoButton(page).hover();
  await page.mouse.down();
  await expect(search).toBeFocused();
  await page.mouse.up();
  await expect(undoButton(page)).toHaveCount(0);

  await page.keyboard.type(moved.name);
  await expect(search).toHaveValue(moved.name);
  await expect(entries(page, moved.name)).toHaveCount(1);
  await shot(page, testInfo, "typing-after-undo");
});
