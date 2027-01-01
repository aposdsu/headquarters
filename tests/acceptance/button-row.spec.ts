import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officer } from "./closing-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { answerDiscard, discardQuestion } from "./discard-helpers";
import { choosePhoto, cropDialog, makePhoto } from "./profile-photo-helpers";
import { makeAccountType, makeMember } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// The button row, by where the buttons are drawn. On phones: a drawer's buttons
// are the last thing in its scrolling content and cover nothing; a main button
// and one other sit side by side, the main one on the left filling the width and
// the other at its natural width, Cancel drawn as plain text; the discard
// question's two answers are equal-width buttons; when the labels don't fit on
// one line the pair stacks with the main button on top. On desktop: both at
// natural width, right-aligned, Cancel first. Delete confirmations' equal widths
// and the pages' save bars are covered elsewhere. Phone width unless tagged.

needsDatabase();

const tag = () => randomUUID().slice(0, 8);
const MIN_WIDTHS = [390, 320];

type Box = { x: number; y: number; width: number; height: number };

async function box(target: Locator): Promise<Box> {
  await expect(target).toBeVisible();
  // The phone's sheet slides in: read once it has stopped.
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await target.boundingBox());
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return (await target.boundingBox())!;
}

const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
};

/** The nearest ancestor of the button that scrolls: the drawer's own scroll. */
async function scroller(button: Locator) {
  const handle = await button.evaluateHandle((el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight)
        return n;
    }
    return null;
  });
  const element = handle.asElement();
  expect(
    element,
    "a drawer taller than the screen scrolls as a whole",
  ).not.toBeNull();
  return element!;
}

/**
 * The drawer scrolls as a whole: the footer moves with the content (it isn't
 * pinned), and at no scroll position does its box cover another control.
 */
async function expectFooterInContent(
  dialog: Locator,
  buttons: Locator[],
  footerNames: RegExp,
) {
  const footerBox = async () => union(await Promise.all(buttons.map(box)));
  const scrolling = await scroller(buttons[0]!);
  const max = await scrolling.evaluate((n) => n.scrollHeight - n.clientHeight);
  expect(max, "something to scroll").toBeGreaterThan(40);

  const others = dialog
    .getByRole("slider")
    .or(dialog.getByRole("combobox"))
    .or(dialog.getByRole("textbox"))
    .or(dialog.getByRole("button").filter({ hasNotText: footerNames }));

  const positions = [0, Math.round(max / 2), max];
  let previousTop: number | null = null;
  let previousScroll = 0;
  for (const at of positions) {
    await scrolling.evaluate((n, y) => (n.scrollTop = y), at);
    const now = await footerBox();
    if (previousTop !== null) {
      // Pinned would stay put; in the content it moves up by what was scrolled.
      expect(
        previousTop - now.y,
        `the footer moves with the content (scrolled ${previousScroll} to ${at})`,
      ).toBeGreaterThan((at - previousScroll) * 0.9 - 2);
    }
    previousTop = now.y;
    previousScroll = at;
    for (const control of await others.all()) {
      const other = await control.boundingBox();
      if (!other || other.width === 0) continue;
      expect(
        overlap(now, other),
        `the footer covers nothing at scroll ${at}`,
      ).toBe(false);
    }
  }
}

/** `main`: the main button first, filling the row; the other on its right at its natural width. */
async function expectMainRow(
  container: Locator,
  main: Locator,
  other: Locator,
) {
  const [c, m, o] = [await box(container), await box(main), await box(other)];
  expect(Math.abs(m.y - o.y), "one line").toBeLessThanOrEqual(2);
  expect(m.height, "one line, not wrapped").toBeLessThan(64);
  expect(m.x, "main on the left").toBeLessThan(o.x);
  expect(m.width, "main fills most of the width").toBeGreaterThan(
    c.width * 0.5,
  );
  expect(o.width, "other at its natural width, clearly narrower").toBeLessThan(
    m.width / 2,
  );
}

