import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import {
  entries,
  makeOfficer,
  searchBox,
  seedFile,
  seedFolder,
  tag,
  toasts,
} from "./shared-files-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { reachByKeyboard } from "./focus-ring-helpers";
import { makeMember } from "./roster-helpers";
import {
  click,
  isPhone,
  needsDatabase,
  openMenu,
  SEEDED,
  shot,
} from "./shell-helpers";
import { solidPng } from "./test-files";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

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

async function moveFile(
  page: Page,
  file: string,
  folder: string,
  by: "pointer" | "key" = "pointer",
) {
  await click(moreFor(page, file));
  await click(page.getByRole("menuitem", { name: "Move to…", exact: true }));
  const dialog = page.getByRole("dialog", { name: `Move ${file}` });
  await click(dialog.getByRole("radio", { name: folder }));
  const move = dialog.getByRole("button", { name: "Move here", exact: true });
  if (by === "key") await move.press("Enter");
  else await click(move);
  await expect(dialog).toBeHidden();
  await expect(entries(page, file)).toHaveCount(0);
  // An earlier toast can still be up, with an Undo of its own.
  await expect(undoButton(page).first()).toBeVisible();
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

// --- Several toasts at once ---------------------------------------------------
// They stack, each one behind the newest and drawn a little smaller, until the
// stack is opened.

const dismissOn = (toast: Locator) =>
  toast.getByRole("button", { name: "Dismiss" });

/** Three error toasts, stacked, with the pointer away from them. */
async function stackThree(page: Page) {
  await copyEmail(page, { fails: true });
  await expect(toasts(page)).toHaveCount(1);
  for (const count of [2, 3]) {
    await click(page.getByRole("button", { name: "Copy email" }));
    await expect(toasts(page)).toHaveCount(count);
  }
  await page.mouse.move(0, 0);
}

/** Waits for toasts to finish sliding into their places in the stack. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    // The slide starts a frame or two after a toast is added.
    for (let i = 0; i < 5; i++)
      await new Promise((next) => requestAnimationFrame(next));
    const ending = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((a) => a.finished));
  });

/**
 * Holds each toast's own time (4 seconds, or 8 with Undo) from the next page
 * load on. Returns what ends the ones still counting, so a test decides when
 * they're over.
 */
async function holdToastTime(page: Page) {
  type Time = { end: () => void };
  await page.addInitScript(() => {
    const counting = new Map<number, () => void>();
    const time: Time = {
      end: () => {
        const ended = [...counting.values()];
        counting.clear();
        for (const run of ended) run();
      },
    };
    Object.assign(window, { toastTime: time });
    const start = window.setTimeout.bind(window);
    const stop = window.clearTimeout.bind(window);
    window.setTimeout = ((
      run: (...args: unknown[]) => void,
      after?: number,
      ...args: unknown[]
    ) => {
      // A little less than the whole time is what's left after a pause.
      if (after === undefined || after <= 3000 || after > 8000)
        return start(run, after, ...args);
      const id = start(() => {}, 0);
      counting.set(id, () => run(...args));
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = (id) => {
      counting.delete(id as number);
      stop(id);
    };
  });
  return () =>
    page.evaluate(() =>
      (window as unknown as { toastTime: Time }).toastTime.end(),
    );
}

/**
 * Two error toasts behind a short one that has no button. The front toast sets
 * the height of those behind, so their buttons stick out above it. The short
 * one stays until `letItGo`, however long the checks take.
 */
async function stackBehindShort(page: Page) {
  const letItGo = await holdToastTime(page);
  type Copying = { copyFails: boolean };
  await page.addInitScript(() => {
    const copying: Copying = { copyFails: true };
    Object.assign(window, { copying });
    navigator.clipboard.writeText = () =>
      copying.copyFails
        ? Promise.reject(new Error("refused"))
        : Promise.resolve();
  });
  await signIn(page.context(), SEEDED.exec);
  await page.goto("/profile");
  const copy = page.getByRole("button", { name: "Copy email" });
  for (const count of [1, 2]) {
    await click(copy);
    await expect(toasts(page)).toHaveCount(count);
  }
  await page.evaluate(() => {
    (window as unknown as { copying: Copying }).copying.copyFails = false;
  });
  await click(copy);
  await expect(toasts(page)).toHaveCount(3);
  await expect(toasts(page).first()).toHaveText(SUCCESS);
  await page.mouse.move(0, 0);
  await settled(page);
  return { letItGo };
}

/**
 * The buttons on toasts that a press can reach, as "full size" or what's wrong:
 * smaller than a finger or a pointer needs, or partly behind another toast.
 */
const reachable = (page: Page) =>
  page.getByRole("region", { name: /^Notifications/ }).evaluate(
    (region, least) => {
      const found: string[] = [];
      for (const button of region.querySelectorAll("button")) {
        if (
          !button.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        )
          continue;
        const { left, top, width, height } = button.getBoundingClientRect();
        const hit = (x: number, y: number) =>
          button.contains(
            document.elementFromPoint(left + x * width, top + y * height),
          );
        const parts = [0.05, 0.25, 0.5, 0.75, 0.95];
        if (!parts.some((x) => parts.some((y) => hit(x, y)))) continue;
        // The middle of each edge, because the corners are round.
        const whole = parts.every((p) => hit(p, 0.5) && hit(0.5, p));
        const size = `${width.toFixed(1)}x${height.toFixed(1)}`;
        if (Math.min(width, height) < least - 0.1)
          found.push(`${size}, smaller than ${least}`);
        else found.push(whole ? "full size" : `${size}, partly covered`);
      }
      return found;
    },
    isPhone(page) ? 44 : 28,
  );

async function dismissAll(page: Page) {
  for (let left = await toasts(page).count(); left > 0; left--) {
    await click(dismissOn(toasts(page).first()));
    await expect(toasts(page)).toHaveCount(left - 1);
  }
}

test("Confirm every button that can be pressed on a stack of error toasts behind a short one has its full size, and the page passes the accessibility check", async ({
  page,
}, testInfo) => {
  const { letItGo } = await stackBehindShort(page);
  const buttons = await reachable(page);
  expect
    .soft(buttons, "every button a press can reach")
    .toEqual(buttons.map(() => "full size"));
  await shot(page, testInfo, "stacked-toasts");
  await checkAccessibility(page);
  await letItGo();
  await expect(toasts(page)).toHaveCount(2);
  await dismissAll(page);
});

test("Confirm a stack of error toasts shows no button behind the front one, and each comes forward with its button at full size as the one before it goes", async ({
  page,
}, testInfo) => {
  const { letItGo } = await stackBehindShort(page);
  expect
    .soft(await reachable(page), "behind the short toast, which has no button")
    .toEqual([]);

  await letItGo();
  await expect(toasts(page)).toHaveCount(2);
  await settled(page);
  expect(await reachable(page), "the first error in front").toEqual([
    "full size",
  ]);
  await shot(page, testInfo, "next-toast-forward");

  await click(dismissOn(toasts(page).first()));
  await page.mouse.move(0, 0);
  await expect(toasts(page)).toHaveCount(1);
  await settled(page);
  expect(await reachable(page), "the last error in front").toEqual([
    "full size",
  ]);
  await dismissAll(page);
});

const ALL_THREE = ["full size", "full size", "full size"];

test("Confirm resting the pointer on a stack of error toasts opens it with every button at full size", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no pointer that rests on a toast.");
  await stackThree(page);
  await toasts(page).first().getByText(ERROR).hover();
  await expect.poll(() => reachable(page)).toEqual(ALL_THREE);
  await shot(page, testInfo, "open-stack");
  await checkAccessibility(page);
  await dismissAll(page);
});

test("Confirm keyboard focus on a stack of error toasts opens it with every button at full size", async ({
  page,
}, testInfo) => {
  await stackThree(page);
  await reachByKeyboard(page, dismissOn(toasts(page).first()));
  await expect.poll(() => reachable(page)).toEqual(ALL_THREE);
  await shot(page, testInfo, "open-stack-from-keyboard");
  await dismissAll(page);
});

test("Confirm after a stack of error toasts is dismissed from the keyboard, the next stack is drawn closed", async ({
  page,
}, testInfo) => {
  await stackThree(page);
  for (let left = 2; left >= 0; left--) {
    await reachByKeyboard(page, dismissOn(toasts(page).first()));
    await page.keyboard.press("Enter");
    await expect(toasts(page)).toHaveCount(left);
  }

  for (const count of [1, 2, 3]) {
    await click(page.getByRole("button", { name: "Copy email" }));
    await expect(toasts(page)).toHaveCount(count);
  }
  await page.mouse.move(0, 0);
  await settled(page);
  await shot(page, testInfo, "next-stack-closed");
  expect(await reachable(page), "only the front toast's button").toEqual([
    "full size",
  ]);
  await dismissAll(page);
});

test("Confirm Escape closes a stack of error toasts opened from the keyboard", async ({
  page,
}, testInfo) => {
  await stackThree(page);
  const before = page.getByRole("button", { name: "Copy email" });
  await before.focus();
  await reachByKeyboard(page, dismissOn(toasts(page).first()));
  await expect.poll(() => reachable(page)).toEqual(ALL_THREE);

  await page.keyboard.press("Escape");
  await expect(before, "focus is back where it was").toBeFocused();
  await settled(page);
  await shot(page, testInfo, "stack-closed-with-escape");
  await expect(toasts(page), "closed, not dismissed").toHaveCount(3);
  expect(await reachable(page), "only the front toast's button").toEqual([
    "full size",
  ]);
  await dismissAll(page);
});

test("Confirm a toast that leaves by itself stays while keyboard focus is in it, and leaves once focus has left", async ({
  page,
}, testInfo) => {
  const endToastTime = await holdToastTime(page);
  const { folder, moved, holder } = await openManageFiles(page);
  await moveFile(page, moved.name, folder.name);
  await page.mouse.move(0, 0);
  await reachByKeyboard(page, undoButton(page));

  await endToastTime();
  // Long enough for one that is leaving to be gone.
  await settled(page);
  await shot(page, testInfo, "toast-stays-with-focus");
  await expect(undoButton(page), "still there, with the focus").toBeFocused();

  await focusMenuButton(page, holder.name);
  // Its time starts again, all of it or what was left.
  await expect
    .poll(async () => {
      await endToastTime();
      return toasts(page).count();
    })
    .toBe(0);
  await expect(moreFor(page, holder.name)).toBeFocused();
});

test("Confirm a stack of error toasts that Escape closed opens again when the keyboard goes back into it, so focus is never on a toast that shows no button", async ({
  page,
}, testInfo) => {
  await stackThree(page);
  await reachByKeyboard(page, dismissOn(toasts(page).first()));
  await expect.poll(() => reachable(page)).toEqual(ALL_THREE);
  await page.keyboard.press("Escape");
  await settled(page);
  expect(await reachable(page), "closed by Escape").toEqual(["full size"]);

  await page.keyboard.press("Alt+KeyT");
  await expect(dismissOn(toasts(page).first())).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(toasts(page).nth(1), "focus is on the next toast").toBeFocused();
  await settled(page);
  await shot(page, testInfo, "stack-open-again-with-tab");
  expect(await reachable(page), "every toast shows its button").toEqual(
    ALL_THREE,
  );
  await dismissAll(page);
});

test("Confirm a stack of error toasts the pointer is resting on stays open when keyboard focus leaves it", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no pointer that rests on a toast.");
  await stackThree(page);
  await toasts(page).first().getByText(ERROR).hover();
  await expect.poll(() => reachable(page)).toEqual(ALL_THREE);

  const focused = page
    .getByRole("region", { name: /^Notifications/ })
    .locator(":focus");
  await reachByKeyboard(page, dismissOn(toasts(page).first()));
  // Back to the toast itself, then out of the stack, which starts with it.
  await page.keyboard.press("Shift+Tab");
  await expect(toasts(page).first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(focused, "focus has left the stack").toHaveCount(0);
  await settled(page);
  await shot(page, testInfo, "stack-stays-open-under-pointer");
  expect(await reachable(page), "every toast shows its button").toEqual(
    ALL_THREE,
  );
  await dismissAll(page);
});

// --- Alt+T ---------------------------------------------------------------------

const undoOn = (page: Page, file: string) =>
  toasts(page)
    .filter({ hasText: file })
    .getByRole("button", { name: "Undo", exact: true });

/** Two files moved, so two toasts with Undo, which stay until a test ends them. */
async function twoMoved(page: Page) {
  await holdToastTime(page);
  const files = await openManageFiles(page);
  await moveFile(page, files.moved.name, files.folder.name);
  await moveFile(page, files.other.name, files.folder.name);
  await page.mouse.move(0, 0);
  await expect(toasts(page)).toHaveCount(2);
  return files;
}

test("Confirm Alt+T goes to Undo on the newest toast from a text field, typing nothing, and Escape goes back", async ({
  page,
}, testInfo) => {
  const { other } = await twoMoved(page);
  const search = searchBox(page);
  await search.focus();
  await page.keyboard.type("Bud");

  await page.keyboard.press("Alt+KeyT");
  await expect(undoOn(page, other.name)).toBeFocused();
  await expect(search).toHaveValue("Bud");
  await shot(page, testInfo, "alt-t-from-a-field");

  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Bud");
  await expect(toasts(page), "closed, not dismissed").toHaveCount(2);
});

test("Confirm Enter on the Undo that Alt+T reached undoes it, and with another toast still up focus goes back where it was", async ({
  page,
}) => {
  const { moved, other, holder } = await twoMoved(page);
  const focused = await focusMenuButton(page, holder.name);

  await page.keyboard.press("Alt+KeyT");
  await expect(undoOn(page, other.name)).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(toasts(page)).toHaveCount(1);
  await expect(entries(page, other.name)).toHaveCount(1);
  await expect(entries(page, moved.name)).toHaveCount(0);
  await expect(focused).toBeFocused();
});

test("Confirm a held Enter on Undo presses nothing else, neither what focus goes back to nor the other toast", async ({
  page,
}) => {
  const { moved, other, holder } = await twoMoved(page);
  const focused = await focusMenuButton(page, holder.name);

  await page.keyboard.press("Alt+KeyT");
  await expect(undoOn(page, other.name)).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(focused).toBeFocused();
  // Downs with no up between them are sent as repeats.
  for (let repeats = 0; repeats < 3; repeats++) {
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");

  await expect(entries(page, other.name)).toHaveCount(1);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(focused).toBeFocused();
  await expect(entries(page, moved.name)).toHaveCount(0);
  await expect(toasts(page)).toHaveCount(1);
});

test("Confirm Alt+T passes over a newer toast with no button, to the x of the newest error", async ({
  page,
}) => {
  await stackBehindShort(page);
  const before = page.getByRole("button", { name: "Copy email" });
  await before.focus();

  await page.keyboard.press("Alt+KeyT");
  await expect(dismissOn(toasts(page).nth(1))).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(before).toBeFocused();
  await expect(toasts(page)).toHaveCount(3);
});

test("Confirm Alt+T does nothing when no toast has a button", async ({
  page,
}) => {
  await holdToastTime(page);
  await copyEmail(page, { fails: false });
  await expect(toasts(page)).toHaveCount(1);
  const before = page.getByRole("button", { name: "Copy email" });
  await before.focus();

  await page.keyboard.press("Alt+KeyT");
  await settled(page);
  await expect(before).toBeFocused();
  await expect(toasts(page)).toHaveCount(1);
});

test("Confirm a toast shows Alt+T beside Undo after a key and not after a click, and says it to screen readers both times", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "A phone has no Alt key to point to.");
  await holdToastTime(page);
  const { folder, moved, other } = await openManageFiles(page);
  const words = "Press Alt+T, then Enter, to undo.";
  const hint = (file: string) =>
    toasts(page).filter({ hasText: file }).getByText("Alt+T", { exact: true });

  await moveFile(page, moved.name, folder.name, "key");
  await page.mouse.move(0, 0);
  await expect(hint(moved.name)).toBeVisible();
  const [key, undo] = [
    (await hint(moved.name).boundingBox())!,
    (await undoOn(page, moved.name).boundingBox())!,
  ];
  expect(key.x, "after the button").toBeGreaterThanOrEqual(
    undo.x + undo.width - 1,
  );
  await expect(toasts(page).filter({ hasText: moved.name })).toContainText(
    words,
  );
  await shot(page, testInfo, "toast-with-the-key");
  await checkAccessibility(page);

  await moveFile(page, other.name, folder.name);
  const clicked = toasts(page).filter({ hasText: other.name });
  await expect(clicked).toContainText(words);
  await expect(hint(other.name)).toHaveCount(0);
});

// --- An error from the page, with something open over it ----------------------
// Only what was done in a dialog is answered in it. A save pressed on the page
// is the page's, whatever has been opened while it was on its way.

/** Holds every save until it's failed. */
async function holdSaves(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const saves = { asked: 0, fail: () => release() };
  await page.route("**/*", async (route) => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    saves.asked += 1;
    await held;
    await route.abort("failed");
  });
  return saves;
}

