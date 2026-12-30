import { deflateSync } from "node:zlib";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
  keepRows,
} from "./chapter-settings-helpers";
import { click, isPhone, needsDatabase, SEEDED, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";

// The system admin's Settings > Name and logo page (/system/settings/name-and-logo)
// and the chapter's Settings > General "App name", which are one saved value.
//
// Assumptions the build must meet:
// - The system admin's Settings lists "Name and logo" under "The app".
// - The page has a text field "App name", "Upload logo" and (with a logo)
//   "Remove logo" buttons, a text field for the color (its label contains
//   "color"), "Save changes" and "Cancel". Saving shows the toast
//   "Saved. The menu and browser tab show it now."
// - A heading "Preview, before you save" over a light and a dark tile; each
//   shows the name and an "App icon" caption. A heading "When members see it".
// - The sign-in page (/sign-in) draws the mark as the app name's first letter
//   when there is no logo; the name is shown whole.
// - Icons are found through the manifest and the page's links, as in
//   the installable app's tests do. The maskable 512 icon is full bleed, so its
//   corner is the chapter color, with the letter mark or a logo.
// - A logo is a transparent PNG, and the chapter color is behind it wherever it
//   is behind the letter. White there would leave a chapter's logo ringed in
//   white and the color field doing nothing. The monochrome icon stays
//   transparent around its letter.
// - The audit log's actor kind for the system admin is "system-admin".
//
// Chapter-wide settings: every test holds the exclusive lock, and puts the
// name, color and logo back.

needsDatabase();
test.use({ actionTimeout: 10_000 });

const PAGE = "/system/settings/name-and-logo";
const GENERAL = "/settings/chapter/general";
const BLUE = "#0033ab";
const GOLD = "#f7b512";
const SAVED = "Saved. The menu and browser tab show it now.";
const LEAVE_TITLE = "Leave without saving?";

let release: (() => Promise<void>) | undefined;
let restoreRows: (() => Promise<void>) | undefined;
let restoreLogo: (() => Promise<void>) | undefined;
let originalName: string | undefined;

test.beforeEach(async ({}, testInfo) => {
  testInfo.setTimeout(240_000);
  release = await holdChapterSettings(testInfo, "exclusive");
  restoreRows = await keepGeneralSettings();
  restoreLogo = await keepRows(["logoFileKey"]);
  originalName = undefined;
});

test.afterEach(async ({ browser }) => {
  try {
    // Saving the name again through the app makes the pages that were made in
    // advance show it again; the rows are put back after, so a name that was
    // never saved as its own row is not left saved as one.
    if (originalName) {
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        await asSystemAdmin(page, async () => {
          await page.goto(PAGE);
          await page.getByLabel("App name").fill(originalName!);
          await click(page.getByRole("button", { name: "Save changes" }));
          await expect(page.getByText(SAVED)).toBeVisible();
        });
      } finally {
        await context.close();
      }
    }
    await restoreRows?.();
    await restoreLogo?.();
  } finally {
    await release?.();
    release = restoreRows = restoreLogo = undefined;
  }
});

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
/** A valid PNG: fully transparent, or with its middle half painted this color. */
function transparentPng(size: number, middle?: string) {
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  if (middle) {
    const rgba = Buffer.from(`${middle.slice(1)}ff`, "hex");
    for (let y = size / 4; y < (size * 3) / 4; y++)
      for (let x = size / 4; x < (size * 3) / 4; x++)
        rgba.copy(pixels, y * (size * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const nameField = (page: Page) => page.getByLabel("App name");
const colorField = (page: Page) =>
  // The hex field ("Color", or "Chapter color" on General), not the swatch's picker.
  // On a phone the settings index keeps a hidden copy of the form mounted, so the
  // duplicate ids can double the accessible name ("Color Color").
  page.getByRole("textbox", {
    name: /^(chapter )?color( (chapter )?color)?$/i,
  });
const saveButton = (page: Page) =>
  page.getByRole("button", { name: "Save changes" });

async function openPage(page: Page) {
  await page.goto(PAGE);
  await expect(nameField(page)).toBeVisible();
  originalName ??= await nameField(page).inputValue();
}

async function saveAndSeeToast(page: Page) {
  await click(saveButton(page));
  await expect(page.getByText(SAVED)).toBeVisible();
}

async function chooseLogo(page: Page, middle?: string) {
  const chooser = page.waitForEvent("filechooser");
  await click(page.getByRole("button", { name: "Upload logo" }));
  await (
    await chooser
  ).setFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: transparentPng(512, middle),
  });
  await expect(page.getByRole("button", { name: "Remove logo" })).toBeVisible();
}

async function removeLogoIfAny(page: Page) {
  const remove = page.getByRole("button", { name: "Remove logo" });
  if (!(await remove.isVisible())) return;
  await click(remove);
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .getByRole("button", { name: "Remove logo" });
  if (await confirm.isVisible()) await click(confirm);
  await expect(remove).toHaveCount(0);
}

type Manifest = {
  name: string;
  short_name: string;
  background_color: string;
  icons: { src: string; sizes?: string; purpose?: string }[];
};

async function manifestOf(page: Page): Promise<Manifest> {
  const href = await page
    .locator('link[rel="manifest"]')
    .getAttribute("href", { timeout: 5_000 });
  const res = await page.request.get(new URL(href!, page.url()).href);
  expect(res.ok()).toBe(true);
  return (await res.json()) as Manifest;
}

function maskable512(page: Page, m: Manifest) {
  const icon = m.icons.find(
    (i) =>
      i.sizes === "512x512" &&
      (i.purpose ?? "any").split(/\s+/).includes("maskable"),
  );
  expect(icon, "manifest has a 512px maskable icon").toBeTruthy();
  return new URL(icon!.src, page.url()).href;
}

/** Reads an icon file as a picture: its corner and how much of its middle is not the corner's color. */
async function lookAt(page: Page, url: string) {
  const res = await page.request.get(url);
  expect(res.ok(), `${url} loads`).toBe(true);
  const bytes = (await res.body()).toString("base64");
  return page.evaluate(async (b64) => {
    const raw = atob(b64);
    const blob = new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], {
      type: "image/png",
    });
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const hex = (x: number, y: number) => {
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return (
        "#" + [r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("")
      );
    };
    const corner = hex(2, 2);
    // The middle fifth of the square, where a letter or logo is drawn.
    const w = Math.round(bitmap.width / 5);
    const x0 = Math.round((bitmap.width - w) / 2);
    const data = ctx.getImageData(x0, x0, w, w).data;
    let different = 0;
    for (let i = 0; i < data.length; i += 4) {
      const px =
        "#" +
        [data[i], data[i + 1], data[i + 2]]
          .map((v) => v!.toString(16).padStart(2, "0"))
          .join("");
      if (px !== corner) different++;
    }
    return { corner, different, size: bitmap.width };
  }, bytes);
}

/**
 * The colors of a picture at these points, each given as a fraction of its width
 * and height, as "#rrggbb", or "clear" where nothing is painted.
 */
function colorsAt(page: Page, picture: Buffer, points: [number, number][]) {
  return page.evaluate(
    async ({ b64, points }) => {
      const raw = atob(b64);
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], {
          type: "image/png",
        }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) => {
        const [r, g, b, a] = ctx.getImageData(
          Math.floor(x * bitmap.width),
          Math.floor(y * bitmap.height),
          1,
          1,
        ).data;
        return a === 0
          ? "clear"
          : "#" +
              [r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("");
      });
    },
    { b64: picture.toString("base64"), points },
  );
}

