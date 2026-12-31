import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { eventSignUps, members, terms } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  ADDING_SCOPE,
  SCOPES,
  connect,
  makeMember as makeGoogleMember,
  setGoogle,
} from "./calendar-helpers";
import { makeMember } from "./notifications-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import {
  PASSWORD,
  makeChanger,
  makeWithPassword,
  newAddress,
} from "./sign-in-email-change-helpers";

// How a flash (the bordered notice with an icon) lays out its button or link.
// It goes by the flash's own width: on the right while the text beside it keeps
// at least 240px, otherwise under the text. Everything is measured with
// bounding boxes, on the flashes members see in Settings.

needsDatabase();

const NOTIFICATIONS = "/settings/notifications";
const OFF_TEXT = "Push goes to devices where you turn it on.";
const IPHONE_TEXT =
  "To get push on an iPhone or iPad, add APO App to your Home Screen and open it from there.";
const BLOCKED_TEXT = "This browser blocks notifications from APO App.";
const PHONE_WIDTHS = [320, 360, 390];
const DESKTOP = { width: 1280, height: 800 };
/** The text beside a button never gets narrower than this. */
const LEAST_TEXT = 240;
/** The flash's border and side padding, on one side. */
const EDGE = 17;
/** The 16px icon and the 8px after it. */
const ICON = 24;
const GAP = 8;
const TOLERANCE = 1.5;

/**
 * A headless browser may report notifications as already blocked, so say what
 * the member's browser has answered so far.
 */
const permission = (page: Page, answer: "default" | "denied") =>
  page.addInitScript((answer) => {
    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => answer,
    });
  }, answer);

const flashWith = (scope: Page | Locator, text: string) =>
  scope.getByRole("status").filter({ hasText: text });

async function box(target: Locator) {
  const found = await target.boundingBox();
  expect(found, "on screen").not.toBeNull();
  const { x, y, width, height } = found!;
  return { x, y, width, height, right: x + width, bottom: y + height };
}

/** Where the words are drawn, line by line, and how far their column reaches. */
const textBox = (text: Locator) =>
  text.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const lines: { left: number; middle: number; height: number }[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim()) continue;
      const height = parseFloat(
        getComputedStyle(node.parentElement!).lineHeight,
      );
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects())
        lines.push({ left: r.left, middle: r.top + r.height / 2, height });
    }
    let column = el;
    while (getComputedStyle(column).display === "inline")
      column = column.parentElement!;
    const first = lines[0]!;
    const last = lines.reduce((a, b) => (b.middle > a.middle ? b : a));
    const left = Math.min(...lines.map((l) => l.left));
    const right = column.getBoundingClientRect().right;
    return {
      left,
      right,
      width: right - left,
      top: first.middle - first.height / 2,
      bottom: last.middle + last.height / 2,
      firstLine: first.middle,
    };
  });

/** The width the control takes when nothing squeezes or stretches it. */
const naturalWidth = (control: Locator) =>
  control.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    Object.assign(copy.style, {
      position: "absolute",
      visibility: "hidden",
      width: "max-content",
    });
    el.parentElement!.append(copy);
    const { width } = copy.getBoundingClientRect();
    copy.remove();
    return width;
  });

function near(actual: number, wanted: number, what: string) {
  expect(
    Math.abs(actual - wanted),
    `${what}: ${actual}px, wanted ${wanted}px`,
  ).toBeLessThanOrEqual(TOLERANCE);
}

/** Waits for the layout to settle after a change of size. */
const settles = (check: () => Promise<void>) =>
  expect(check).toPass({ timeout: 5_000 });

async function iconIsLevel(flash: Locator, text: Locator) {
  const icon = await box(flash.locator("svg").first());
  const words = await textBox(text);
  near(
    icon.y + icon.height / 2,
    words.firstLine,
    "the icon's middle is level with the first line's",
  );
}

