import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMeeting } from "./event-minutes-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { isPhone, needsDatabase, shot } from "./shell-helpers";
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
      share,
      ...((await guests.count()) ? [guests] : []),
      more,
    ]);
    expect((await drawn(edit)).words).toBe("Edit event");
    expect((await drawn(more)).words).toBe("More actions");
    await shot(page, testInfo, "event-actions-organiser");
    return;
  }

  for (const width of [...PHONES, TABLET]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/events/${m.eventId}`);
    await expect(more).toBeVisible();
    const tablet = width === TABLET;
    await expectRow([
      edit,
      share,
      ...(tablet && (await guests.count()) ? [guests] : []),
      more,
    ]);
    if (!tablet) await expect(guests).toHaveCount(0);
    expect((await drawn(edit)).words).toBe(tablet ? "Edit event" : "Edit");
    expect((await drawn(share)).words).toBe("Share");
    expect((await drawn(more)).words).toBe(tablet ? "More actions" : "");
    await expectNoSidewaysScroll(page, width);
    await shot(page, testInfo, `event-actions-organiser-${width}`);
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

  const share = facts(page).getByRole("button", { name: "Share", exact: true });
  const link = facts(page).getByRole("button", {
    name: "Link minutes",
    exact: true,
  });

  if (!isPhone(page)) {
    await page.goto(`/events/${eventId}`);
    await expectColumn(page, [share, link]);
    await shot(page, testInfo, "event-actions-manager");
    return;
  }

  for (const width of [...PHONES, TABLET]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/events/${eventId}`);
    await expectRow([share, link]);
    await expectNoSidewaysScroll(page, width);
    await shot(page, testInfo, `event-actions-manager-${width}`);
  }
});
