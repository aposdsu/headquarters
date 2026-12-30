import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { switchOn } from "../support/switches";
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
import { closeEvent, saveDecisions } from "../../server/actions/closing.ts";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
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
import { setAccess } from "../support/google-accounts.ts";

// Closing, the chapter settings it reads: the Events settings page's "Closing needs a
// second approval", the screens while a close waits for approval, and the "Chair" and
// "Drove" lines under names. They change chapter-wide settings, so they run one at a
// time after the other specs and put every setting back.
//
// Also here: what the page shows while Google is slow to answer for the guests, since
// that needs HQ's own Google account connected, which is chapter-wide too.
//
// Assumed markup:
// - a loading screen's box is marked aria-busy, and each of its stand-in rows is a
//   list item on a phone and a table body row on desktop, as the list's rows are;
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

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async () => {
  restoreSettings = await keepEventsSettings();
});
test.afterEach(async () => {
  await restoreSettings?.();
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
    "Members get their hours and credit once the organiser, or someone else who can close events, approves it.",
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
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: "true" },
    });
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
  await setAccess(db, "calendar");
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
  "Confirm the closing page shows its title and an empty Attendance box while Google is slow, then the list in its place",
  async ({ context, page }, testInfo) => {
    test.skip(
      !switchOn("guests") || !switchOn("google-calendars"),
      "Closing asks Google for guests' answers only with both switched on.",
    );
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
      const main = page.getByRole("main");
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toHaveText("Close event");
      await expect(
        main.getByRole("heading", { name: "Attendance", exact: true }),
      ).toBeVisible();
      const rows = main
        .locator(isPhone(page) ? "li" : "tbody tr")
        .filter({ visible: true });
      await expect(rows).toHaveCount(isPhone(page) ? 3 : 5);
      if (!isPhone(page)) {
        for (const name of ["Member", "What happened", "Credit", "Decision"]) {
          await expect(
            main.getByRole("columnheader", { name, exact: true }),
          ).toBeVisible();
        }
      }
      // Nothing that depends on the list: no counter, and nothing to press.
      await expect(main.getByText(/^\s*\d+\s*$/)).toHaveCount(0);
      await expect(main.getByText(/to decide/)).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: "Approve everyone who checked in",
        }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Close event" }),
      ).toHaveCount(0);
      // Kept for a wait far longer than this one.
      await expect(page.getByText("Still loading…")).toBeHidden();
      await expect(
        row,
        "all of that was on screen before the list",
      ).toBeHidden();
      await shot(page, testInfo, "closing-loading");

      // Ten seconds is too long to wait here, so the line's own animation is
      // checked for its length and then finished.
      const stillLoading = page.getByText("Still loading…");
      const endsAfter = () =>
        stillLoading.evaluate(
          (el) => el.getAnimations()[0]?.effect?.getComputedTiming().endTime,
        );
      expect(await endsAfter(), "it appears after 10 seconds").toBe(10_000);
      // Less motion: the bars hold still, and the line keeps its wait.
      const pulsing = () =>
        main.evaluate(
          (el) =>
            el
              .getAnimations({ subtree: true })
              .filter(
                (a) => a.effect?.getComputedTiming().iterations === Infinity,
              ).length,
        );
      expect(await pulsing(), "the bars pulse").toBeGreaterThan(0);
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await pulsing(), "the bars hold still").toBe(0);
      expect(await endsAfter(), "it still waits 10 seconds").toBe(10_000);
      await expect(stillLoading).toBeHidden();
      await stillLoading.evaluate((el) => el.getAnimations()[0]!.finish());
      await expect(stillLoading).toBeVisible();
      await expect(row, "the line showed before the list").toBeHidden();

      await expect(row).toBeVisible({ timeout: 15_000 });
      expect(
        Date.now() - started,
        "the page really waited for Google",
      ).toBeGreaterThanOrEqual(2_500);
      await expect(busy(page), "the loading screen is gone").toHaveCount(0);
      await expect(title).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: "Close event" }).first(),
      ).toBeVisible();
      await shot(page, testInfo, "closing-loaded");
    } finally {
      await googleAnswersAgain(ev.id);
    }
  },
);

