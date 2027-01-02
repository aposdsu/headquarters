import type { Locator, Page, TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMeeting } from "./event-minutes-helpers";
import { officer } from "./closing-helpers";
import { execMemberId, makeAudienceEvent } from "./events-helpers";
import { isPhone, needsDatabase, shot } from "./shell-helpers";
import { makeSuggester } from "./suggester-helpers";
import { makeOfficer, tag } from "./shared-files-helpers";

// The event page's buttons for the people who run it: a wrapping row below the
// desktop width, and one full-width button per line in desktop's right column.

needsDatabase();

const PHONES = [390, 320];
const TABLET = 834;

const facts = (page: Page) =>
  page.getByRole("complementary", { name: "Event details" });

/** The words someone sees on a control, and the width it has beside them. */
const drawn = (control: Locator) =>
  control.evaluate((element) => {
    // Not hidden, and not shrunk to the pixel that screen readers still read.
    const shown = (from: Element | null) => {
      for (let e = from; e && e !== element; e = e.parentElement) {
        const style = getComputedStyle(e);
        if (style.display === "contents") continue;
        const r = e.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1 || style.visibility === "hidden") {
          return false;
        }
      }
      return true;
    };
    const words: string[] = [];
    const parts: DOMRect[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim() || !shown(node.parentElement)) continue;
      words.push(node.textContent);
      const range = document.createRange();
      range.selectNodeContents(node);
      parts.push(range.getBoundingClientRect());
    }
    for (const icon of element.querySelectorAll("svg")) {
      if (shown(icon)) parts.push(icon.getBoundingClientRect());
    }
    const content =
      Math.max(...parts.map((p) => p.right)) -
      Math.min(...parts.map((p) => p.left));
    return {
      words: words.join("").replace(/\s+/g, " ").trim(),
      spare: element.getBoundingClientRect().width - content,
    };
  });

/** How a button is dressed, and how far in from its left edge the icon sits. */
const dress = (control: Locator) =>
  control.evaluate((element) => {
    const style = getComputedStyle(element);
    const icon = element.querySelector("svg")!.getBoundingClientRect();
    return {
      border: style.borderLeftWidth,
      background: style.backgroundColor,
      color: style.color,
      paddingLeft: style.paddingLeft,
      iconAt: Math.round(icon.left - element.getBoundingClientRect().left),
    };
  });

const expectBordered = async (controls: Locator[]) => {
  for (const control of controls) {
    expect((await dress(control)).border).not.toBe("0px");
  }
};

/**
 * One line, in the order given, 8px apart, each only as wide as what's on it
 * (its padding and border come to less than 40px).
 */
async function expectRow(controls: Locator[]) {
  const boxes = [];
  for (const control of controls) {
    await expect(control).toBeVisible();
    boxes.push((await control.boundingBox())!);
    expect((await drawn(control)).spare).toBeLessThanOrEqual(40);
  }
  for (let i = 1; i < boxes.length; i++) {
    const [before, after] = [boxes[i - 1]!, boxes[i]!];
    expect(
      Math.abs(after.y + after.height / 2 - (before.y + before.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(after.x - (before.x + before.width) - 8)).toBeLessThan(0.6);
  }
}

/** One per line, in the order given, each the whole width of the column. */
async function expectColumn(page: Page, controls: Locator[]) {
  const column = (await facts(page).boundingBox())!;
  let bottom = 0;
  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    expect(Math.abs(box.width - column.width)).toBeLessThanOrEqual(1);
    expect(box.y).toBeGreaterThanOrEqual(bottom);
    bottom = box.y + box.height;
  }
}

/**
 * Opens the button's menu and checks where it lands: on a phone clear of both
 * sides of the window and below the button, on desktop directly under the
 * button and inside its two edges. Takes a picture if named, then closes it.
 */
async function expectMenuPlaced(
  page: Page,
  testInfo: TestInfo,
  button: Locator,
  picture?: string,
) {
  // Measured first: an open menu hides the page behind it from role queries.
  const under = (await button.boundingBox())!;
  const bottom = under.y + under.height;
  await button.click();
  const menu = page.getByRole("menu");
  // It's drawn off screen until it has been placed, and then animates in.
  await expect(menu).toBeInViewport({ ratio: 1 });
  await menu.evaluate((element) =>
    Promise.all(
      element.getAnimations({ subtree: true }).map((a) => a.finished),
    ),
  );
  const open = (await menu.boundingBox())!;
  // Under a pixel is rounding.
  expect(open.y).toBeGreaterThan(bottom - 1);
  if (isPhone(page)) {
    const width = page.viewportSize()!.width;
    expect(open.x).toBeGreaterThan(16 - 1);
    expect(open.x + open.width).toBeLessThan(width - 16 + 1);
  } else {
    // A small gap between the two is still directly under.
    expect(open.y).toBeLessThanOrEqual(bottom + 8);
    expect(open.x).toBeGreaterThan(under.x - 1);
    expect(open.x + open.width).toBeLessThan(under.x + under.width + 1);
  }
  if (picture) await shot(page, testInfo, picture);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

const expectNoSidewaysScroll = async (page: Page, width: number) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);

test("Confirm an organiser's Edit, Share and More actions share one line on phones and tablets, showing only Edit and an icon on phones, and stay one to a line on desktop", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  await signIn(context, m.organiser.email);

  const edit = facts(page).getByRole("link", {
    name: "Edit event",
    exact: true,
  });
  const share = facts(page).getByRole("button", { name: "Share", exact: true });
  const more = facts(page).getByRole("button", {
    name: "More actions",
    exact: true,
  });
  const sharing = switchOn("calendar-sharing");
  const shared = sharing ? [share] : [];
  // Only some widths draw it beside the others; elsewhere it's in the menu.
  const guests = facts(page).getByRole("button", {
    name: "Add guests",
    exact: true,
  });

  if (!isPhone(page)) {
    await page.goto(`/events/${m.eventId}`);
    await expect(more).toBeVisible();
    await expectColumn(page, [
      edit,
      ...shared,
      ...((await guests.count()) ? [guests] : []),
      more,
    ]);
    expect((await drawn(edit)).words).toBe("Edit event");
    expect((await drawn(more)).words).toBe("More actions");
    const plain = await dress(sharing ? share : edit);
    expect(plain.border).toBe("0px");
    expect(await dress(edit)).toEqual(plain);
    expect(await dress(more)).toEqual(plain);
    await shot(page, testInfo, "event-actions-organiser");
    await expectMenuPlaced(page, testInfo, more, "event-menu-organiser");
    return;
  }

  for (const width of [...PHONES, TABLET]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/events/${m.eventId}`);
    await expect(more).toBeVisible();
    const tablet = width === TABLET;
    await expectRow([
      edit,
      ...shared,
      ...(tablet && (await guests.count()) ? [guests] : []),
      more,
    ]);
    if (!tablet) await expect(guests).toHaveCount(0);
    await expectBordered([edit, ...shared, more]);
    expect((await drawn(edit)).words).toBe(tablet ? "Edit event" : "Edit");
    if (sharing) expect((await drawn(share)).words).toBe("Share");
    expect((await drawn(more)).words).toBe(tablet ? "More actions" : "");
    await expectNoSidewaysScroll(page, width);
    await shot(page, testInfo, `event-actions-organiser-${width}`);
    if (!tablet) {
      await expectMenuPlaced(
        page,
        testInfo,
        more,
        width === 390 ? "event-menu-organiser-390" : undefined,
      );
    }
  }
});

test("Confirm someone who only manages shared files sees Share and Link minutes on one line on phones and tablets, and one to a line on desktop", async ({
  context,
  page,
}, testInfo) => {
  const manager = await makeOfficer(`Actions${tag()}`);
  const eventId = await makeAudienceEvent({
    title: `Committee night ${tag()}`,
  });
  await signIn(context, manager.email);
  const sharing = switchOn("calendar-sharing");

  const share = facts(page).getByRole("button", { name: "Share", exact: true });
  const link = facts(page).getByRole("button", {
    name: "Link minutes",
    exact: true,
  });

  if (!isPhone(page)) {
    await page.goto(`/events/${eventId}`);
    await expectColumn(page, sharing ? [share, link] : [link]);
    await shot(page, testInfo, "event-actions-manager");
    return;
  }

  for (const width of [...PHONES, TABLET]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/events/${eventId}`);
    await expectRow(sharing ? [share, link] : [link]);
    await expectNoSidewaysScroll(page, width);
    await shot(page, testInfo, `event-actions-manager-${width}`);
  }
});

