import { deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { textContrast } from "./contrast-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// The chapter settings screen and the menu, screens. The behaviour of hiding, moving and links, the phone-tab rule, the
// server refusals and the logo action is in menu-and-logo.test.ts (Vitest).
//
// SHARED STATE: every spec runs in parallel against one seeded database and
// shell-navigation.spec.ts asserts the exact menu. These tests therefore
// only look and try invalid input: nothing is saved, hidden, moved or added,
// so there is nothing to restore. (The one upload below is never saved; the logo errors
// happen in the browser, before any upload.)
//
// Manual checks: hiding a page also removes its home block (no home blocks
// yet); dragging with the mouse and the keyboard on the handle; a non-square
// logo shows "Your logo isn't square, so HQ fits it inside the square.".

needsDatabase();

const GENERAL = "/settings/chapter/general";
const MENU = "/settings/chapter/menu";

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let c = 0xffffffff;
  for (const b of body) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE((c ^ 0xffffffff) >>> 0);
  return Buffer.concat([head, body, tail]);
}
/** A valid, transparent PNG. */
function png(w: number, h: number) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.alloc((w * 4 + 1) * h))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const main = (page: Page) => page.getByRole("main");

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("App name", { exact: true })).toHaveCount(0);
}

test("Confirm Settings lists the Chapter groups General and Menu for a member who can open them", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .getByText("Chapter", { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const general = main(page)
    .getByRole("link", { name: /General/ })
    .first();
  const menu = main(page).getByRole("link", { name: /^Menu/ }).first();
  await expect(general).toBeVisible();
  await expect(menu).toBeVisible();
  if (isPhone(page)) {
    // Phones list each group with its summary line.
    await expect(general).toContainText(/App · .+/);
    await expect(menu).toContainText(/\d+ pages/);
  }
  await shot(page, testInfo, "settings-chapter-groups");
  await click(general);
  await expect(page).toHaveURL(/\/settings\/chapter\/general$/);
});

test("Confirm a member without the permissions is shown no Chapter groups and gets no access to the group addresses", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec); // exec board: no Change the menu / chapter settings
  await page.goto("/settings");
  await expect(main(page).getByRole("link", { name: /^General/ })).toHaveCount(
    0,
  );
  await expect(main(page).getByRole("link", { name: /^Menu/ })).toHaveCount(0);
  await expectNoAccess(page, GENERAL);
  await expectNoAccess(page, MENU);
});

test("Confirm a member with no grants gets no access to the group addresses", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await expectNoAccess(page, GENERAL);
  await expectNoAccess(page, MENU);
});

test("Confirm General shows the app name, time zone, logo and chapter color fields, and the preview shows the name as typed", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);
  await expect(
    page.getByRole("heading", { name: "General" }).first(),
  ).toBeVisible();
  const name = page.getByLabel("App name", { exact: true });
  await expect(name).toBeVisible();
  await expect(page.getByLabel("Time zone")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload logo" })).toBeVisible();
  await expect(
    page.getByText(
      "A PNG with a transparent background, at least 512 × 512 pixels.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Chapter color")).toBeVisible();
  await expect(
    page.getByText(
      "Used only for the logo mark, the app icon and the installed app's opening screen.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Preview", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "What members call the app. It shows in the menu, on the sign-in page, in every email and in the browser tab. The system admin can change it too.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();

  await name.fill("Delta");
  // The preview strip shows the name as typed, with nothing added.
  await expect(page.getByText("Delta", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Delta App")).toHaveCount(0);
  await shot(page, testInfo, "settings-general");
});

test("Confirm the color picker shows a focus ring around its swatch when the keyboard is on it, and none before", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);
  const picker = page.getByLabel("Open the color picker");
  // The input itself can't be seen; the swatch beside it is what's on screen.
  const swatch = picker.locator("xpath=following-sibling::*[@aria-hidden]");
  const outline = () =>
    swatch.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        style: style.outlineStyle,
        width: style.outlineWidth,
        offset: style.outlineOffset,
        color: style.outlineColor,
      };
    });
  const ringColor = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--focus-ring)";
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  await expect(swatch).toBeVisible();
  expect((await outline()).style).toBe("none");

  // Back from the hex field, the next field along.
  await page.getByLabel("Chapter color").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(picker).toBeFocused();
  await expect
    .poll(outline)
    .toEqual({ style: "solid", width: "2px", offset: "2px", color: ringColor });
  await shot(page, testInfo, "color-picker-focus");

  await page.keyboard.press("Tab");
  await expect(picker).not.toBeFocused();
  await expect.poll(async () => (await outline()).style).toBe("none");
});

test("Confirm General refuses an empty name, a name over 24 characters and a wrong color, and saves nothing", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);
  const name = page.getByLabel("App name", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });

  await name.fill("");
  await click(save);
  await expect(page.getByText("Enter the app's name.")).toBeVisible();

  await name.fill("x".repeat(25));
  await click(save);
  await expect(
    page.getByText(
      "Keep the name to 24 characters or fewer, so it fits the menu.",
    ),
  ).toBeVisible();

  await page.getByLabel("Chapter color").fill("red");
  await click(save);
  await expect(page.getByText("Enter a color like #003087.")).toBeVisible();
  await expect(page.getByText("Saved.")).toHaveCount(0);
});

