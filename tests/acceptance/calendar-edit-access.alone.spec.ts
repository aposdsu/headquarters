import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  credits,
  eventCredits,
  events,
  requirementTerms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// Chapter settings › Events, screen. It changes a chapter-wide setting that
// event editing reads, so it runs alone and puts back every setting the page
// saves.

needsDatabase();

test("Confirm someone who can change chapter settings turns on Chairs can edit their events at Events and sees Saved.", async ({
  context,
  page,
}, testInfo) => {
  const restore = await keepEventsSettings();
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Events", exact: true }).first(),
    ).toBeVisible();
    const box = main.getByRole("checkbox", {
      name: "Chairs can edit their events",
    });
    await expect(box).not.toBeChecked();
    await box.check();
    await click(main.getByRole("button", { name: "Save changes" }));
    await expect(
      page.getByText("Saved.", { exact: true }).first(),
    ).toBeVisible();
    await shot(page, testInfo, "chairs-can-edit-their-events");

    await page.reload();
    await expect(
      page
        .getByRole("main")
        .getByRole("checkbox", { name: "Chairs can edit their events" }),
    ).toBeChecked();
  } finally {
    await restore();
  }
});

test("Confirm cancelling an event that has started says first which credit it takes back, while late cancels are on", async ({
  context,
  page,
}, testInfo) => {
  const restore = await keepEventsSettings();
  const db = getDb();
  try {
    const id = await makeAudienceEvent({
      title: `Late cancel ${randomUUID().slice(0, 6)}`,
    });
    const [gives] = await db
      .select({
        requirementId: eventCredits.requirementId,
        termId: requirementTerms.termId,
      })
      .from(eventCredits)
      .innerJoin(
        requirementTerms,
        eq(requirementTerms.requirementId, eventCredits.requirementId),
      )
      .where(eq(eventCredits.eventId, id));
    const hour = 60 * 60 * 1000;
    await db
      .update(events)
      .set({
        startsAt: new Date(Date.now() - 2 * hour),
        endsAt: new Date(Date.now() - hour),
      })
      .where(eq(events.id, id));
    for (const firstName of ["Ana", "Ben"]) {
      const member = await makeMember({ firstName, lastName: "Late" });
      await db.insert(credits).values({
        ...gives!,
        memberId: member.id,
        eventId: id,
        amount: 60,
        source: "event",
      });
    }
    await db
      .insert(chapterSettings)
      .values({ name: "cancelAfterStart", value: "true" })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: "true" },
      });

    await signIn(context, SEEDED.exec);
    await page.goto(`/events/${id}/edit`);
    await click(page.getByRole("button", { name: "Cancel event…" }));
    const dialog = page.getByRole("dialog", { name: "Cancel this event?" });
    await expect(
      dialog.getByText(
        /^It has already started, so the credit it gave is taken back: 2 members lose Service \w+ 1h\.$/,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "cancel-takes-credit-back");
    await click(dialog.getByRole("button", { name: "Keep event" }));
    await expect(dialog).toHaveCount(0);
  } finally {
    await restore();
  }
});