async function isBeside(flash: Locator, message: string, control: Locator) {
  const text = flash.getByText(message);
  const outer = await box(flash);
  const words = await textBox(text);
  const action = await box(control);
  near(action.right, outer.right - EDGE, "it ends at the flash's right side");
  near(action.x - words.right, GAP, "the space between text and control");
  near(
    action.y + action.height / 2,
    (words.top + words.bottom) / 2,
    "it's centred on the text",
  );
  expect(words.width, "the text's width").toBeGreaterThanOrEqual(LEAST_TEXT);
  await iconIsLevel(flash, text);
}

async function isUnder(flash: Locator, message: string, control: Locator) {
  const text = flash.getByText(message);
  const outer = await box(flash);
  const words = await textBox(text);
  const action = await box(control);
  near(action.y - words.bottom, GAP, "the space under the text");
  near(action.x, words.left, "it starts where the text starts");
  near(words.left, outer.x + EDGE + ICON, "the text starts past the icon");
  near(words.right, outer.right - EDGE, "the text has the flash's full width");
  near(action.width, await naturalWidth(control), "it keeps its natural width");
  expect(action.right, "it stays inside the flash").toBeLessThanOrEqual(
    outer.right - EDGE + TOLERANCE,
  );
  await iconIsLevel(flash, text);
}

async function noSidewaysScroll(page: Page) {
  const width = page.viewportSize()!.width;
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    "nothing scrolls sideways",
  ).toBeLessThanOrEqual(width);
}

/** Sets the width of what holds the flash, leaving the screen as it is. */
async function narrowTo(flash: Locator, width: number) {
  await flash.evaluate((el, width) => {
    el.parentElement!.style.width = `${width}px`;
  }, width);
  near((await box(flash)).width, width, "the flash's width");
}

/**
 * On a desktop screen, narrows the flash to just above and just below the width
 * at which the text beside the control would get less than 240px.
 */
async function followsItsOwnWidth(
  page: Page,
  message: string,
  control: (flash: Locator) => Locator,
) {
  await page.setViewportSize(DESKTOP);
  await page.goto(NOTIFICATIONS);
  const flash = flashWith(page.getByRole("main"), message);
  const action = control(flash);
  await expect(action).toBeVisible();
  const least =
    2 * EDGE + ICON + LEAST_TEXT + GAP + (await naturalWidth(action));

  await narrowTo(flash, Math.ceil(least) + GAP);
  await settles(() => isBeside(flash, message, action));
  await narrowTo(flash, Math.floor(least) - GAP);
  await settles(() => isUnder(flash, message, action));
  // Widening it again puts the control back on the right.
  await narrowTo(flash, Math.ceil(least) + GAP);
  await settles(() => isBeside(flash, message, action));
}

const turnOn = (flash: Locator) =>
  flash.getByRole("button", { name: "Turn on push for this device" });
const howTo = (flash: Locator) =>
  flash.getByRole("link", { name: "How to add APO App" });

test("Confirm on a 320, 360 or 390px screen the Turn on push button sits under the flash's text", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await permission(page, "default");
  await signIn(context, member.email);

  for (const width of PHONE_WIDTHS) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(NOTIFICATIONS);
      const flash = flashWith(page.getByRole("main"), OFF_TEXT);
      await expect(turnOn(flash)).toBeVisible();
      await settles(() => isUnder(flash, OFF_TEXT, turnOn(flash)));
      await noSidewaysScroll(page);
      await shot(page, info, `flash-button-under-${width}`);
    });
  }
});

test("Confirm on a desktop screen the Turn on push button sits on the right, centred on the text", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await permission(page, "default");
  await signIn(context, member.email);
  await page.setViewportSize(DESKTOP);
  await page.goto(NOTIFICATIONS);
  const flash = flashWith(page.getByRole("main"), OFF_TEXT);
  await expect(turnOn(flash)).toBeVisible();
  await settles(() => isBeside(flash, OFF_TEXT, turnOn(flash)));
  await shot(page, info, "flash-button-beside");
});

test("Confirm a narrow column on a desktop screen moves a flash's button under its text once the text would get less than 240px", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  await permission(page, "default");
  await signIn(context, member.email);
  await followsItsOwnWidth(page, OFF_TEXT, turnOn);
});