/** The toast with these words, wherever the focus is. */
const raisedAsToast = (page: Page, words: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: words });

test("Confirm on a phone a page's save that fails while the menu is open says so in a toast, not in the menu, and the toast stays when the menu closes", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The menu opens over the page on phones.");
  const mark = tag();
  const officer = await makeOfficer(`Toastmenu${mark}`);
  const file = await seedFile({ name: `Minutes ${mark}`, addedBy: officer.id });
  const reader = await makeMember({ lastName: `Reader${mark}`, signIn: true });
  await signIn(page.context(), reader.email);
  await page.goto(`/files?q=${mark}`);
  const saves = await holdSaves(page);

  await click(
    page.getByRole("button", { name: `Star ${file.name}`, exact: true }),
  );
  await expect.poll(() => saves.asked).toBe(1);
  const menu = await openMenu(page);
  saves.fail();

  const words = "Couldn't save that. Try again.";
  const shown = raisedAsToast(page, words);
  await expect(shown).toBeVisible();
  await expect(menu.getByText(words)).toHaveCount(0);
  await shot(page, testInfo, "page-error-with-the-menu-open");
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await expect(shown).toBeVisible();
});

test("Confirm on a phone a page's save that fails while a dialog nothing has been pressed in is open says so in a toast, which stays when the dialog closes", async ({
  page,
}) => {
  test.skip(!isPhone(page), "A toast is over a sheet's buttons on phones.");
  const me = await makeMember({ lastName: `Toast${tag()}`, signIn: true });
  await signIn(page.context(), me.email);
  await page.goto(`/members/${me.id}/edit`);
  await page.getByLabel("Preferred first name").fill("Sam");
  const saves = await holdSaves(page);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect.poll(() => saves.asked).toBe(1);

  // Choosing a photo opens its own dialog, with nothing in it pressed.
  await page
    .locator('input[type="file"][aria-label="Photo file"]')
    .setInputFiles({
      name: "me.png",
      mimeType: "image/png",
      buffer: solidPng(800, 800),
    });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  saves.fail();

  const words =
    "Couldn't save your changes. Check your connection and try again.";
  const shown = raisedAsToast(page, words);
  await expect(shown).toBeVisible();
  await expect(dialog.getByText(words)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(shown).toBeVisible();
});
