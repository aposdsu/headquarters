import type { Browser, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { storedFiles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { r2URL } from "../support/ports";
import { test, expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import {
  bodyText,
  main,
  makeAccountType,
  makeMember,
  makeOfficer,
  tag,
} from "./roster-helpers";

// Profile photos, screens: choosing a photo on Edit profile, cropping it in a
// circle, saving the 512 and 128 pixel copies, and removing the photo. What the
// actions do (permissions, replacing the old pair, audit, the switch) is in
// profile-photo.test.ts (Vitest); the switched-off server is in
// profile-photo.switches-off.spec.ts.
//
// Assumed on the screen, from the approved wording: on Edit profile
// (/members/<id>/edit) a button "Add photo" (or "Change photo" once there is
// one, and then "Remove photo"); choosing a file opens a dialog named
// "Crop your photo" holding the photo (the first image in it), a slider, the
// buttons "Zoom out" and "Zoom in", "Save photo", "Cancel" and "Choose another
// photo". Saving shows the toast "Photo saved."; removing asks "Remove your
// photo?" and shows "Photo removed.".
//
// The browser sends each copy straight to the fake storage (fake-r2-server.ts)
// with a signed link. uploads() notes the keys a test's browser sent to and
// reads the stored bytes back from the fake, so the tests see exactly what HQ
// stored. The fake is shared, so tests only look at their own keys.
//
// Manual checks: the circle's 2px white border and the dimmed outside, the
// slider's look, pinch zoom on a real phone.

needsDatabase();

const MB = 1024 * 1024;
const GPS_MARKER = "GPSLatitude=34.0689N GPSLongitude=118.4452W";

type Photo = { name: string; mimeType: string; buffer: Buffer };

/** A JPEG made in a separate browser page: light colours only, so a dark pixel in a crop is an empty edge. */
async function makePhoto(
  browser: Browser,
  width: number,
  height: number,
  options: { gps?: boolean; name?: string } = {},
): Promise<Photo> {
  const scratch = await browser.newPage();
  try {
    const dataUrl = await scratch.evaluate(
      ([w, h]) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, "#ffe680");
        g.addColorStop(1, "#80e6ff");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        return canvas.toDataURL("image/jpeg", 0.95);
      },
      [width, height],
    );
    let buffer = Buffer.from(dataUrl.split(",")[1]!, "base64");
    if (options.gps) {
      const payload = Buffer.concat([
        Buffer.from("Exif\0\0"),
        Buffer.from(GPS_MARKER),
      ]);
      const segment = Buffer.alloc(4);
      segment.writeUInt16BE(0xffe1, 0);
      segment.writeUInt16BE(payload.length + 2, 2);
      buffer = Buffer.concat([
        buffer.subarray(0, 2),
        segment,
        payload,
        buffer.subarray(2),
      ]);
    }
    return {
      name: options.name ?? "IMG_0001.jpg",
      mimeType: "image/jpeg",
      buffer,
    };
  } finally {
    await scratch.close();
  }
}

/** Every marker before the image data, with the first value of the first quantisation table. */
function jpegHeader(bytes: Buffer) {
  expect(bytes.subarray(0, 2).toString("hex"), "a JPEG").toBe("ffd8");
  const markers: number[] = [];
  let firstQuant: number | null = null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff) break;
    markers.push(marker);
    if (marker === 0xdb && firstQuant === null) firstQuant = bytes[at + 5]!;
    if (marker === 0xda) break;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return { markers, firstQuant };
}