async function fileAt(page: Page, url: string) {
  const res = await page.request.get(url);
  expect(res.ok(), `${url} loads`).toBe(true);
  return res.body();
}

/** The address of every full-color icon the app offers, by what it is. */
async function fullColorIcons(page: Page) {
  await page.goto("/sign-in");
  const manifest = await manifestOf(page);
  const found: Record<string, string> = {};
  for (const i of manifest.icons) {
    const purpose = i.purpose ?? "any";
    if (purpose !== "monochrome") found[`${purpose} ${i.sizes}`] = i.src;
  }
  for (const [what, selector] of [
    ["Apple touch icon", 'link[rel="apple-touch-icon"]'],
    ["32px favicon", 'link[rel~="icon"][sizes="32x32"]'],
    ["16px favicon", 'link[rel~="icon"][sizes="16x16"]'],
  ] as const)
    found[what] = (await page.locator(selector).first().getAttribute("href"))!;
  found["sign-in page mark"] = (await page
    .locator(".logo-mark img")
    .first()
    .getAttribute("src"))!;
  expect(Object.keys(found)).toHaveLength(8);
  return Object.entries(found).map(
    ([what, src]) => [what, new URL(src, page.url()).href] as const,
  );
}

/**
 * What a person sees of a logo on screen: the color around its painted middle
 * (and in the frame around it, where the frame is bigger than the picture) and
 * the color of the middle itself.
 */
