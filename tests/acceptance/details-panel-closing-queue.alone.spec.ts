import { getDb } from "../../server/db/index.ts";
import { changeChapterSettings } from "../../server/actions/chapter-settings.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { officer } from "./closing-helpers";
import {
  closeEventRow,
  endedEvent,
  person,
  tag,
} from "./details-panel-closing-helpers";
import { needsDatabase } from "./shell-helpers";

// With the chapter's second approval on, a row in the closing queue's "Closed
// events to approve" box opens its Close event page in the details panel on
// desktop, with Approve in the footer. The setting is chapter-wide, so this
// runs alone and puts it back.

needsDatabase();

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async () => {
  restoreSettings = await keepEventsSettings();
});
test.afterEach(async () => {
  await restoreSettings?.();
});

test(
  "Confirm a Closed events to approve row opens its Close event page in the panel with Approve in the footer, and the count covers only that box",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
    const r = await changeChapterSettings(
      getDb(),
      { memberId: admin.id },
      { closeNeedsApproval: true },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const t = tag();
    const owner = await person(`Owner${t}`);
    const closerOfIt = await officer(`Closer${t}`, "close-events");
    const closed = [];
    for (const [i, days] of [3, 2].entries()) {
      const e = await endedEvent({
        title: `Approve ${t} ${i}`,
        endedDaysAgo: 6,
        organiserId: owner.id,
      });
      await closeEventRow(e.id, closerOfIt.id, days);
      closed.push(e);
    }
    // Still waiting to be closed: it is in the other box and not in the count.
    await endedEvent({
      title: `Open ${t}`,
      endedDaysAgo: 2,
      organiserId: owner.id,
    });

    await signIn(context, owner.email);
    await page.goto("/closing-queue");
    const row = (title: string) =>
      page
        .getByRole("main")
        .getByRole("link", { name: new RegExp(title) })
        .first();
    await row(closed[0]!.title).click();

    await expect(page).toHaveURL(new RegExp(`event=${closed[0]!.id}`));
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", `/events/${closed[0]!.id}/close`);
    await expect(panel.getByText("1 of 2", { exact: true })).toBeVisible();
    await expect(panel.getByText(closed[0]!.title)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Approve", exact: true }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Next" }).click();
    await expect(panel.getByText("2 of 2", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`event=${closed[1]!.id}`));
    await page.keyboard.press("Escape");
    await expect(row(closed[1]!.title)).toBeFocused();
  },
);