/**
 * An event waiting for approval, three days out, that one person both
 * suggested and may approve, so its page draws both buttons. It's suggested by
 * someone who may only suggest, then handed to the approver: an approver's own
 * new event goes straight on the calendar.
 */
async function suggestedByAnApprover() {
  const t = tag();
  const approver = await officer(`Approve${t}`, "edit-all-calendars");
  const db = getDb();
  const requirement = await createRequirement(
    db,
    { memberId: await execMemberId() },
    { name: `Suggested ${t}`, kind: "hours" },
  );
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  // After the requirement, so the calendar it makes is one they can suggest on.
  const suggester = await makeSuggester(`Suggest${t}`);
  const starts = new Date(Date.now() + 3 * 24 * 60 * 60_000)
    .toISOString()
    .slice(0, 10);
  const made = await createEvent(
    db,
    { memberId: suggester.id },
    {
      title: `Film night ${t}`,
      starts: `${starts}T18:00`,
      ends: `${starts}T19:00`,
      attendCredit: [
        { requirementId: requirement.data.id as string, credit: "1h" },
      ],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const eventId = made.data.id as string;
  await db
    .update(events)
    .set({ suggestedByMemberId: approver.id })
    .where(eq(events.id, eventId));
  return { eventId, approver };
}

test("Confirm a suggested event's Edit and More actions share one line on phones, showing only Edit and an icon, and stay one to a line on desktop", async ({
  context,
  page,
}, testInfo) => {
  const { eventId, approver } = await suggestedByAnApprover();
  await signIn(context, approver.email);

  const edit = facts(page).getByRole("link", {
    name: "Edit event",
    exact: true,
  });
  const more = facts(page).getByRole("button", {
    name: "More actions",
    exact: true,
  });

  if (!isPhone(page)) {
    await page.goto(`/events/${eventId}`);
    await expectColumn(page, [edit, more]);
    expect((await drawn(edit)).words).toBe("Edit event");
    expect((await drawn(more)).words).toBe("More actions");
    for (const control of [edit, more]) {
      const { border, paddingLeft, iconAt } = await dress(control);
      expect(border).toBe("0px");
      // The icon and words start at the left, not in the middle.
      expect(iconAt).toBe(Math.round(parseFloat(paddingLeft)));
    }
    await shot(page, testInfo, "event-actions-suggested");
    await expectMenuPlaced(page, testInfo, more, "event-menu-suggested");
    return;
  }

  for (const width of PHONES) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/events/${eventId}`);
    await expectRow([edit, more]);
    await expectBordered([edit, more]);
    expect((await drawn(edit)).words).toBe("Edit");
    expect((await drawn(more)).words).toBe("");
    await expectNoSidewaysScroll(page, width);
    await shot(page, testInfo, `event-actions-suggested-${width}`);
    await expectMenuPlaced(
      page,
      testInfo,
      more,
      width === 390 ? "event-menu-suggested-390" : undefined,
    );
  }
});