async function logoAsSeen(page: Page, img: Locator) {
  const frame = img.locator("..");
  await frame.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [outer, inner] = [await frame.boundingBox(), await img.boundingBox()];
  const points: [number, number][] = [
    [0.5, 0.5],
    [0.5, 0.17],
  ];
  // A few pixels in from the frame's edge, clear of its thin outline.
  if (outer!.width - inner!.width >= 6) points.push([0.5, 2.5 / outer!.height]);
  const [middle, ...around] = await colorsAt(
    page,
    await frame.screenshot({ scale: "css", animations: "disabled" }),
    points,
  );
  return { middle, around: [...new Set(around)].join(" ") };
}

/** Every logo picture in these places shows its own mark with this color around it. */
async function expectLogosOn(
  page: Page,
  places: { where: Locator; pictures: number }[],
  color: string,
) {
  for (const { where, pictures } of places) {
    const imgs = where.locator("img");
    await expect(imgs).toHaveCount(pictures);
    for (let n = 0; n < pictures; n++)
      await expect
        .poll(() => logoAsSeen(page, imgs.nth(n)), {
          message: `logo picture ${n + 1} of ${pictures} on ${color}`,
          timeout: 10_000,
        })
        .toEqual({ middle: GOLD, around: color });
  }
}

/** Opens the sign-in page until it shows this name, as the pages made in advance are made again after a save. */
async function signInPageShows(page: Page, name: string) {
  await expect(async () => {
    await page.goto("/sign-in");
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000 });
}

/** The sign-in page's mark is a picture: its address, how it looks, and its bytes (to tell two pictures apart). */
async function signInMark(page: Page) {
  await page.goto("/sign-in");
  const img = page.locator(".logo-mark img").first();
  await expect(img).toHaveAttribute("src", /mark-96\.png/);
  const url = new URL((await img.getAttribute("src"))!, page.url()).href;
  const look = await lookAt(page, url);
  const bytes = (await (await page.request.get(url)).body()).toString("base64");
  return { look, bytes };
}

async function iconAfterSave(page: Page) {
  await page.goto("/sign-in");
  return lookAt(page, maskable512(page, await manifestOf(page)));
}

async function askToLeave(page: Page) {
  if (isPhone(page)) {
    await click(page.getByRole("banner").getByRole("link").first());
  } else {
    await click(
      page.getByRole("navigation").getByRole("link", { name: /^Alerts/ }),
    );
  }
}

const leaveDialog = (page: Page) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: LEAVE_TITLE });

async function proven(page: Page, testInfo: TestInfo, name: string) {
  await checkAccessibility(page);
  await shot(page, testInfo, name);
}

test("Confirm system Settings lists Name and logo under The app, and the page shows the App name, logo and color fields, the preview and when members see each change", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto("/system/settings");
    await expect(
      page
        .getByText("The app", { exact: true })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    const link = page
      .getByRole("main")
      .getByRole("link", { name: /^Name and logo/ })
      .or(
        page
          .getByRole("navigation")
          .getByRole("link", { name: /^Name and logo/ }),
      )
      .first();
    await click(link);
    await expect(page).toHaveURL(/\/system\/settings\/name-and-logo$/);

    await expect(nameField(page).filter({ visible: true })).toBeVisible();
    await expect(
      page
        .getByText(
          "What members call the app. It shows in the menu, on the sign-in page, in every email and in the browser tab.",
        )
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: "Upload logo" })
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(colorField(page).filter({ visible: true })).toBeVisible();
    await expect(
      page
        .getByRole("heading", { name: "Preview, before you save" })
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page.getByText("App icon").filter({ visible: true }).first(),
    ).toBeVisible();

    await expect(
      page
        .getByRole("heading", { name: "When members see it" })
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText("Menu, sign-in page and browser tab")
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText("At once, the next time a page opens.")
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page.getByText("From the next email sent.").filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText(
          "When the phone next checks, usually within a day. Some phones only after the app is added again.",
        )
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page
        .getByText(
          "Admins can change these too, in the chapter's Settings › General. It's the same name and logo.",
        )
        .filter({ visible: true }),
    ).toBeVisible();
    await proven(page, testInfo, "name-and-logo-page");
  });
});

