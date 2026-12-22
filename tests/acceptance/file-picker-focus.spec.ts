import type { Browser, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makePhoto, makePoster, openForm } from "./announcements-helpers";
import { button, expectSaved, makeWriter, titleField } from "./blog-helpers";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Choosing a file with a keyboard. Each picker is a real file input, kept out of
// sight, beside a button that opens it. Only the button may take the keyboard:
// an input in the Tab order is a stop nobody can see.

/** The file input, if it has the focus, which it never should. */
const focusedInput = (page: Page) => page.locator('input[type="file"]:focus');

/** Tab stops on the button once, with no file input before it. */
async function expectOneTabStop(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(target).not.toBeFocused();
  await expect(focusedInput(page)).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}

async function expectKeysOpenChooser(page: Page, target: Locator) {
  for (const key of ["Enter", "Space"]) {
    // A press before the page can answer it opens nothing, so it's tried again.
    await expect(async () => {
      await target.focus();
      const chooser = page.waitForEvent("filechooser", { timeout: 2000 });
      await page.keyboard.press(key);
      await chooser;
    }).toPass();
  }
}

/** Every place Tab stops inside the example fields, in order. */
async function tabStopsInFields(page: Page) {
  const stops: [string, string][] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      const field = el?.closest('[data-testid^="file-field-"]');
      if (!el || !field) return null;
      const name =
        el instanceof HTMLInputElement
          ? `the ${el.type} input`
          : el.getAttribute("aria-label") || el.textContent!.trim();
      return [field.getAttribute("data-testid")!, name] as [string, string];
    });
    if (stop) stops.push(stop);
    // Past the last field.
    else if (stops.length) break;
  }
  return stops;
}

test("Confirm Tab reaches each file field once, on the button in sight, which Enter and Space use to open the file chooser and which is described by the field's label, hint and error", async ({
  page,
}, testInfo) => {
  await page.goto("/test/components/import");
  const name = isPhone(page) ? "Choose file" : "choose a file";
  const choose = (field: string) =>
    page.getByTestId(field).getByRole("button", { name, exact: true });
  await expect(choose("file-field-empty")).toBeVisible();

  expect(await tabStopsInFields(page)).toEqual([
    ["file-field-empty", name],
    ["file-field-chosen", "Replace"],
    ["file-field-chosen", "Remove new-members.csv"],
    ["file-field-error", name],
  ]);

  for (const field of ["file-field-empty", "file-field-error"]) {
    await expect(choose(field)).toHaveAccessibleDescription(/Choose a file/);
    await expect(choose(field)).toHaveAccessibleDescription(
      /A CSV file with a column of names/,
    );
  }
  await expect(choose("file-field-error")).toHaveAccessibleDescription(
    /HQ can't use this kind of file\. Choose a CSV\./,
  );
  await shot(page, testInfo, "file-fields-keyboard");

  await expectKeysOpenChooser(page, choose("file-field-empty"));
});

test.describe("on screens with the chapter's data", () => {
  needsDatabase();

  const photo = (browser: Browser) => makePhoto(browser, 800, 600, "flyer.jpg");

  test("Confirm after a file is chosen or removed by keyboard, the focus is on a button in sight in the field", async ({
    browser,
    context,
    page,
  }, testInfo) => {
    const poster = await makePoster();
    await signIn(context, poster.email);
    await openForm(page);
    // The innermost box holding the input is the field.
    const field = page
      .locator("div")
      .filter({ has: page.locator("#announcement-image") })
      .last();
    const choose = field.getByRole("button", {
      name: isPhone(page) ? "Choose file" : "choose a file",
      exact: true,
    });
    const focused = field.locator("button:focus");
    const replace = field.getByRole("button", { name: "Replace", exact: true });
    const remove = field.getByRole("button", { name: /^Remove / });
    const file = await photo(browser);

    await choose.focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(file);
    await expect(remove).toBeVisible();
    await expect(focused).toBeVisible();

    await replace.focus();
    await page.keyboard.press("Tab");
    await expect(remove).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(replace).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(focusedInput(page)).toHaveCount(0);

    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(choose).toBeVisible();
    await expect(focused).toBeVisible();
    await shot(page, testInfo, "file-removed-by-keyboard");
  });

  /** A member who can add events and manage the store, this term. */
  async function makeOfficer() {
    const db = getDb();
    const t = tag();
    const officer = await makeMember({ lastName: `Picker${t}`, signIn: true });
    const [role] = await db
      .insert(roles)
      .values({ name: `Picker ${t}` })
      .returning({ id: roles.id });
    await db.insert(rolePermissions).values(
      ["edit-all-calendars", "manage-the-store"].map((permission) => ({
        roleId: role!.id,
        permission,
      })),
    );
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
    return officer;
  }

  test("Confirm Tab reaches an event's Add file dialog picker and a store item's photo picker once, on the button in sight, which Enter and Space use to open the file chooser", async ({
    context,
    page,
  }, testInfo) => {
    const officer = await makeOfficer();
    await signIn(context, officer.email);

    await page.goto("/events/new");
    await click(page.getByRole("button", { name: "Add file" }).first());
    const choose = page
      .getByRole("dialog", { name: "Add file" })
      .getByRole("button", {
        name: isPhone(page) ? "Choose files" : "choose files",
        exact: true,
      });
    await expectOneTabStop(page, choose);
    await shot(page, testInfo, "add-file-dialog-keyboard");
    await expectKeysOpenChooser(page, choose);

    await page.goto("/store");
    await click(
      page
        .getByRole("link", { name: "New item" })
        .or(page.getByRole("button", { name: "New item" }))
        .first(),
    );
    const add = page.getByRole("button", { name: "Add photo", exact: true });
    await expectOneTabStop(page, add);
    await shot(page, testInfo, "store-photo-keyboard");
    await expectKeysOpenChooser(page, add);
  });

  test("Confirm choosing the cover image's line in a post's list of problems puts the focus on the cover's button in sight", async ({
    browser,
    context,
    page,
  }, testInfo) => {
    const writer = await makeWriter();
    await signIn(context, writer.email);
    await page.goto("/blog/new");
    const chooser = page.waitForEvent("filechooser");
    await click(
      page
        .getByRole("button", { name: /^choose (a )?file$/i })
        .filter({ visible: true }),
    );
    await (await chooser).setFiles(await photo(browser));
    const crop = page.getByRole("dialog", { name: "Crop the cover" });
    await click(crop.getByRole("button", { name: "Save cover" }));
    await expect(crop).toBeHidden();
    await page.getByLabel("Cover description").fill("A flyer");
    await titleField(page).fill(`Picker ${tag()}`);
    await expectSaved(page);

    // HQ loses the uploaded image, so submitting is refused on the cover.
    await getDb().$client.query(
      "update stored_files set confirmed_at = null where uploaded_by = $1 and kind = 'blog-image'",
      [writer.id],
    );
    await click(button(page, "Submit for approval"));
    await click(page.getByRole("link", { name: /^Cover image: / }));
    await expect(
      page.getByRole("button", { name: "Replace", exact: true }),
    ).toBeFocused();
    await shot(page, testInfo, "cover-problem-focus");
  });
});