// Its own test, since each try at Google lasts only a few seconds.
googleTest(
  "Confirm the closing loading screen shows rows, not the table, on a small desktop window and a tablet",
  async ({ context, page }, testInfo) => {
    test.skip(
      !switchOn("guests") || !switchOn("google-calendars"),
      "Closing asks Google for guests' answers only with both switched on.",
    );
    googleTest.skip(isPhone(page), "Widths past a phone's.");
    const { organiser, ev } = await endedEventWithSlowGoogle();
    try {
      await signIn(context, organiser.email);
      // A small desktop window with the sidebar open.
      await page.setViewportSize({ width: 1024, height: 800 });
      await page.goto("/help");
      // Not page.goto, which waits until the wait is over.
      await page.evaluate(
        (path) => window.location.assign(path),
        `/events/${ev.id}/close`,
      );
      await expect(busy(page).first()).toBeVisible();

      const main = page.getByRole("main");
      const name = main.getByText(ev.approve.name);
      for (const width of [1024, 768]) {
        await page.setViewportSize({ width, height: 800 });
        await expect(main.locator("li").filter({ visible: true })).toHaveCount(
          3,
        );
        await expect(
          main.locator("table").filter({ visible: true }),
        ).toHaveCount(0);
        await shot(page, testInfo, `closing-loading-${width}`);
      }
      await expect(name, "all of that was before the list").toHaveCount(0);
      // The whole page, so it isn't checked while it's still arriving.
      await expect(name.filter({ visible: true }).first()).toBeVisible({
        timeout: 15_000,
      });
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
      // The bar on a phone names the event only once the page's scripts run.
      if (!isPhone(page)) {
        await expect(page.getByRole("link", { name: ev.title })).toBeVisible();
      }
      for (const p of [ev.approve, ev.reject, ev.excuse]) {
        await expect(personRow(page, p.name).first()).toBeVisible();
      }
      // Found by tag: text locators skip everything inside <noscript>.
      const note = page.locator("noscript p").filter({ visible: true });
      await expect(note, "one note").toHaveCount(1);
      await expect(note).toHaveText(
        "This page needs JavaScript. Turn it on in your browser.",
      );
      await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
      // A loading screen left beside the page would repeat its title.
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      // The page starts at the top, not under the space a loading screen takes.
      // The note sits between the title and the list.
      const titleBox = (await page
        .getByRole("heading", { level: 1 })
        .boundingBox())!;
      const noteBox = (await note.boundingBox())!;
      const rowBox = (await personRow(page, ev.approve.name)
        .first()
        .boundingBox())!;
      expect(titleBox.y).toBeLessThan(page.viewportSize()!.height / 2);
      expect(noteBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
      expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(rowBox.y);
      await shot(page, testInfo, "closing-without-javascript");
    } finally {
      await context.close();
      await googleAnswersAgain(ev.id);
    }
  },
);

test("Confirm a chair who only got chair credit is told what the closed event gave them, not who closed it", async ({
  browser,
}) => {
  await getDb()
    .insert(chapterSettings)
    .values({ name: "chairCredit", value: "true" })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: "true" },
    });
  const organiser = await officer(`Org${tag()}`);
  const holder = await officer(`Holder${tag()}`, "close-events");
  const chair = await makeMember({ lastName: `Chair${tag()}`, signIn: true });
  const ev = await endedEvent(organiser.id);
  await getDb()
    .insert(eventChairs)
    .values({ eventId: ev.id, memberId: chair.id });
  await getDb().insert(eventChairCredits).values({
    eventId: ev.id,
    memberId: chair.id,
    requirementId: ev.service.id,
    amount: 60,
  });
  const actor = { memberId: holder.id };
  // Approved as having come, with no attending credit of their own.
  const saved = await saveDecisions(getDb(), actor, {
    eventId: ev.id,
    decisions: [
      {
        memberId: chair.id,
        decision: "approved",
        drove: false,
        amounts: { "attending:0": 0, "attending:1": 0 },
      },
    ],
  });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  const closed = await closeEvent(getDb(), actor, { eventId: ev.id });
  expect(closed.ok, JSON.stringify(closed)).toBe(true);

  const page = await sessionFor(browser, chair.email);
  await page.goto(`/events/${ev.id}`);
  const main = page.getByRole("main");
  await expect(
    main
      .getByText(`You got ${ev.service.name} 1h.`, { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByText(/^Closed .+ by /).filter({ visible: true }),
  ).toHaveCount(0);
});
