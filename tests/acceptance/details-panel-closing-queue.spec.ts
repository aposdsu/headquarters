import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { back } from "./discard-helpers";
import {
  endedEvent,
  person,
  suggestedEvent,
  tag,
} from "./details-panel-closing-helpers";
import { officer } from "./closing-helpers";
import { needsDatabase } from "./shell-helpers";

// On the closing queue, a row in any of its boxes opens its page in a details
// panel from the right on tablet and desktop, and the full page on phones. The
// position and Previous and Next stay within the box the row is in. The row is
// in the address as ?event=<id>. This file covers "Waiting to be closed" and
// "Waiting for approval"; "Closed events to approve" needs the chapter's second
// approval switched on, so it is in details-panel-closing-queue.alone.spec.ts.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const DIALOG = (page: Page) => page.getByRole("dialog");

async function closer() {
  const owner = await person(`Owner${tag()}`);
  const t = tag();
  const events = [];
  for (const [i, days] of [3, 2, 1].entries()) {
    events.push(
      await endedEvent({
        title: `Panel ${t} ${i}`,
        endedDaysAgo: days,
        organiserId: owner.id,
      }),
    );
  }
  return { owner, t, events };
}

/** A desktop row's link, or a phone row's link, named by the event's title. */
const rowLink = (page: Page, title: string) =>
  main(page)
    .getByRole("link", { name: new RegExp(title) })
    .first();

/** The events in the order the page lists them (oldest first). */
async function listed(page: Page, events: { id: string; title: string }[]) {
  const ys = await Promise.all(
    events.map(async (e) => (await rowLink(page, e.title).boundingBox())!.y),
  );
  return events
    .map((e, i) => ({ e, y: ys[i]! }))
    .sort((a, b) => a.y - b.y)
    .map((x) => x.e);
}

test.describe("details panel on the closing queue", { tag: "@desktop" }, () => {
  test("Confirm a Waiting to be closed row opens its Close event page in a panel, with Open full page, the position, Previous, Next, Close, the event's name under the title and the page's main action in the footer", async ({
    context,
    page,
  }) => {
    const w = await closer();
    await signIn(context, w.owner.email);
    await page.goto("/closing-queue");
    const rows = await listed(page, w.events);
    await rowLink(page, rows[0]!.title).click();

    await expect(page).toHaveURL(new RegExp(`event=${rows[0]!.id}`));
    const panel = DIALOG(page);
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", `/events/${rows[0]!.id}/close`);
    await expect(panel.getByText("1 of 3", { exact: true })).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Previous" }),
    ).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Next" })).toBeEnabled();
    await expect(
      panel.getByRole("button", { name: "Close", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: "Close event" }),
    ).toBeVisible();
    await expect(panel.getByText(rows[0]!.title)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Close event" }),
    ).toBeVisible();
  });

  test("Confirm Next and Previous move through the Waiting to be closed rows and keep focus on the button pressed", async ({
    context,
    page,
  }) => {
    const w = await closer();
    await signIn(context, w.owner.email);
    await page.goto("/closing-queue");
    const rows = await listed(page, w.events);
    await rowLink(page, rows[0]!.title).click();
    const panel = DIALOG(page);
    const next = panel.getByRole("button", { name: "Next" });
    await next.click();
    await expect(panel.getByText("2 of 3", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`event=${rows[1]!.id}`));
    await expect(panel.getByText(rows[1]!.title)).toBeVisible();
    await expect(next).toBeFocused();
  });

  for (const how of ["Escape", "Back"] as const) {
    test(`Confirm ${how} closes the closing queue panel, drops the event from the address and returns focus to its row`, async ({
      context,
      page,
    }) => {
      const w = await closer();
      await signIn(context, w.owner.email);
      await page.goto("/closing-queue");
      const rows = await listed(page, w.events);
      const link = rowLink(page, rows[1]!.title);
      await link.click();
      await expect(DIALOG(page)).toBeVisible();
      if (how === "Escape") await page.keyboard.press("Escape");
      else await back(page);
      await expect(DIALOG(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/event=/);
      await expect(link).toBeFocused();
    });
  }

  test("Confirm a shared closing queue link with an event opens the panel straight away", async ({
    context,
    page,
  }) => {
    const w = await closer();
    await signIn(context, w.owner.email);
    const target = w.events[2]!;
    await page.goto(`/closing-queue?event=${target.id}`);
    await expect(DIALOG(page)).toBeVisible();
    await expect(DIALOG(page).getByText(target.title)).toBeVisible();
  });

  test("Confirm a Waiting for approval row opens the suggested event in the panel with Approve and Decline… in the footer, Open full page to the event, and a count of that box's rows only", async ({
    context,
    page,
  }) => {
    const t = tag();
    const suggester = await officer(`Suggest${t}`, "suggest-events");
    const editor = await officer(`Approve${t}`, "edit-all-calendars");
    const mine = [
      {
        title: `Trivia ${t} a`,
        id: await suggestedEvent(suggester.id, `Trivia ${t} a`),
      },
      {
        title: `Trivia ${t} b`,
        id: await suggestedEvent(suggester.id, `Trivia ${t} b`),
      },
    ];
    // An ended event in "Waiting to be closed" must not count in this box.
    await endedEvent({
      title: `Ended ${t}`,
      endedDaysAgo: 2,
      organiserId: editor.id,
    });
    await signIn(context, editor.email);
    await page.goto("/closing-queue");
    const box = page
      .getByRole("heading", { name: "Waiting for approval" })
      .locator("xpath=ancestor::*[.//a][1]");
    const boxLinks = box.getByRole("link");
    const hrefs = await boxLinks.evaluateAll((els) =>
      els.map((el) => el.getAttribute("href") ?? ""),
    );
    const index = hrefs.findIndex((h) => h.includes(mine[0]!.id));
    expect(index).toBeGreaterThanOrEqual(0);
    await box.getByRole("link", { name: new RegExp(mine[0]!.title) }).click();

    await expect(page).toHaveURL(new RegExp(`event=${mine[0]!.id}`));
    const panel = DIALOG(page);
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", `/events/${mine[0]!.id}`);
    await expect(
      panel.getByText(`${index + 1} of ${hrefs.length}`, { exact: true }),
    ).toBeVisible();
    await expect(panel.getByRole("button", { name: "Approve" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Decline…" })).toBeVisible();
  });
});

test("Confirm on a phone a Waiting to be closed row opens the full Close event page with no panel", async ({
  context,
  page,
}) => {
  const w = await closer();
  await signIn(context, w.owner.email);
  await page.goto("/closing-queue");
  await rowLink(page, w.events[0]!.title).click();
  await expect(page).toHaveURL(new RegExp(`/events/${w.events[0]!.id}/close$`));
  await expect(
    page.getByRole("heading", { name: "Close event", level: 1 }),
  ).toBeVisible();
  await expect(DIALOG(page)).toHaveCount(0);
});