test("Confirm the page refuses an empty name, a name over 24 characters and a wrong color, saves nothing, and takes a name of exactly 24 characters", async ({
  page,
}) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await nameField(page).fill("");
    await click(saveButton(page));
    await expect(page.getByText("Enter the app's name.")).toBeVisible();

    await nameField(page).fill("x".repeat(25));
    await click(saveButton(page));
    await expect(
      page.getByText(
        "Keep the name to 24 characters or fewer, so it fits the menu.",
      ),
    ).toBeVisible();

    await nameField(page).fill("Valid Name");
    await colorField(page).fill("red");
    await click(saveButton(page));
    await expect(page.getByText("Enter a color like #003087.")).toBeVisible();
    await expect(page.getByText(SAVED)).toHaveCount(0);

    await colorField(page).fill("#003087");
    const exactly24 = "Twenty Four Letters Long";
    expect(exactly24).toHaveLength(24);
    await nameField(page).fill(exactly24);
    await saveAndSeeToast(page);
    await page.reload();
    await expect(nameField(page)).toHaveValue(exactly24);
  });
});

test("Confirm saving a name shows the whole name, with no App added, on the sign-in page, the browser tab and the install manifest", async ({
  context,
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await nameField(page).fill("Quill Society");
    await saveAndSeeToast(page);

    await signInPageShows(page, "Quill Society");
    await expect(page).toHaveTitle(/Quill Society/);
    await expect(page.getByText("Quill Society App")).toHaveCount(0);
    const manifest = await manifestOf(page);
    expect(manifest.name).toBe("Quill Society");
    // Longer than 12 characters, so the short name is "App".
    expect(manifest.short_name).toBe("App");

    // The menu a member sees.
    await signIn(context, SEEDED.admin);
    await page.goto("/");
    const written = page
      .getByText("Quill Society", { exact: true })
      .filter({ visible: true })
      .first();
    if (isPhone(page)) {
      // On a phone the menu opens from the app bar.
      await click(page.getByRole("button", { name: "Open menu" }));
      await expect(written).toBeVisible();
      await shot(page, testInfo, "name-in-menu");
    } else {
      // The desktop sidebar shows the logo mark alone, so the name is the home
      // link's, and isn't written there.
      const sidebar = page.getByRole("navigation", { name: "Menu" });
      const home = sidebar.getByRole("link", {
        name: "Quill Society, home",
        exact: true,
      });
      await expect(home).toBeVisible();
      await expect(home).toHaveAttribute("href", "/");
      await expect(sidebar).not.toContainText("Quill Society");
      await shot(page, testInfo, "name-in-menu");

      // A tablet's app bar keeps the name written beside the mark.
      await page.setViewportSize({ width: 820, height: 1180 });
      await expect(
        page.getByRole("banner").getByText("Quill Society", { exact: true }),
      ).toBeVisible();
    }
  });
});