type Look = { border: number; background: string; color: string };

async function look(target: Locator): Promise<Look> {
  return target.evaluate((el) => {
    const s = getComputedStyle(el);
    const border = ["Top", "Right", "Bottom", "Left"]
      .map(
        (side) =>
          parseFloat(
            s.getPropertyValue(`border-${side.toLowerCase()}-width`),
          ) || 0,
      )
      .reduce((m, w) => Math.max(m, w), 0);
    return { border, background: s.backgroundColor, color: s.color };
  });
}

const transparent = (c: string) =>
  c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c);
const channels = (c: string) =>
  (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
const isRed = (c: string) => {
  const [r = 0, g = 0, b = 0] = channels(c);
  return r > g + 40 && r > b + 40;
};

/** Plain text: no border and no background of its own. */
async function expectPlainText(target: Locator, label: string) {
  const l = await look(target);
  expect(l.border, `${label} has no border`).toBe(0);
  expect(
    transparent(l.background),
    `${label} has a transparent background`,
  ).toBe(true);
}

/** Drawn as a button: a border or a background of its own. */
async function expectDrawnAsButton(target: Locator, label: string) {
  const l = await look(target);
  expect(
    l.border > 0 || !transparent(l.background),
    `${label} is drawn as a button`,
  ).toBe(true);
}

async function openCrop(page: Page, browser: Parameters<typeof makePhoto>[0]) {
  const type = await makeAccountType(`Row${tag()}`);
  const me = await makeMember({
    firstName: "Alexandra",
    lastName: `Row${tag()}`,
    signIn: true,
    typeId: type.id,
  });
  return { me };
}

async function cropFor({
  context,
  page,
  browser,
}: {
  context: Parameters<typeof signIn>[0];
  page: Page;
  browser: Parameters<typeof makePhoto>[0];
}) {
  const { me } = await openCrop(page, browser);
  await signIn(context, me.email);
  await page.goto(`/members/${me.id}/edit`);
  await choosePhoto(page, /^Add photo$/, await makePhoto(browser, 800, 600));
  const dialog = cropDialog(page);
  await expect(dialog.getByRole("slider")).toBeVisible();
  return dialog;
}

test("Confirm Crop your photo's buttons are part of its scrolling content on a phone, never covering the zoom slider, at 390 and 320 pixels wide", async ({
  context,
  page,
  browser,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 420 });
  const dialog = await cropFor({ context, page, browser });
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 420 });
    await expectFooterInContent(
      dialog,
      [
        dialog.getByRole("button", { name: "Save photo", exact: true }),
        dialog.getByRole("button", { name: "Cancel", exact: true }),
      ],
      /^(Save photo|Cancel|Close)$/,
    );
    await shot(page, testInfo, `crop-scrolled-${width}`);
  }
});

test("Confirm another drawer taller than the screen, the attendance filter, has its buttons in its scrolling content and covering nothing, at 390 and 320 pixels wide", async ({
  context,
  page,
}, testInfo) => {
  const viewer = await officer(`Row${tag()}`, "view-reports", "download-csvs");
  await signIn(context, viewer.email);
  await page.setViewportSize({ width: 390, height: 360 });
  await page.goto("/reports/attendance?from=2019-01-01&to=2019-12-31");
  await click(page.getByRole("button", { name: /^Filter/ }));
  const dialog = page.getByRole("dialog", { name: "Filter attendance" });
  await expect(dialog).toBeVisible();
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 360 });
    await expectFooterInContent(
      dialog,
      [
        dialog.getByRole("button", { name: "Clear all", exact: true }),
        dialog.getByRole("button", { name: /^Show \d+/ }),
      ],
      /^(Clear all|Show .*|Close)$/,
    );
    await shot(page, testInfo, `filter-scrolled-${width}`);
  }
});

