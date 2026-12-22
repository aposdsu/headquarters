import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  eventCars,
  eventChairCredits,
  eventChairs,
  eventCredits,
  eventGuests,
  googleEventCopies,
} from "../../server/db/schema.ts";
import { changeChapterSettings } from "../../server/actions/chapter-settings.ts";
import { saveDecisions } from "../../server/actions/closing.ts";
import { saveGoogleConnection } from "../../server/google/tokens.ts";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  endedEvent,
  eventCredit,
  officer,
  personRow,
  sessionFor,
  tag,
} from "./closing-helpers";
import { ADDRESS, FAKE, test as googleTest } from "./google-connection-helpers";
import { makeMember } from "./roster-helpers";

// Closing, the chapter settings it reads: the Events settings page's "Closing needs a
// second approval", the screens while a close waits for approval, and the "Chair" and
// "Drove" lines under names. They change chapter-wide settings, so they run one at a
// time after the other specs and put every setting back.
//
// Also here: what the page shows while Google is slow to answer for the guests, since
// that needs HQ's own Google account connected, which is chapter-wide too.
//
// Assumed markup:
// - a loading screen's box is marked aria-busy;
// - the "needs JavaScript" note is a paragraph inside <noscript>.

needsDatabase();

/** Turns the second approval on or off without the form. */
async function needApproval(on: boolean) {
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const r = await changeChapterSettings(
    getDb(),
    { memberId: admin.id },
    { closeNeedsApproval: on },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

test.afterEach(async () => {
  await needApproval(false);
  await getDb()
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, "chairCredit"));
});