test("Confirm the preview follows the name and color as they are typed and a chosen logo, before anything is saved", async ({
  browser,
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    const before = originalName!;
    await nameField(page).fill("Zephyr Club");
    await colorField(page).fill("#aa3311");
    // Both tiles (light and dark) and the tab show it.
    await expect(
      page.getByText("Zephyr Club", { exact: true }),
    ).not.toHaveCount(0);
    await expect(page.getByText("Z", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Using the letter mark")).toBeVisible();

    await chooseLogo(page);
    await expect(page.getByText("Using the letter mark")).toHaveCount(0);
    await shot(page, testInfo, "name-and-logo-preview");

    // Nothing was saved: a fresh visitor still sees the old name.
    const other = await (await browser.newContext()).newPage();
    await other.goto("/sign-in");
    await expect(
      other.getByText(before, { exact: true }).first(),
    ).toBeVisible();
    await expect(other.getByText("Zephyr Club")).toHaveCount(0);
    await other.context().close();
  });
});

test("Confirm without a logo the sign-in page and every icon file show the first letter of the name on the chapter color, and no HQ", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    // Start with no logo.
    await getDb().$client.query(
      "delete from chapter_settings where name = 'logoFileKey'",
    );
    await page.reload();
    await removeLogoIfAny(page);
    await nameField(page).fill("Zephyr Club");
    await colorField(page).fill("#aa3311");
    await saveAndSeeToast(page);

    await signInPageShows(page, "Zephyr Club");
    await expect(page.getByText("HQ", { exact: true })).toHaveCount(0);
    await shot(page, testInfo, "letter-mark-sign-in");
    const zMark = await signInMark(page);
    expect(zMark.look.size).toBe(96);
    expect(zMark.look.corner).toBe("#aa3311");
    expect(
      zMark.look.different,
      "the sign-in mark draws the letter",
    ).toBeGreaterThan(5);

    const zIcon = await iconAfterSave(page);
    expect(zIcon.corner).toBe("#aa3311");
    expect(zIcon.different, "the letter is drawn").toBeGreaterThan(50);
    for (const [selector, size] of [
      ['link[rel="apple-touch-icon"]', 180],
      ['link[rel~="icon"][sizes="32x32"]', 32],
    ] as const) {
      const href = await page.locator(selector).first().getAttribute("href");
      const look = await lookAt(page, new URL(href!, page.url()).href);
      expect(look.size).toBe(size);
      expect(look.different, `${selector} draws the letter`).toBeGreaterThan(0);
    }

    // Another first letter draws another picture.
    await page.goto(PAGE);
    await nameField(page).fill("Yonder Club");
    await saveAndSeeToast(page);
    await signInPageShows(page, "Yonder Club");
    const yMark = await signInMark(page);
    expect(yMark.look.corner).toBe("#aa3311");
    expect(yMark.look.different).toBeGreaterThan(5);
    expect(yMark.bytes, "another first letter draws another mark").not.toBe(
      zMark.bytes,
    );
    const yIcon = await iconAfterSave(page);
    expect(yIcon.corner).toBe("#aa3311");
    expect(yIcon.different).toBeGreaterThan(50);
  });
});

test("Confirm changing the color makes the icons again under new addresses, in the new color", async ({
  page,
}) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await removeLogoIfAny(page);
    await colorField(page).fill("#118833");
    await saveAndSeeToast(page);
    await page.goto("/sign-in");
    const first = maskable512(page, await manifestOf(page));
    expect((await lookAt(page, first)).corner).toBe("#118833");

    await page.goto(PAGE);
    await colorField(page).fill("#3311aa");
    await saveAndSeeToast(page);
    await expect(async () => {
      await page.goto("/sign-in");
      const next = maskable512(page, await manifestOf(page));
      expect(next).not.toBe(first);
      expect((await lookAt(page, next)).corner).toBe("#3311aa");
    }).toPass({ timeout: 60_000 });
  });
});