test.describe("on an iPhone without HQ on its Home Screen", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });

  test("Confirm on a 320, 360 or 390px screen the link saying how to add the app sits under the flash's text", async ({
    context,
    page,
  }, info) => {
    const member = await makeMember();
    await signIn(context, member.email);

    for (const width of PHONE_WIDTHS) {
      await test.step(`${width}px`, async () => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(NOTIFICATIONS);
        const flash = flashWith(page.getByRole("main"), IPHONE_TEXT);
        await expect(howTo(flash)).toBeVisible();
        await settles(() => isUnder(flash, IPHONE_TEXT, howTo(flash)));
        await noSidewaysScroll(page);
        await shot(page, info, `flash-link-under-${width}`);
      });
    }
  });

  test("Confirm a flash's link is on the right while its text keeps 240px, and under the text in a narrower column", async ({
    context,
    page,
  }) => {
    const member = await makeMember();
    await signIn(context, member.email);
    await followsItsOwnWidth(page, IPHONE_TEXT, howTo);
  });
});

test("Confirm a flash with no button keeps its icon level with the first line of its text", async ({
  context,
  page,
}, info) => {
  const member = await makeMember();
  await permission(page, "denied");
  await signIn(context, member.email);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(NOTIFICATIONS);
  const flash = flashWith(page.getByRole("main"), BLOCKED_TEXT);
  await expect(flash).toBeVisible();
  await settles(() => iconIsLevel(flash, flash.getByText(BLOCKED_TEXT)));
  await noSidewaysScroll(page);
  await shot(page, info, "flash-icon-first-line");
});

/**
 * "Send it again" and "Cancel the change": 8px under the last line of text,
 * starting with it, and 16px apart.
 */
async function linksUnder(page: Page, flash: Locator, lastText: RegExp) {
  const named = (name: string) => flash.getByRole("button", { name });
  for (const width of [320, DESKTOP.width]) {
    await page.setViewportSize({ width, height: 844 });
    await settles(async () => {
      const words = await textBox(flash.getByText(lastText));
      const first = await box(named("Send it again"));
      const second = await box(named("Cancel the change"));
      near(first.y - words.bottom, GAP, "the space under the text");
      near(first.x, words.left, "the links start where the text starts");
      near(second.y, first.y, "the links share a line");
      near(second.x - first.right, 16, "the space between the links");
    });
    await noSidewaysScroll(page);
  }
}

async function sendOwnLink(page: Page) {
  await page.goto("/settings/account/email");
  await page.getByLabel("New email").fill(newAddress());
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Send link" }));
}

test("Confirm a flash's two links in Account sit under its text, 16px apart", async ({
  context,
  page,
}, info) => {
  const member = await makeWithPassword(`Links${tag()}`);
  await signIn(context, member.email);
  await sendOwnLink(page);
  const flash = flashWith(
    page.getByRole("main"),
    "Confirm your new email address.",
  );
  await expect(flash).toBeVisible();
  await linksUnder(page, flash, /^We sent a link to/);
  await shot(page, info, "flash-two-links-account");
});

test("Confirm a flash's two links in the Change sign-in email dialog sit under its text, 16px apart", async ({
  context,
  page,
}, info) => {
  const t = tag();
  const officer = await makeChanger(t);
  const member = await makeWithPassword(`Dialog${t}`);
  await signIn(context, officer.email);
  await page.goto(`/members/${member.id}`);
  const open = async () => {
    await click(page.getByRole("button", { name: "More actions" }));
    await click(page.getByRole("menuitem", { name: "Change sign-in email…" }));
  };
  const dialog = page.getByRole("dialog");
  await open();
  await dialog.getByLabel("New email").fill(newAddress());
  await click(dialog.getByRole("button", { name: "Send link" }));
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/waiting for Pat to confirm/)).toBeVisible();
  await open();
  const flash = flashWith(dialog, "Waiting for Pat to confirm");
  await expect(flash).toBeVisible();
  await linksUnder(page, flash, /^We sent the link/);
  await shot(page, info, "flash-two-links-dialog");
});