test("Confirm turning on the second approval asks first, then saves it", async ({
  browser,
}, testInfo) => {
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const page = await sessionFor(browser, admin.email);
  await page.goto("/settings/chapter/events");
  const box = page.getByRole("checkbox", {
    name: "Closing needs a second approval",
  });
  await expect(box).not.toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Make closing need a second approval?");
  await shot(page, testInfo, "turn-on-approval");
  await click(dialog.getByRole("button", { name: "Turn on approval" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(box).toBeChecked();
});

test("Confirm with the second approval on, the closer's close waits and another officer's approval gives the credit", async ({
  browser,
}, testInfo) => {
  await needApproval(true);
  const organiser = await officer(`Org${tag()}`);
  const closer = await officer(`Closer${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  await saveDecisions(
    getDb(),
    { memberId: closer.id },
    {
      eventId: ev.id,
      decisions: [
        { memberId: ev.approve.id, decision: "approved", drove: false },
        { memberId: ev.reject.id, decision: "rejected", drove: false },
      ],
    },
  );

  const closerPage = await sessionFor(browser, closer.email);
  await closerPage.goto(`/events/${ev.id}/close`);
  await click(closerPage.getByRole("button", { name: "Close event" }).first());
  const confirm = closerPage.getByRole("dialog");
  await expect(confirm).toContainText(
    "Members get their hours and credit once someone else approves it",
  );
  await click(confirm.getByRole("button", { name: "Close event" }));
  await expect(
    closerPage.getByText("Waiting for approval").first(),
  ).toBeVisible();
  await expect(closerPage.getByRole("button", { name: "Approve" })).toHaveCount(
    0,
  );
  expect(await eventCredit(ev.id)).toEqual([]);

  const approverPage = await sessionFor(browser, organiser.email);
  await approverPage.goto(`/events/${ev.id}/close`);
  await expect(approverPage.getByText(/closed this event/)).toBeVisible();
  await shot(approverPage, testInfo, "waiting-for-approval");
  await click(
    approverPage.getByRole("button", { name: "Approve", exact: true }),
  );
  const approve = approverPage.getByRole("dialog");
  await expect(approve).toContainText("Approve this close?");
  await click(approve.getByRole("button", { name: "Approve", exact: true }));
  await expect(
    approverPage.getByText("Approved. Members have their credit."),
  ).toBeVisible();
  await expect.poll(async () => (await eventCredit(ev.id)).length).toBe(2);
  expect(
    (await eventCredit(ev.id)).every((c) => c.memberId === ev.approve.id),
  ).toBe(true);
});

test("Confirm the closing list shows Chair · +1h and Drove · +1h under names", async ({
  browser,
}, testInfo) => {
  await getDb()
    .insert(chapterSettings)
    .values({ name: "chairCredit", value: "true" })
    .onConflictDoNothing();
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const chair = await makeMember({
    firstName: "Chair",
    lastName: `Closing${ev.t}`,
  });
  const db = getDb();
  await db.insert(eventChairs).values({ eventId: ev.id, memberId: chair.id });
  await db.insert(eventChairCredits).values({
    eventId: ev.id,
    memberId: chair.id,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db
    .insert(eventCars)
    .values({ eventId: ev.id, driverId: ev.approve.id, seats: 3 });

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await expect(personRow(page, `Chair Closing${ev.t}`).first()).toContainText(
    "Chair · +1h",
  );
  await expect(personRow(page, ev.approve.name).first()).toContainText(
    "Drove · +1h",
  );
  await expect(personRow(page, ev.reject.name).first()).not.toContainText(
    "Drove",
  );
  await shot(page, testInfo, "chair-and-driver-lines");
});

const busy = (page: Page) =>
  page.locator('[aria-busy="true"]').filter({ visible: true });

/** The made-up key the test servers encrypt HQ's Google tokens with. */
const TOKEN_KEY = "ZTJlLW9ubHktMzItYnl0ZXMta2V5LWZvci10ZXN0cyE=";

/** How HQ's calendar account's reads from the fake Google go from now on. */
async function calendarReads(mode: "ok" | "hang") {
  const r = await fetch(`${FAKE}/__fake/mode`, {
    method: "POST",
    body: JSON.stringify({ address: ADDRESS.calendar, mode }),
  });
  expect(r.ok, "the fake Google took the mode").toBe(true);
}

/**
 * An ended event with a guest invited by email and a copy in Google, while Google
 * doesn't answer: its closing page asks for the guest's answer and waits until it
 * gives up, so the page takes a few seconds to have its list.
 */
async function endedEventWithSlowGoogle() {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  await db.insert(eventGuests).values({
    eventId: ev.id,
    name: `Guest ${ev.t}`,
    email: `guest-${ev.t}@example.com`,
  });
  await db.insert(googleEventCopies).values({
    eventId: ev.id,
    googleCalendarId: `closing-${ev.t}@group.calendar.google.com`,
  });
  await saveGoogleConnection(
    db,
    {
      account: "calendar",
      email: ADDRESS.calendar,
      // The fake accepts a stored token of this shape as that address's.
      refreshToken: `refresh-${ADDRESS.calendar}`,
      scopes: [],
    },
    { GOOGLE_TOKEN_ENCRYPTION_KEY: TOKEN_KEY },
  );
  await calendarReads("hang");
  return { organiser, ev };
}

async function googleAnswersAgain(eventId: string) {
  await calendarReads("ok");
  await getDb()
    .delete(googleEventCopies)
    .where(eq(googleEventCopies.eventId, eventId));
}

googleTest(
  "Confirm the closing page shows a loading screen while Google is slow, then the list in its place",
  async ({ context, page }, testInfo) => {
    const { organiser, ev } = await endedEventWithSlowGoogle();
    try {
      await signIn(context, organiser.email);
      await page.goto("/help");
      const row = personRow(page, ev.approve.name).first();
      // Not page.goto: that waits for the whole page and then checks it, by which
      // time the wait this test is about is over.
      const started = Date.now();
      await page.evaluate(
        (path) => window.location.assign(path),
        `/events/${ev.id}/close`,
      );

      await expect(
        busy(page).first(),
        "a loading screen shows while the page waits",
      ).toBeVisible();
      await expect(row, "the list isn't there yet").toBeHidden();
      await shot(page, testInfo, "closing-loading");

      await expect(row).toBeVisible({ timeout: 15_000 });
      expect(
        Date.now() - started,
        "the page really waited for Google",
      ).toBeGreaterThanOrEqual(2_500);
      await expect(busy(page), "the loading screen is gone").toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await shot(page, testInfo, "closing-loaded");
    } finally {
      await googleAnswersAgain(ev.id);
    }
  },
);

googleTest(
  "Confirm without JavaScript the closing page shows its note and its list and no loading screen, even when Google is slow",
  async ({ browser }, testInfo) => {
    const { organiser, ev } = await endedEventWithSlowGoogle();
    // Its own context: the shared page is checked with axe, which can't run
    // where scripts are off.
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      await signIn(context, organiser.email);
      const page = await context.newPage();
      await page.goto(`/events/${ev.id}/close`);

      await expect(
        page.getByRole("heading", { level: 1, name: "Close event" }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: ev.title })).toBeVisible();
      for (const p of [ev.approve, ev.reject, ev.excuse]) {
        await expect(personRow(page, p.name).first()).toBeVisible();
      }
      // Found by tag: text locators skip everything inside <noscript>.
      const note = page.locator("noscript p").filter({ visible: true });
      await expect(note, "one note").toHaveCount(1);
      await expect(note).toContainText("JavaScript");
      await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
      // A loading screen left beside the page would repeat its title.
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      // The page starts at the top, not under the space a loading screen takes.
      const title = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect(title!.y).toBeLessThan(page.viewportSize()!.height / 2);
      await shot(page, testInfo, "closing-without-javascript");
    } finally {
      await context.close();
      await googleAnswersAgain(ev.id);
    }
  },
);