test("Confirm an uploaded transparent logo sits on the chapter color, never white, in the menu, every icon and the opening screen, and removing it brings the letter mark back", async ({
  context,
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await colorField(page).fill(BLUE);
    await chooseLogo(page, GOLD);
    await saveAndSeeToast(page);
    await expect(async () => {
      expect((await iconAfterSave(page)).corner).toBe(BLUE);
    }).toPass({ timeout: 60_000 });
    expect((await manifestOf(page)).background_color.toLowerCase()).toBe(BLUE);
    await expect(page.getByText("HQ", { exact: true })).toHaveCount(0);

    for (const [what, url] of await fullColorIcons(page)) {
      // The top and left edges, the clear space around the logo, and the logo.
      const [top, left, around, middle] = await colorsAt(
        page,
        await fileAt(page, url),
        [
          [0.5, 0],
          [0, 0.5],
          [0.5, 0.2],
          [0.5, 0.5],
        ],
      );
      expect
        .soft({ top, left, around, middle }, what)
        .toEqual({ top: BLUE, left: BLUE, around: BLUE, middle: GOLD });
    }

    const monochrome = (await manifestOf(page)).icons.find(
      (i) => i.purpose === "monochrome",
    )!;
    expect(
      await colorsAt(
        page,
        await fileAt(page, new URL(monochrome.src, page.url()).href),
        [[0, 0]],
      ),
      "the monochrome icon keeps a transparent background",
    ).toEqual(["clear"]);

    // The mark in the menu a member sees.
    await signIn(context, SEEDED.admin);
    await page.goto("/");
    if (isPhone(page))
      await click(page.getByRole("button", { name: "Open menu" }));
    // On a phone the open drawer covers the app bar's mark, so read its own.
    const menu = isPhone(page) ? page.getByRole("dialog") : page;
    const mark = menu.locator(".logo-mark img").filter({ visible: true });
    await expect(mark.first()).toBeVisible();
    await expect
      .poll(() => logoAsSeen(page, mark.first()))
      .toEqual({ middle: GOLD, around: BLUE });
    await shot(page, testInfo, "logo-on-chapter-color-menu");

    await page.goto("/sign-in");
    const withLogo = (await manifestOf(page)).icons.map((i) => i.src);
    await page.goto(PAGE);
    await expect(
      page.getByRole("button", { name: "Remove logo" }),
    ).toBeVisible();
    await removeLogoIfAny(page);
    await saveAndSeeToast(page);
    await expect(async () => {
      const icon = await iconAfterSave(page);
      expect(icon.corner).toBe(BLUE);
      expect(icon.different, "the letter is drawn").toBeGreaterThan(50);
      // Only the logo changed, and phones fetch an icon again only when its
      // address is new.
      for (const { src } of (await manifestOf(page)).icons)
        expect(withLogo).not.toContain(src);
    }).toPass({ timeout: 60_000 });
    await shot(page, testInfo, "logo-removed-letter-mark");
  });
});

test("Confirm both previews and the logo thumbnail show the chosen logo on the color as it is typed, before anything is saved", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "the colors are the same at every width");
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await chooseLogo(page, GOLD);
    const places = [
      // In each of light and dark: the menu, the app icon and the browser tab.
      {
        where: page.getByRole("region", { name: "Preview, before you save" }),
        pictures: 6,
      },
      {
        where: page.getByRole("group", { name: "Logo", exact: true }),
        pictures: 1,
      },
    ];
    for (const color of [BLUE, "#aa3311"]) {
      await colorField(page).fill(color);
      await expectLogosOn(page, places, color);
    }
    await shot(page, testInfo, "logo-preview-on-color");
  });
});

test("Confirm the General settings' logo thumbnail and preview show the chosen logo on the chapter color as it is typed, before anything is saved", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "the colors are the same at every width");
  await signIn(context, SEEDED.admin);
  await page.goto(GENERAL);
  await chooseLogo(page, GOLD);
  const places = [
    {
      where: page.getByRole("group", { name: "Logo", exact: true }),
      pictures: 1,
    },
    // The preview strip: the box holding the word "Preview".
    {
      where: page.getByText("Preview", { exact: true }).locator(".."),
      pictures: 1,
    },
  ];
  for (const color of [BLUE, "#aa3311"]) {
    await colorField(page).fill(color);
    await expectLogosOn(page, places, color);
  }
  await shot(page, testInfo, "general-logo-preview-on-color");
});

test("Confirm the page works on a copy with no members, since the system admin is not a member", async ({
  page,
}) => {
  await asSystemAdmin(page, async (admin) => {
    const { rows } = await getDb().$client.query(
      `select count(*)::int as n from "user" where lower(email) = lower($1)`,
      [admin.email],
    );
    expect((rows[0] as { n: number }).n).toBe(0);
    await openPage(page);
    await nameField(page).fill("Solo Admin Co");
    await saveAndSeeToast(page);
    await page.reload();
    await expect(nameField(page)).toHaveValue("Solo Admin Co");
  });
});