test("Confirm the logo field refuses a file that isn't a PNG, and a PNG under 512 × 512, with the screen's messages", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);

  const choose = async (file: {
    name: string;
    mimeType: string;
    buffer: Buffer;
  }) => {
    const chooser = page.waitForEvent("filechooser");
    await click(page.getByRole("button", { name: "Upload logo" }));
    await (await chooser).setFiles(file);
  };

  await choose({
    name: "logo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]),
  });
  await expect(
    page.getByText(
      "Choose a PNG file. PNGs keep the logo's transparent background.",
    ),
  ).toBeVisible();

  await choose({
    name: "small.png",
    mimeType: "image/png",
    buffer: png(300, 300),
  });
  await expect(
    page.getByText(
      "This logo is 300 × 300 pixels. Choose one at least 512 × 512.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "settings-logo-too-small");
});

test("Confirm Menu has a box per group with Home always first, the phone tabs after it, and Membership and Groups and positions always shown", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(MENU);
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: "Menu" }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(
      `Pages move and hide within their group. Home is always first; on phones it and the next ${switchOn("messages") ? "four" : "three"} of its group are the tabs at the bottom, and every page is in the menu.`,
    ),
  ).toBeVisible();

  for (const box of ["Your pages", "Chapter", "Officer", "Links"]) {
    await expect(
      m.getByText(box, { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
  }
  await expect(m.getByText("Always first", { exact: true })).toBeVisible();
  await expect(m.getByText("Phone tab", { exact: true })).toHaveCount(
    switchOn("messages") ? 4 : 3,
  );

  // Rows in menu order, top to bottom.
  const order = [
    "Home",
    "Events",
    "Requirements",
    "What I owe",
    ...(switchOn("messages") ? ["Messages"] : []),
    "Members",
    "Leaderboards",
    "Shared files",
    "Announcements",
    "Store",
    "Closing queue",
    ...(switchOn("calendar-reading") ? ["Free time"] : []),
    "Manage requirements",
    "Money",
    "Reports",
    "Group email",
    "Manage announcements",
    "Manage shared files",
    "Membership",
    "Groups and positions",
  ];
  let previous = -1;
  for (const label of order) {
    // The settings side nav also lists "Money"; look only at the menu's rows.
    const row = m
      .getByText(label, { exact: true })
      .and(page.locator(":not(nav[aria-label='Settings'] *)"))
      .first();
    await expect(row, label).toBeVisible();
    const y = (await row.boundingBox())!.y;
    expect(y, `${label} after the one before`).toBeGreaterThan(previous);
    previous = y;
  }

  // The Admin group isn't here.
  await expect(m.getByText("Permissions", { exact: true })).toHaveCount(0);
  await expect(m.getByText("Audit log", { exact: true })).toHaveCount(0);

  // Two pages can't be hidden: their switches are on and disabled.
  await expect(
    m.getByText("Always shown, to people with its permission"),
  ).toHaveCount(2);
  const locked = m.getByRole("switch", { disabled: true });
  await expect(locked).toHaveCount(2);
  for (const sw of await locked.all()) await expect(sw).toBeChecked();

  // Links start empty.
  await expect(
    m.getByText(
      "No links yet. Links show in every member's menu, under Links.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "settings-menu");
});

test("Confirm the link form refuses a name over 30 characters and an address that isn't http or https, and adds nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(MENU);
  await click(main(page).getByRole("button", { name: "Add link" }));
  const dialog = page.getByRole("dialog", { name: "Add a link" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText("As it shows in the menu, like Discord."),
  ).toBeVisible();

  await dialog.getByLabel("Name").fill("x".repeat(31));
  await dialog.getByLabel("Address").fill("ftp://example.test/file");
  await click(dialog.getByRole("button", { name: "Add link" }));
  await expect(
    dialog.getByText("Keep the name to 30 characters or fewer."),
  ).toBeVisible();
  await expect(
    dialog.getByText("Enter an address that starts with https:// or http://."),
  ).toBeVisible();
  await shot(page, testInfo, "settings-menu-link-form-errors");

  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText(/^No links yet\./)).toBeVisible();
  // The final axe scan counts a row half under the sticky app bar (or the
  // fixed tab bar) as too small, so leave the page scrolled to the top.
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm the Remove logo button's text is readable in dark mode, resting and hovered", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);
  // Uploaded but never saved, so the chapter's logo doesn't change.
  const chooser = page.waitForEvent("filechooser");
  await click(page.getByRole("button", { name: "Upload logo" }));
  await (
    await chooser
  ).setFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: png(512, 512),
  });
  const remove = page.getByRole("button", { name: "Remove logo" });
  await expect(remove).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  expect
    .soft(await textContrast(remove), "resting")
    .toBeGreaterThanOrEqual(4.5);
  await remove.hover();
  expect(await textContrast(remove), "hovered").toBeGreaterThanOrEqual(4.5);
  await shot(page, testInfo, "dark-remove-logo");
});