test("Confirm Crop your photo has only Save photo, wide and on the left, and Cancel as plain text at its natural width on its right, on one line, with no Choose another photo", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const dialog = await cropFor({ context, page, browser });
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await expect(
      dialog.getByRole("button", { name: "Choose another photo" }),
    ).toHaveCount(0);
    const save = dialog.getByRole("button", {
      name: "Save photo",
      exact: true,
    });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    await expect(save).toHaveCount(1);
    await expect(cancel).toHaveCount(1);
    await expectMainRow(dialog, save, cancel);
    await expectPlainText(cancel, "Cancel");
    await expectDrawnAsButton(save, "Save photo");
  }
  await shot(page, testInfo, "crop-buttons");
});

test("Confirm when the sheet is too narrow for both labels on one line, Crop your photo's buttons stack with Save photo above Cancel, inside the sheet, with no sideways overflow", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const dialog = await cropFor({ context, page, browser });
  await page.setViewportSize({ width: 320, height: 800 });
  await dialog.evaluate((el) => {
    el.style.right = "140px";
  });
  const save = dialog.getByRole("button", { name: "Save photo", exact: true });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const [d, s, c] = [await box(dialog), await box(save), await box(cancel)];
  expect(s.y + s.height, "Save photo sits above Cancel").toBeLessThanOrEqual(
    c.y + 2,
  );
  for (const [name, b] of [
    ["Save photo", s],
    ["Cancel", c],
  ] as const) {
    expect(b.x, `${name} starts inside the sheet`).toBeGreaterThanOrEqual(
      d.x - 1,
    );
    expect(b.x + b.width, `${name} ends inside the sheet`).toBeLessThanOrEqual(
      d.x + d.width + 1,
    );
  }
  expect(d.width, "the sheet is narrowed to 260px").toBeLessThanOrEqual(262);
  const overflow = await dialog.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      scroll: el.scrollWidth,
      client: el.clientWidth,
      inner:
        el.clientWidth -
        parseFloat(cs.paddingLeft) -
        parseFloat(cs.paddingRight),
    };
  });
  expect(overflow.scroll, "no sideways overflow").toBeLessThanOrEqual(
    overflow.client,
  );
  const rowWidth = await save.evaluate((el) => {
    const row = el.parentElement as HTMLElement;
    const cs = getComputedStyle(row);
    return (
      row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    );
  });
  expect(
    s.width,
    "Save photo fills the footer row the buttons sit in",
  ).toBeGreaterThanOrEqual(rowWidth - 2);
  expect(rowWidth, "the footer row fits inside the sheet").toBeLessThanOrEqual(
    overflow.inner + 2,
  );
  await shot(page, testInfo, "crop-buttons-stacked");
});

test("Confirm the discard question's Keep editing and Discard are on one line at equal widths, both drawn as buttons, Discard red", async ({
  context,
  page,
  browser,
}, testInfo) => {
  await cropFor({ context, page, browser });
  await page.keyboard.press("Escape");
  const question = discardQuestion(page);
  await expect(question).toBeVisible();
  const keep = question.getByRole("button", {
    name: "Keep editing",
    exact: true,
  });
  const discard = question.getByRole("button", {
    name: "Discard",
    exact: true,
  });
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const [k, d] = [await box(keep), await box(discard)];
    expect(Math.abs(k.y - d.y), "one line").toBeLessThanOrEqual(2);
    expect(Math.abs(k.width - d.width), "equal widths").toBeLessThanOrEqual(2);
    expect(k.x, "Keep editing, the likelier answer, first").toBeLessThan(d.x);
  }
  await expectDrawnAsButton(keep, "Keep editing");
  await expectDrawnAsButton(discard, "Discard");
  const l = await look(discard);
  expect(
    isRed(l.background) || isRed(l.color),
    `Discard is red (background ${l.background}, text ${l.color})`,
  ).toBe(true);
  await shot(page, testInfo, "discard-question-buttons");
  await answerDiscard(page, "Keep editing");
});

