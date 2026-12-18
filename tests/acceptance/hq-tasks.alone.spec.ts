import { inArray } from "drizzle-orm";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { click, needsDatabase, shot } from "./shell-helpers";
import { officer, sessionFor, tag } from "./closing-helpers";
import { pastEvent } from "./hq-tasks-helpers";

// "Who gets the Close task" on Chapter settings › Events, and the Close task's line
// while closing needs a second approval. Both settings are the whole chapter's, so
// this runs alone and puts them back.

needsDatabase();

const NAMES = ["closeTaskTo", "closeNeedsApproval"];

test("Confirm an officer chooses who gets the Close task, it's saved, and the task list follows it", async ({
  browser,
}, testInfo) => {
  const db = getDb();
  const kept = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, NAMES));
  const clear = () =>
    db.delete(chapterSettings).where(inArray(chapterSettings.name, NAMES));
  try {
    await clear();
    const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
    const organiser = await officer(`Org${tag()}`);
    const closer = await officer(`Closer${tag()}`, "close-events");
    const ev = await pastEvent(organiser.id);
    const closerPage = await sessionFor(browser, closer.email);
    const closeRow = closerPage
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: `Close ${ev.title}` });
    await closerPage.goto("/tasks");
    await expect(closerPage.getByRole("tab", { name: /^To do/ })).toBeVisible();
    await expect(closeRow).toHaveCount(0);

    const page = await sessionFor(browser, admin.email);
    await page.goto("/settings/chapter/events");
    const group = page.getByRole("radiogroup", {
      name: "Who gets the Close task",
    });
    const first = group.getByRole("radio", {
      name: /The event's organiser and chairs/,
    });
    const everyone = group.getByRole("radio", {
      name: /Everyone who can close the event/,
    });
    await expect(first).toBeChecked();
    await expect(group).toContainText(
      "Others who can close events still can, from the Closing queue.",
    );
    await expect(group).toContainText(
      "Each of them gets the task, and it's done for everyone once one of them closes the event.",
    );
    await click(everyone);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.reload();
    await expect(everyone).toBeChecked();
    await shot(page, testInfo, "close-task-setting");
    await page.goto("/settings");
    await expect(page.getByRole("main")).toContainText(
      "Close task to everyone who can close",
    );

    await closerPage.reload();
    await expect(closeRow).toContainText(
      "Added by HQ · Ticks off when it's closed",
    );
    await expect(closeRow).not.toContainText("Someone else then approves it.");

    await db
      .insert(chapterSettings)
      .values({ name: "closeNeedsApproval", value: "true" })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: "true" },
      });
    await closerPage.reload();
    await expect(closeRow).toContainText(
      "Added by HQ · Ticks off when it's closed. Someone else then approves it.",
    );
  } finally {
    await clear();
    if (kept.length) await db.insert(chapterSettings).values(kept);
  }
});