/** Size and a few pixels of a saved image, read in a separate browser page. */
async function inspect(browser: Browser, bytes: Buffer) {
  const scratch = await browser.newPage();
  try {
    return await scratch.evaluate(async (b64) => {
      const blob = await (await fetch(`data:image/jpeg;base64,${b64}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { width: w, height: h } = bitmap;
      const at = (x: number, y: number) => {
        const [r, g, bl] = ctx.getImageData(x, y, 1, 1).data;
        return 0.299 * r! + 0.587 * g! + 0.114 * bl!;
      };
      const inset = 3;
      return {
        width: w,
        height: h,
        // The four corners and the middle of each edge: an empty edge would be black here.
        edges: [
          at(inset, inset),
          at(w - 1 - inset, inset),
          at(inset, h - 1 - inset),
          at(w - 1 - inset, h - 1 - inset),
          at(w >> 1, inset),
          at(w >> 1, h - 1 - inset),
          at(inset, h >> 1),
          at(w - 1 - inset, h >> 1),
        ],
      };
    }, bytes.toString("base64"));
  } finally {
    await scratch.close();
  }
}

type Sent = { keys: string[]; read: () => Promise<Buffer[]> };

/**
 * Watches the browser's direct uploads to the fake storage and remembers the
 * keys it sent to, so a test reads back exactly its own files. `fail` makes
 * those requests fail instead.
 */
async function uploads(page: Page, fail = false): Promise<Sent> {
  const sent: Sent = {
    keys: [],
    read: async () =>
      Promise.all(
        sent.keys.map(async (key) => {
          const res = await fetch(
            `${r2URL}/__fake/object/${encodeURIComponent(key)}`,
          );
          expect(res.status, key).toBe(200);
          return Buffer.from(await res.arrayBuffer());
        }),
      ),
  };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== r2URL || request.method() !== "PUT") return;
    // The path is /<bucket>/<key>.
    sent.keys.push(
      decodeURIComponent(url.pathname.split("/").slice(2).join("/")),
    );
  });
  if (fail) {
    await page.route(
      (url) => url.origin === r2URL,
      (route) => route.abort(),
    );
  }
  return sent;
}

/**
 * A box read once the element has stopped moving: the phone's sheet slides in,
 * and a mouse press at a position read mid-slide lands on the overlay behind it.
 */
async function settledBox(target: Locator) {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await target.boundingBox());
      const same = now === last;
      last = now;
      if (!same) await new Promise((r) => setTimeout(r, 100));
      return same;
    })
    .toBe(true);
  return (await target.boundingBox())!;
}

const editPath = (id: string) => `/members/${id}/edit`;
const cropDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Crop your photo" });

/** Presses the photo button and picks the file in the device's chooser. */
async function choosePhoto(page: Page, label: RegExp, file: Photo) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(page.getByRole("button", { name: label })),
  ]);
  await chooser.setFiles(file);
}

/** Puts a member's saved photo in the database, as a finished save leaves it. */
async function seedPhoto(memberId: string) {
  const t = tag();
  for (const [belongsToType, size] of [
    ["member-photo-512", 3000],
    ["member-photo-128", 800],
  ] as const) {
    await getDb()
      .insert(storedFiles)
      .values({
        key: `profile-photo/seed-${t}-${size}`,
        bucket: "e2e",
        kind: "profile-photo",
        size,
        contentType: "image/jpeg",
        uploadedBy: memberId,
        confirmedAt: new Date(),
        belongsToType,
        belongsToId: memberId,
      });
  }
}

async function member(prefix: string) {
  const type = await makeAccountType(`Photo${tag()}`);
  return makeMember({
    firstName: "Alexandra",
    lastName: `${prefix}${tag()}`,
    signIn: true,
    typeId: type.id,
  });
}

test("Confirm a member adds a photo from Edit profile: the crop opens with its controls, saving shows 'Photo saved.' and the button becomes Change photo", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const me = await member("Quill");
  await signIn(context, me.email);
  const sent = await uploads(page);
  await page.goto(editPath(me.id));
  await expect(page.getByRole("button", { name: "Change photo" })).toHaveCount(
    0,
  );

  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 800, 600));
  const dialog = cropDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("slider")).toBeVisible();
  for (const name of [
    "Zoom out",
    "Zoom in",
    "Save photo",
    "Cancel",
    "Choose another photo",
  ]) {
    await expect(dialog.getByRole("button", { name })).toBeVisible();
  }
  await expect(
    dialog.getByText(
      "Drag to move your photo and zoom until you fit the circle. Members see what's inside it.",
    ),
  ).toBeVisible();

  // A dialog on tablet and desktop, a sheet that spans the screen on phones.
  const box = await settledBox(dialog);
  const viewport = page.viewportSize()!;
  if (isPhone(page))
    expect(box.width).toBeGreaterThanOrEqual(viewport.width - 2);
  else expect(Math.round(box.width)).toBe(480);
  await shot(page, testInfo, "crop-your-photo");

  await click(dialog.getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Change photo" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove photo" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add photo" })).toHaveCount(0);
  expect(sent.keys).toHaveLength(2);
  await shot(page, testInfo, "photo-saved");
});

test("Confirm the saved copies are a 512 and a 128 pixel square JPEG at high quality, with no GPS or other EXIF data", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Gps");
  await signIn(context, me.email);
  const sent = await uploads(page);
  const photo = await makePhoto(browser, 1600, 1200, { gps: true });
  expect(photo.buffer.includes(GPS_MARKER)).toBe(true);
  await page.goto(editPath(me.id));

  await choosePhoto(page, /^Add photo$/, photo);
  await click(cropDialog(page).getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();

  expect(sent.keys).toHaveLength(2);
  const sizes: number[] = [];
  for (const body of await sent.read()) {
    const { width, height } = await inspect(browser, body);
    expect(width).toBe(height);
    sizes.push(width);
    expect(body.includes(GPS_MARKER)).toBe(false);
    expect(body.includes("Exif")).toBe(false);
    const { markers, firstQuant } = jpegHeader(body);
    // 0xE1 is where EXIF lives (and XMP); a photo made again from pixels has none.
    expect(markers).not.toContain(0xe1);
    // Quality 92 keeps the first quantisation value small (about 3); the
    // 80 used for other images would make it about 6.
    expect(firstQuant).toBeLessThanOrEqual(4);
  }
  expect(sizes.sort((a, b) => a - b)).toEqual([128, 512]);
});

test("Confirm the crop never shows an empty edge, however far the photo is dragged, moved with the keys or zoomed out", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Edge");
  await signIn(context, me.email);
  const sent = await uploads(page);
  // A wide photo, so there is room to push it sideways but not up or down.
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 1200, 600));
  const dialog = cropDialog(page);
  const stage = dialog.getByRole("img").first();
  await expect(stage).toBeVisible();
  const slider = dialog.getByRole("slider");

  // It starts with the photo just covering the circle: the slider is at its lowest.
  const min = await slider.getAttribute("aria-valuemin");
  expect(await slider.getAttribute("aria-valuenow")).toBe(min);

  // Drag it far off to one corner, with the mouse.
  const box = await settledBox(stage);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 600, cy + 600, { steps: 8 });
  await page.mouse.up();
  // Then far the other way, with the arrow keys (8 pixels a press).
  await stage.focus();
  for (let i = 0; i < 80; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 80; i++) await page.keyboard.press("ArrowUp");
  // Zoom in, push it again, and zoom all the way back out. The wheel and the
  // keyboard zoom too.
  await click(dialog.getByRole("button", { name: "Zoom in" }));
  expect(Number(await slider.getAttribute("aria-valuenow"))).toBeGreaterThan(
    Number(min),
  );
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -400);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 600, cy - 600, { steps: 8 });
  await page.mouse.up();
  await stage.focus();
  await page.keyboard.press("-");
  await page.mouse.wheel(0, 2000);
  for (let i = 0; i < 12; i++) {
    const out = dialog.getByRole("button", { name: "Zoom out" });
    if (await out.isDisabled()) break;
    await click(out);
  }
  expect(await slider.getAttribute("aria-valuenow")).toBe(min);
  await stage.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowDown");

  await click(dialog.getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();

  expect(sent.keys).toHaveLength(2);
  for (const body of await sent.read()) {
    const { edges } = await inspect(browser, body);
    // The photo is light everywhere; an empty edge would come out dark.
    for (const luminance of edges) expect(luminance).toBeGreaterThan(120);
  }
});

test("Confirm the photo can be zoomed to its limit with the slider and the keyboard, and the save still has no empty edge", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Zoom");
  await signIn(context, me.email);
  const sent = await uploads(page);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 900, 900));
  const dialog = cropDialog(page);
  const slider = dialog.getByRole("slider");

  await slider.focus();
  await page.keyboard.press("End");
  const max = await slider.getAttribute("aria-valuemax");
  expect(await slider.getAttribute("aria-valuenow")).toBe(max);
  // At the limit, zooming in does nothing more.
  const zoomIn = dialog.getByRole("button", { name: "Zoom in" });
  if (!(await zoomIn.isDisabled())) await click(zoomIn);
  expect(await slider.getAttribute("aria-valuenow")).toBe(max);

  // Move to the far corner at full zoom; it stops at the circle.
  const stage = dialog.getByRole("img").first();
  await stage.focus();
  for (let i = 0; i < 200; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 200; i++) await page.keyboard.press("ArrowUp");
  await click(dialog.getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();
  for (const body of await sent.read()) {
    const { edges } = await inspect(browser, body);
    for (const luminance of edges) expect(luminance).toBeGreaterThan(120);
  }
});

test("Confirm Cancel closes the crop without saving or uploading anything, while Escape over a chosen photo asks first", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Cancel");
  await signIn(context, me.email);
  const sent = await uploads(page);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 600, 600));

  // Only having chosen a photo is something to lose.
  await expect(cropDialog(page).getByRole("slider")).toBeVisible();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(cropDialog(page).getByRole("slider")).toBeVisible();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 600, 600));

  await click(cropDialog(page).getByRole("button", { name: "Cancel" }));
  await expect(cropDialog(page)).toBeHidden();
  await expect(page.getByText("Photo saved.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add photo" })).toBeVisible();
  expect(sent.keys).toHaveLength(0);
});

test("Confirm 'Choose another photo' reopens the chooser and the new choice replaces the one in the crop", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Another");
  await signIn(context, me.email);
  await uploads(page);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 600, 600));
  const dialog = cropDialog(page);
  await expect(dialog).toBeVisible();

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(dialog.getByRole("button", { name: "Choose another photo" })),
  ]);
  await chooser.setFiles(await makePhoto(browser, 700, 500, { name: "b.jpg" }));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("slider")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Save photo" }),
  ).toBeEnabled();
});

test("Confirm a file that isn't a photo shows 'Choose a photo: a JPG, PNG, HEIC or WebP file.' in the crop, with a way to choose again and nothing to save", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const me = await member("NotPhoto");
  await signIn(context, me.email);
  const sent = await uploads(page);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, {
    name: "schedule.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 not a photo"),
  });
  const dialog = cropDialog(page);
  await expect(
    dialog.getByText("Choose a photo: a JPG, PNG, HEIC or WebP file."),
  ).toBeVisible();
  await shot(page, testInfo, "not-a-photo");
  const save = dialog.getByRole("button", { name: "Save photo" });
  if (await save.count()) await expect(save).toBeDisabled();

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(dialog.getByRole("button", { name: "Choose another photo" })),
  ]);
  await chooser.setFiles(await makePhoto(browser, 600, 600));
  await expect(
    dialog.getByText("Choose a photo: a JPG, PNG, HEIC or WebP file."),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Save photo" }),
  ).toBeEnabled();
  expect(sent.keys).toHaveLength(0);
});

test("Confirm a photo over 20 MB shows 'That photo is 24 MB. Choose one up to 20 MB.' in the crop, which Escape then closes without asking", async ({
  context,
  page,
}, testInfo) => {
  const me = await member("TooBig");
  await signIn(context, me.email);
  const sent = await uploads(page);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, {
    name: "huge.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.alloc(24 * MB, 1),
  });
  const dialog = cropDialog(page);
  await expect(
    dialog.getByText("That photo is 24 MB. Choose one up to 20 MB."),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Choose another photo" }),
  ).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save photo" });
  if (await save.count()) await expect(save).toBeDisabled();
  await shot(page, testInfo, "photo-too-big");
  expect(sent.keys).toHaveLength(0);
  // No photo was taken in, so there's nothing to lose.
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
});

test("Confirm a failed save shows 'Your photo didn't save. Try again.' and the crop stays open", async ({
  context,
  page,
  browser,
}) => {
  const me = await member("Fails");
  await signIn(context, me.email);
  await uploads(page, true);
  await page.goto(editPath(me.id));
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 600, 600));
  const dialog = cropDialog(page);

  await click(dialog.getByRole("button", { name: "Save photo" }));
  await expect(
    dialog.getByText("Your photo didn't save. Try again."),
  ).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Save photo" }),
  ).toBeEnabled();
  await expect(page.getByText("Photo saved.")).toHaveCount(0);
});

test("Confirm removing a photo asks 'Remove your photo?', keeps it on Cancel, and shows 'Photo removed.' with the initials back after confirming", async ({
  context,
  page,
}, testInfo) => {
  const me = await member("Remove");
  await seedPhoto(me.id);
  await signIn(context, me.email);
  await page.goto(editPath(me.id));
  await expect(
    page.getByRole("button", { name: "Change photo" }),
  ).toBeVisible();

  await click(page.getByRole("button", { name: "Remove photo" }));
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(ask.getByText("Remove your photo?")).toBeVisible();
  await expect(ask.getByText("Your initials show in its place.")).toBeVisible();
  await shot(page, testInfo, "remove-your-photo");

  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Change photo" }),
  ).toBeVisible();

  await click(page.getByRole("button", { name: "Remove photo" }));
  await click(ask.getByRole("button", { name: "Remove photo" }));
  await expect(page.getByText("Photo removed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(
    0,
  );
  await expect(main(page).getByText("AR", { exact: true })).toBeVisible();
});

test("Confirm an officer editing another member's profile can add and remove their photo, and the confirmation names the member", async ({
  context,
  page,
  browser,
}) => {
  const officer = await makeOfficer(`PhotoOfficer${tag()}`);
  const lex = await member("Lex");
  await seedPhoto(lex.id);
  await signIn(context, officer.email);
  await uploads(page);
  await page.goto(editPath(lex.id));

  await click(page.getByRole("button", { name: "Remove photo" }));
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(
    ask.getByText(`Remove Alexandra ${lex.lastName}'s photo?`),
  ).toBeVisible();
  await expect(
    ask.getByText("Their initials show in its place."),
  ).toBeVisible();
  await click(ask.getByRole("button", { name: "Remove photo" }));
  await expect(page.getByText("Photo removed.")).toBeVisible();

  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 640, 640));
  await click(cropDialog(page).getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Change photo" }),
  ).toBeVisible();
});

test("Confirm another member can't open someone else's Edit profile to change their photo", async ({
  context,
  page,
}) => {
  const lex = await member("Locked");
  const other = await member("Other");
  await signIn(context, other.email);
  const res = await page.goto(editPath(lex.id));
  const text = (await bodyText(page)).toLowerCase();
  expect(
    [403, 404].includes(res?.status() ?? 0) ||
      /not found|don.t have permission|no permission/.test(text),
  ).toBe(true);
  await expect(page.getByRole("button", { name: "Add photo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change photo" })).toHaveCount(
    0,
  );
});