// A Google calendar's name is often an email address, and this one is longer
// than any phone or narrow column has room for.
const LONG_CALENDAR = "jordan.lee.service.committee@student.example.edu";

/**
 * A member with that calendar connected and two events this term that aren't
 * in it, so HQ offers to add them.
 */
async function memberOfferedTwoEvents() {
  const member = await makeGoogleMember();
  await setGoogle(member.address, [
    { id: member.address, name: LONG_CALENDAR, events: [] },
  ]);
  await connect(member.userId, member.address, [...SCOPES, ADDING_SCOPE]);

  const db = getDb();
  const idOf = async (email: string) => {
    const [row] = await db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, email));
    return row!.id;
  };
  const officer = { memberId: await idOf(SEEDED.exec) };
  const requirement = await createRequirement(db, officer, {
    name: `Service ${randomUUID().slice(0, 6)}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const [term] = await db
    .select({ endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  const memberId = await idOf(member.email);
  for (let i = 0; i < 2; i++) {
    const made = await createEvent(db, officer, {
      title: `Beach cleanup ${randomUUID().slice(0, 6)}`,
      starts: `${term!.endsOn}T18:00`,
      ends: `${term!.endsOn}T19:00`,
      locations: [{ text: "Mission Beach" }],
      attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    await db.insert(eventSignUps).values({ eventId: made.data.id, memberId });
  }
  return member;
}

/** Whether some of the control's label is cut off behind an ellipsis. */
const endsInEllipsis = (control: Locator) =>
  control.evaluate((el) =>
    [el, ...el.querySelectorAll("*")].some((part) => {
      const style = getComputedStyle(part);
      return (
        style.textOverflow === "ellipsis" &&
        style.overflowX !== "visible" &&
        part.scrollWidth > part.clientWidth
      );
    }),
  );

/** A long button stays inside the flash, under the text, its label cut short. */
async function isCutShortInside(flash: Locator, message: RegExp) {
  const text = flash.getByText(message);
  const button = flash.getByRole("button", {
    name: `Add 2 events to ${LONG_CALENDAR}`,
    exact: true,
  });
  const outer = await box(flash);
  const words = await textBox(text);
  const action = await box(button);
  near(action.y - words.bottom, GAP, "the space under the text");
  near(action.x, words.left, "it starts where the text starts");
  expect(action.right, "it stays inside the flash").toBeLessThanOrEqual(
    outer.right - EDGE + TOLERANCE,
  );
  expect(await endsInEllipsis(button), "the label ends in an ellipsis").toBe(
    true,
  );
  await iconIsLevel(flash, text);
}

test("Confirm a flash's long button label is cut short with an ellipsis inside the flash, and keeps the whole calendar name for screen readers", async ({
  context,
  page,
}, info) => {
  // The offer is on the Google Calendar settings page, which needs calendar
  // reading, and it is there only while HQ can add events.
  test.skip(
    !switchOn("calendar-reading") || !switchOn("calendar-adding"),
    "Offering to add events to Google Calendar is switched off in this run",
  );
  const member = await memberOfferedTwoEvents();
  await signIn(context, member.email);
  const message = /^You're signed up for 2 events this term/;
  const flash = flashWith(page.getByRole("main"), "signed up for 2 events");

  for (const width of PHONE_WIDTHS) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/settings/google-calendar");
      await expect(flash).toBeVisible();
      await settles(() => isCutShortInside(flash, message));
      await noSidewaysScroll(page);
      await shot(page, info, `flash-long-button-${width}`);
    });
  }

  await test.step("a narrow column on a desktop screen", async () => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/settings/google-calendar");
    await expect(flash).toBeVisible();
    // As narrow as the flash gets on the smallest phone.
    await narrowTo(flash, 288);
    await settles(() => isCutShortInside(flash, message));
    await noSidewaysScroll(page);
  });
});