test("Confirm another drawer's footer, the attendance filter, has its main button first and filling the width", async ({
  context,
  page,
}, testInfo) => {
  const viewer = await officer(`Row${tag()}`, "view-reports", "download-csvs");
  await signIn(context, viewer.email);
  await page.goto("/reports/attendance?from=2019-01-01&to=2019-12-31");
  await click(page.getByRole("button", { name: /^Filter/ }));
  const dialog = page.getByRole("dialog", { name: "Filter attendance" });
  await expect(dialog).toBeVisible();
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const show = dialog.getByRole("button", { name: /^Show \d+/ });
    const clear = dialog.getByRole("button", {
      name: "Clear all",
      exact: true,
    });
    await expectMainRow(dialog, show, clear);
  }
  await shot(page, testInfo, "filter-buttons");
});

async function makeEditableEvent() {
  const id = await makeAudienceEvent({ title: `Row ${tag()}` });
  return `/events/${id}/edit`;
}

test("Confirm a confirmation dialog's Cancel is plain text on a phone, on one line with the action", async ({
  context,
  page,
}, testInfo) => {
  const url = await makeEditableEvent();
  await signIn(context, SEEDED.exec);
  await page.goto(url);
  await click(
    page
      .getByRole("button", { name: "Delete event…" })
      .filter({ visible: true }),
  );
  const dialog = page
    .getByRole("dialog", { name: "Delete this event?" })
    .or(page.getByRole("alertdialog", { name: "Delete this event?" }));
  await expect(dialog).toBeVisible();
  for (const width of MIN_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const action = dialog.getByRole("button", {
      name: "Delete event",
      exact: true,
    });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    const [a, c] = [await box(action), await box(cancel)];
    expect(Math.abs(a.y - c.y), "one line").toBeLessThanOrEqual(2);
    await expectPlainText(cancel, "Cancel");
    await expectDrawnAsButton(action, "Delete event");
  }
  await shot(page, testInfo, "delete-event-cancel");
});

test(
  "Confirm on desktop a dialog's buttons are right-aligned at their natural widths, Cancel before the action, Cancel as plain text, for Delete event and Crop your photo",
  { tag: "@desktop" },
  async ({ context, page, browser }, testInfo) => {
    const natural = async (
      dialog: Locator,
      cancel: Locator,
      action: Locator,
    ) => {
      const [d, c, a] = [
        await box(dialog),
        await box(cancel),
        await box(action),
      ];
      expect(Math.abs(c.y - a.y), "one line").toBeLessThanOrEqual(2);
      expect(c.x, "Cancel first").toBeLessThan(a.x);
      expect(a.width, "natural width").toBeLessThan(d.width / 2);
      expect(c.width, "natural width").toBeLessThan(d.width / 2);
      const gap = d.x + d.width - (a.x + a.width);
      expect(gap, "right-aligned, one dialog padding in").toBeLessThan(40);
      expect(c.x - d.x, "not at the left edge").toBeGreaterThan(d.width / 3);
      await expectPlainText(cancel, "Cancel");
    };

    const url = await makeEditableEvent();
    await signIn(context, SEEDED.exec);
    await page.goto(url);
    await click(
      page
        .getByRole("button", { name: "Delete event…" })
        .filter({ visible: true }),
    );
    const confirm = page
      .getByRole("dialog", { name: "Delete this event?" })
      .or(page.getByRole("alertdialog", { name: "Delete this event?" }));
    await natural(
      confirm,
      confirm.getByRole("button", { name: "Cancel", exact: true }),
      confirm.getByRole("button", { name: "Delete event", exact: true }),
    );
    await shot(page, testInfo, "desktop-delete-event");
    await click(confirm.getByRole("button", { name: "Cancel", exact: true }));

    const crop = await cropFor({ context, page, browser });
    await natural(
      crop,
      crop.getByRole("button", { name: "Cancel", exact: true }),
      crop.getByRole("button", { name: "Save photo", exact: true }),
    );
    await shot(page, testInfo, "desktop-crop");
  },
);