test("Confirm the name saved here is the General settings' App name, and one saved in General shows here", async ({
  context,
  page,
}) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await nameField(page).fill("Shared Name One");
    await saveAndSeeToast(page);

    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    await expect(nameField(page)).toHaveValue("Shared Name One");
    await expect(
      page.getByText(
        "What members call the app. It shows in the menu, on the sign-in page, in every email and in the browser tab. The system admin can change it too.",
      ),
    ).toBeVisible();
    await nameField(page).fill("Shared Name Two");
    await click(saveButton(page));
    await expect(page.getByText(/^Saved/).first()).toBeVisible();

    await page.goto(PAGE);
    await expect(nameField(page)).toHaveValue("Shared Name Two");
    await signInPageShows(page, "Shared Name Two");
  });
});

test("Confirm leaving with unsaved changes asks first, Keep editing keeps what was typed, and Leave discards it", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    const before = originalName!;
    await nameField(page).fill("Unsaved Name");
    await askToLeave(page);
    const dialog = leaveDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      "Your changes to the name and logo won't be saved.",
    );
    await shot(page, testInfo, "leave-question");

    await click(dialog.getByRole("button", { name: "Keep editing" }));
    await expect(dialog).toHaveCount(0);
    await expect(nameField(page)).toHaveValue("Unsaved Name");

    await askToLeave(page);
    await click(
      leaveDialog(page).getByRole("button", { name: "Leave", exact: true }),
    );
    await expect(page).not.toHaveURL(/name-and-logo/);
    await page.goto(PAGE);
    await expect(nameField(page)).toHaveValue(before);
  });
});

test("Confirm leaving with nothing changed does not ask", async ({ page }) => {
  await asSystemAdmin(page, async () => {
    await openPage(page);
    await askToLeave(page);
    await expect(page).not.toHaveURL(/name-and-logo/);
    await expect(leaveDialog(page)).toHaveCount(0);
  });
});

test("Confirm saving a new name and a new logo each add an audit log entry that says the system admin made it and what changed", async ({
  context,
  page,
}, testInfo) => {
  await asSystemAdmin(page, async (admin) => {
    await openPage(page);
    const started = new Date();
    await nameField(page).fill("Audited Name");
    await saveAndSeeToast(page);
    await chooseLogo(page);
    await saveAndSeeToast(page);

    // The first save's toast may still be showing, so wait for the entry itself.
    const entriesSince = async () => {
      const { rows } = await getDb().$client.query(
        "select summary, actor_kind from audit_log where at >= $1 order by at",
        [started],
      );
      return rows as { summary: string; actor_kind: string }[];
    };
    await expect
      .poll(async () =>
        (await entriesSince()).some((e) => /logo/i.test(e.summary)),
      )
      .toBe(true);
    const entries = await entriesSince();
    expect(entries.length).toBeGreaterThanOrEqual(2);
    // Other work in the same window (such as deleting the replaced file) may
    // write entries of its own kind; the name and logo entries are what count.
    const nameEntries = entries.filter((e) => /name/i.test(e.summary));
    const logoEntries = entries.filter((e) => /logo/i.test(e.summary));
    expect(nameEntries.length).toBeGreaterThan(0);
    expect(logoEntries.length).toBeGreaterThan(0);
    for (const e of [...nameEntries, ...logoEntries]) {
      expect(e.actor_kind, e.summary).toBe("system-admin");
    }

    await signIn(context, SEEDED.admin);
    await page.goto("/admin/audit");
    // The row names the record ("Chapter settings"); what changed is in the
    // entry's sentence, which the search finds.
    await page
      .getByRole("main")
      .getByRole("searchbox", { name: "Search changes" })
      .fill("app name");
    const nameEntry = page
      .getByRole("row")
      .or(page.getByRole("listitem"))
      .filter({ hasText: "Chapter settings" })
      // The log names a system admin by their name, or by email until they have one.
      .filter({
        hasText: new RegExp(
          [`${admin.firstName} ${admin.lastName}`, admin.email]
            .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("|"),
        ),
      })
      .first();
    await expect(nameEntry).toBeVisible();
    await click(nameEntry);
    await expect(
      page.getByRole("heading", { name: "Changed Chapter settings" }),
    ).toBeVisible();
    await shot(page, testInfo, "name-and-logo-audit");
  });
});
