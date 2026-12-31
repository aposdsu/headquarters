import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventAttendance,
  eventAttendanceDecisions,
  eventCars,
  eventCheckIns,
  eventCredits,
  events,
  eventSignUps,
  members,
  requirements,
  requirementTerms,
  storedFiles,
} from "../../server/db/schema.ts";
import {
  closeEvent,
  reopenEvent,
  saveDecisions,
} from "../../server/actions/closing.ts";
import {
  linkEvents,
  submitAttendance,
  updateEvent,
} from "../../server/actions/events.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import {
  endedEvent,
  eventCredit,
  execId,
  officer,
  personRow,
  sessionFor,
  tag,
} from "./closing-helpers";
import { makeMember, THIS_TERM } from "./roster-helpers";
import { seedFile } from "./stored-files-helpers";
import { clickReady } from "./events-calendar-helpers";

// Closing and reopening an event, screens: the event page's "Close event", the Close
// event page (/events/{id}/close) and "Reopen event...". The rules (once-only credit,
// two closers at once, drivers, chairs, the second approval) are in closing.test.ts;
// the settings page and the second approval's screens are in closing.alone.spec.ts.
// What a closed event's page tells each member on its list is at the end.
// These tests rely on the second approval being off, its starting value; the ones
// that turn it on run apart.
//
// SHARED STATE: every test makes its own organiser, event, requirements and people.

needsDatabase();

const MAIN = (page: import("@playwright/test").Page) => page.getByRole("main");

test("Confirm the closer works one list, approves, rejects or excuses each person, and closing gives credit to the approved only", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const page = await sessionFor(browser, organiser.email);

  await page.goto(`/events/${ev.id}`);
  await click(control(page, "Close event").first());
  await expect(page).toHaveURL(new RegExp(`/events/${ev.id}/close$`));
  await expect(
    page.getByRole("heading", { name: "Close event" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: ev.title })).toBeVisible();
  // One list: all three people, what happened to them, and no decision yet.
  for (const p of [ev.approve, ev.reject, ev.excuse]) {
    await expect(personRow(page, p.name).first()).toBeVisible();
  }
  await expect(personRow(page, ev.approve.name).first()).toContainText(
    /Checked in/,
  );
  await expect(personRow(page, ev.reject.name).first()).toContainText(
    /Signed up, didn't check in/,
  );

  await click(
    personRow(page, ev.approve.name)
      .first()
      .getByRole("radio", { name: "Approved" }),
  );
  await click(
    personRow(page, ev.reject.name)
      .first()
      .getByRole("radio", { name: "Rejected" }),
  );
  await click(
    personRow(page, ev.excuse.name)
      .first()
      .getByRole("radio", { name: "Excused" }),
  );
  await shot(page, testInfo, "close-list-decided");

  await click(page.getByRole("button", { name: "Close event" }).first());
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 approved, 1 rejected, 1 excused");
  await click(dialog.getByRole("button", { name: "Close event" }));
  await expect(
    page.getByText("Closed", { exact: false }).first(),
  ).toBeVisible();

  await expect.poll(async () => (await eventCredit(ev.id)).length).toBe(2);
  const given = await eventCredit(ev.id);
  expect(
    given.every((c) => c.memberId === ev.approve.id && c.source === "event"),
  ).toBe(true);
  expect(given.find((c) => c.requirementId === ev.service.id)?.amount).toBe(60);
  expect(given.find((c) => c.requirementId === ev.fellowship.id)?.amount).toBe(
    120,
  );
  await shot(page, testInfo, "closed");
});

test("Confirm changing one person's credit gives them that amount and everyone else the event's amounts", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);

  const row = personRow(page, ev.approve.name).first();
  await click(row.getByRole("radio", { name: "Approved" }));
  await click(
    personRow(page, ev.reject.name)
      .first()
      .getByRole("radio", { name: "Approved" }),
  );
  await click(row.getByRole("button", { name: "More actions" }));
  await click(page.getByRole("menuitem", { name: "Change credit…" }));
  const sheet = page.getByRole("dialog", { name: "Change credit" });
  await sheet.getByLabel(ev.service.name).fill("2");
  await shot(page, testInfo, "change-credit");
  await click(sheet.getByRole("button", { name: "Save credit" }));
  await expect(row).toContainText(`Credit changed: ${ev.service.name} 2h`);

  await click(page.getByRole("button", { name: "Close event" }).first());
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Close event" }),
  );
  await expect.poll(async () => (await eventCredit(ev.id)).length).toBe(4);
  const given = await eventCredit(ev.id);
  const amount = (m: { id: string }, r: { id: string }) =>
    given.find((c) => c.memberId === m.id && c.requirementId === r.id)?.amount;
  expect(amount(ev.approve, ev.service)).toBe(120);
  expect(amount(ev.approve, ev.fellowship)).toBe(120);
  expect(amount(ev.reject, ev.service)).toBe(60);
  expect(amount(ev.reject, ev.fellowship)).toBe(120);
});

test("Confirm changing credit for a counter requirement takes a whole number and saves it", async ({
  browser,
}) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  await getDb()
    .update(requirements)
    .set({ kind: "counter" })
    .where(eq(requirements.id, ev.service.id));
  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);

  const row = personRow(page, ev.approve.name).first();
  await click(row.getByRole("radio", { name: "Approved" }));
  await click(row.getByRole("button", { name: "More actions" }));
  await click(page.getByRole("menuitem", { name: "Change credit…" }));
  const sheet = page.getByRole("dialog", { name: "Change credit" });
  await sheet.getByLabel(ev.service.name).fill("3");
  await click(sheet.getByRole("button", { name: "Save credit" }));
  await expect(page.getByText("Credit changed.").first()).toBeVisible();
  await expect(sheet).toBeHidden();

  await click(page.getByRole("button", { name: "Close event" }).first());
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Close event" }),
  );
  await expect
    .poll(async () => {
      const given = await eventCredit(ev.id);
      return given.find(
        (c) =>
          c.memberId === ev.approve.id && c.requirementId === ev.service.id,
      )?.amount;
    })
    .toBe(3);
});

test("Confirm reopening a closed event takes back exactly the credit closing gave and keeps credit added by hand", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const actor = { memberId: organiser.id };
  await saveDecisions(getDb(), actor, {
    eventId: ev.id,
    decisions: [
      { memberId: ev.approve.id, decision: "approved", drove: false },
    ],
  });
  const closed = await closeEvent(getDb(), actor, { eventId: ev.id });
  expect(closed.ok, JSON.stringify(closed)).toBe(true);
  await getDb().insert(credits).values({
    requirementId: ev.service.id,
    termId: THIS_TERM,
    memberId: ev.approve.id,
    amount: 30,
    note: "Tutoring",
    source: "hand",
  });

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}`);
  await expect(page.getByText(/^Closed/).first()).toBeVisible();
  await click(control(page, "Reopen event…").first());
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Credit added by hand stays.");
  await shot(page, testInfo, "reopen-confirm");
  await click(dialog.getByRole("button", { name: /^Reopen/ }));

  await expect
    .poll(
      async () =>
        (
          await getDb()
            .select()
            .from(credits)
            .where(eq(credits.memberId, ev.approve.id))
        ).length,
    )
    .toBe(1);
  expect(await eventCredit(ev.id)).toEqual([]);
  const [row] = await getDb().select().from(events).where(eq(events.id, ev.id));
  expect(row!.closedAt).toBeNull();
  await expect(control(page, "Close event").first()).toBeVisible();
});

test("Confirm a member who can't close the event is not offered Close event and sees no closing list", async ({
  browser,
}) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const member = await makeMember({ lastName: `Plain${tag()}`, signIn: true });
  const page = await sessionFor(browser, member.email);
  await page.goto(`/events/${ev.id}`);
  await expect(
    page.getByRole("heading", { name: ev.title }).first(),
  ).toBeVisible();
  await expect(control(page, "Close event")).toHaveCount(0);
  await page.goto(`/events/${ev.id}/close`);
  await expect(page.getByRole("heading", { name: "Close event" })).toHaveCount(
    0,
  );
  await expect(MAIN(page).getByText(ev.approve.name)).toHaveCount(0);
});

/** The box that holds the list of people. */
const attendanceBox = (page: import("@playwright/test").Page) =>
  MAIN(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Attendance" }) });

/**
 * Waits for the list itself before anything is measured. The loading screen has
 * an Attendance box and a table of its own, and can still be up once the page
 * has loaded; measured as it's swapped for the list, its box is 0 wide. Only
 * the list has a decision to make, so that comes first: before the loading
 * screen appears there's no busy box either.
 */
async function listLoaded(page: import("@playwright/test").Page) {
  await expect(MAIN(page).getByRole("radiogroup").first()).toBeVisible();
  await expect(
    page.locator('[aria-busy="true"]').filter({ visible: true }),
  ).toHaveCount(0);
  // The server's HTML already shows the list, and a press on it before React
  // has taken it over is lost.
  const radio = MAIN(page).getByRole("radio").first();
  await expect
    .poll(
      () =>
        radio.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the page has hydrated the list" },
    )
    .toBe(true);
}

// Measured rather than asked whether it's visible: a button the box cuts off
// still counts as visible. Nothing is scrolled first, since scrolling would
// bring a cut-off button back.
async function expectWhole(
  page: import("@playwright/test").Page,
  target: import("@playwright/test").Locator,
) {
  const inner = (await target.boundingBox())!;
  const outer = (await attendanceBox(page).boundingBox())!;
  const window = page.viewportSize()!;
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.x + inner.width).toBeLessThanOrEqual(window.width);
  expect(inner.y).toBeGreaterThanOrEqual(0);
  expect(inner.y + inner.height).toBeLessThanOrEqual(window.height);
}

/** How far the page scrolls sideways, in pixels. */
const sideways = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

test("Confirm on a small desktop window with the sidebar open, people are listed in rows with every button on screen", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "A desktop width.");
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const page = await sessionFor(browser, organiser.email);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);
  await expect(
    page.getByRole("button", { name: "Collapse sidebar" }),
  ).toBeVisible();

  const rows = [ev.approve, ev.reject, ev.excuse].map((p) =>
    MAIN(page).getByRole("listitem").filter({ hasText: p.name }),
  );
  for (const row of rows) await expect(row).toBeVisible();
  await expect(MAIN(page).getByRole("table")).toHaveCount(0);
  await shot(page, testInfo, "closing-list-1024-sidebar-open");

  expect(await sideways(page), "the page doesn't scroll sideways").toBe(0);
  for (const row of rows) {
    await expectWhole(page, row.getByRole("button", { name: "More actions" }));
    const control = row.getByRole("radiogroup");
    await expectWhole(page, control);
    const size = (await control.boundingBox())!;
    expect(Math.round(size.width)).toBe(300);
    expect(Math.round(size.height)).toBe(32);
  }
  for (const row of rows) {
    await click(row.getByRole("button", { name: "More actions" }));
    // The menu opened just before can still be in the page, closed and unseen,
    // so take the item from the open one.
    await click(
      page
        .locator('[role="menu"][data-state="open"]')
        .getByRole("menuitem", { name: "Change credit…" }),
    );
    const sheet = page.getByRole("dialog", { name: "Change credit" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
});

test("Confirm on a small desktop window with the sidebar collapsed, people are listed in the table with every button on screen", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "A desktop width.");
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const page = await sessionFor(browser, organiser.email);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  // Loaded afresh, so nothing is measured while the sidebar is still moving.
  await page.reload();
  await listLoaded(page);
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();

  await expect(MAIN(page).getByRole("table")).toBeVisible();
  await expect(MAIN(page).getByRole("listitem")).toHaveCount(0);
  await shot(page, testInfo, "closing-list-1024-sidebar-collapsed");

  expect(await sideways(page), "the page doesn't scroll sideways").toBe(0);
  for (const p of [ev.approve, ev.reject, ev.excuse]) {
    const row = MAIN(page).getByRole("row").filter({ hasText: p.name });
    await expectWhole(page, row.getByRole("button", { name: "More actions" }));
  }
});

/** The list's width from which desktop shows the table instead of rows. */
const TABLE_FROM = 880;

/**
 * Gives an ended event what widens the table most: someone who checked in with a
 * photo and has a long name, a surname of one very long word, long requirement
 * names, and someone whose sent attendance is one long link. Returns their names,
 * the link, and how to take away the photo (every stored file is listed on one
 * page) and what was sent.
 */
async function widenList(ev: Awaited<ReturnType<typeof endedEvent>>) {
  const db = getDb();
  const rename = async (id: string, firstName: string, lastName: string) => {
    await db
      .update(members)
      .set({ firstName, lastName })
      .where(eq(members.id, id));
    return `${firstName} ${lastName}`;
  };
  const names = [
    await rename(ev.approve.id, "Maria", `Montgomery-Featherstonehaugh${ev.t}`),
    await rename(
      ev.reject.id,
      "Reject",
      `Wolfeschlegelsteinhausenbergerdorff${ev.t}`,
    ),
    ev.excuse.name,
  ];
  for (const [requirement, name] of [
    [ev.service, "Community service and environmental stewardship"],
    [ev.fellowship, "Brotherhood fellowship and leadership development"],
  ] as const) {
    await db
      .update(requirements)
      .set({ name: `${name} ${ev.t}` })
      .where(eq(requirements.id, requirement.id));
  }
  // The row is enough: the thumbnail keeps its size with no picture behind it.
  const photo = await seedFile(ev.t, "check-in-photo", {
    object: false,
    belongsToId: ev.id,
  });
  await db
    .update(eventCheckIns)
    .set({ method: "photo", photoFileId: photo.id })
    .where(eq(eventCheckIns.eventId, ev.id));
  const link = `https://example.com/${"a".repeat(280)}`;
  const sent = await submitAttendance(
    db,
    { memberId: ev.excuse.id },
    { id: ev.id, summary: link },
  );
  expect(sent.ok, JSON.stringify(sent)).toBe(true);
  const restore = async () => {
    await db.delete(eventAttendance).where(eq(eventAttendance.eventId, ev.id));
    await db
      .update(eventCheckIns)
      .set({ method: "hand", photoFileId: null })
      .where(eq(eventCheckIns.eventId, ev.id));
    await db.delete(storedFiles).where(eq(storedFiles.id, photo.id));
  };
  return { names, link, restore };
}

test("Confirm at the narrowest window that shows the table, a long name, a check-in photo and a long link leave every button and decision on screen", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "A desktop width.");
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const { names, link, restore } = await widenList(ev);
  try {
    const page = await sessionFor(browser, organiser.email);
    // Tall enough that the long link never puts a row below the window.
    const height = 1600;
    await page.setViewportSize({ width: 1280, height });
    await page.goto(`/events/${ev.id}/close`);
    await listLoaded(page);
    await expect(
      page.getByRole("button", { name: "Collapse sidebar" }),
    ).toBeVisible();
    // The width inside the box's border, which is what the page goes by.
    const listWidth = () =>
      attendanceBox(page).evaluate((el) => el.clientWidth);
    // What the sidebar and the margins take from the window.
    const beside = 1280 - (await listWidth());
    const narrowest = TABLE_FROM + beside;

    await page.setViewportSize({ width: narrowest, height });
    await expect.poll(listWidth).toBe(TABLE_FROM);
    await expect(MAIN(page).getByRole("table")).toBeVisible();
    await expect(MAIN(page).getByRole("listitem")).toHaveCount(0);
    await expect(
      MAIN(page).getByRole("button", { name: /View .* photo/ }),
    ).toBeVisible();
    await shot(page, testInfo, "closing-list-narrowest-table");
    expect(await sideways(page), "the page doesn't scroll sideways").toBe(0);
    for (const name of names) {
      const row = MAIN(page).getByRole("row").filter({ hasText: name });
      await expectWhole(
        page,
        row.getByRole("button", { name: "More actions" }),
      );
      await expectWhole(page, row.getByRole("radiogroup"));
    }
    await expect(MAIN(page).getByRole("row").getByText(link)).toBeVisible();
    // A word on two lines is drawn as two boxes.
    const split = await MAIN(page)
      .getByRole("row")
      .getByText("Sent a photo")
      .evaluate((el) => {
        const text = el.firstChild!;
        return [...text.textContent!.matchAll(/\S+/g)]
          .filter((word) => {
            const range = document.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return range.getClientRects().length > 1;
          })
          .map((word) => word[0]);
      });
    expect(split, "Sent a photo breaks only between words").toEqual([]);

    await page.setViewportSize({ width: narrowest - 1, height });
    await expect.poll(listWidth).toBe(TABLE_FROM - 1);
    await expect(MAIN(page).getByRole("table")).toHaveCount(0);
    await shot(page, testInfo, "closing-list-just-under-table");
    expect(await sideways(page), "the page doesn't scroll sideways").toBe(0);
    for (const name of names) {
      const row = MAIN(page).getByRole("listitem").filter({ hasText: name });
      await expectWhole(
        page,
        row.getByRole("button", { name: "More actions" }),
      );
      await expectWhole(page, row.getByRole("radiogroup"));
    }
    // The link wraps in its own part of the row, short of the decision.
    const linkRow = MAIN(page).getByRole("listitem").filter({ hasText: link });
    const said = linkRow.getByText(link);
    expect(
      await said.evaluate((el) => el.scrollWidth - el.clientWidth),
      "the link doesn't spill out of its line",
    ).toBeLessThanOrEqual(0);
    const saidBox = (await said.boundingBox())!;
    const decisionBox = (await linkRow.getByRole("radiogroup").boundingBox())!;
    expect(saidBox.x + saidBox.width).toBeLessThanOrEqual(decisionBox.x);
  } finally {
    await restore();
  }
});

test("Confirm Approve everyone who checked in approves only the checked-in people with no decision, keeps every Rejected and Excused one, and goes away once none is left", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const second = await officer(`Second${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  // The one person checked in already has no decision. Two more of the three
  // check in too, then a fourth who checks in and a fifth who never does.
  const signedUp = async (first: string) => {
    const m = await makeMember({
      firstName: first,
      lastName: `Closing${ev.t}`,
      signIn: false,
    });
    await db.insert(eventSignUps).values({ eventId: ev.id, memberId: m.id });
    return { ...m, name: `${first} Closing${ev.t}` };
  };
  const late = await signedUp("Elsewhere");
  const absent = await signedUp("Absent");
  await db.insert(eventCheckIns).values(
    [ev.reject, ev.excuse, late].map((p) => ({
      eventId: ev.id,
      memberId: p.id,
      method: "hand" as const,
    })),
  );
  const decisions = async () =>
    Object.fromEntries(
      (
        await db
          .select()
          .from(eventAttendanceDecisions)
          .where(eq(eventAttendanceDecisions.eventId, ev.id))
      ).map((d) => [d.memberId, d.decision]),
    );

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);
  const choice = (who: { name: string }, name: string) =>
    personRow(page, who.name).first().getByRole("radio", { name });
  await click(choice(ev.reject, "Rejected"));
  await click(choice(ev.excuse, "Excused"));
  await expect.poll(decisions).toEqual({
    [ev.reject.id]: "rejected",
    [ev.excuse.id]: "excused",
  });
  // A second officer decides after this page loaded, so it doesn't know.
  const saved = await saveDecisions(
    db,
    { memberId: second.id },
    {
      eventId: ev.id,
      decisions: [{ memberId: late.id, decision: "rejected", drove: false }],
    },
  );
  expect(saved.ok, JSON.stringify(saved)).toBe(true);

  const approveAll = MAIN(page).getByRole("button", {
    name: "Approve everyone who checked in",
  });
  await click(approveAll);
  await expect
    .poll(async () => (await decisions())[ev.approve.id])
    .toBe("approved");
  // No decision for the person who didn't check in.
  expect(await decisions()).toEqual({
    [ev.approve.id]: "approved",
    [ev.reject.id]: "rejected",
    [ev.excuse.id]: "excused",
    [late.id]: "rejected",
  });
  await expect(choice(ev.approve, "Approved")).toBeChecked();
  await expect(choice(ev.reject, "Rejected")).toBeChecked();
  await expect(choice(ev.excuse, "Excused")).toBeChecked();
  await expect(choice(late, "Rejected")).toBeChecked();
  await expect(choice(late, "Approved")).not.toBeChecked();
  for (const name of ["Approved", "Rejected", "Excused"]) {
    await expect(choice(absent, name)).not.toBeChecked();
  }
  await expect(approveAll).toHaveCount(0);
  await shot(page, testInfo, "approve-everyone-who-checked-in");
});

/** The decision saved for each person on an event who has one. */
async function savedDecisions(eventId: string) {
  const rows = await getDb()
    .select()
    .from(eventAttendanceDecisions)
    .where(eq(eventAttendanceDecisions.eventId, eventId));
  return Object.fromEntries(rows.map((d) => [d.memberId, d.decision]));
}

test("Confirm ticking Drove or changing credit for someone another officer has since rejected leaves them Rejected, and for someone undecided still approves them", async ({
  browser,
}, testInfo) => {
  test.slow();
  const organiser = await officer(`Org${tag()}`);
  const secondLast = `Second${tag()}`;
  const second = await officer(secondLast, "close-events");
  const secondName = `Pat ${secondLast}`;
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  const fourth = await makeMember({
    firstName: "Fourth",
    lastName: `Closing${ev.t}`,
    signIn: false,
  });
  await db.insert(eventSignUps).values({ eventId: ev.id, memberId: fourth.id });
  const credited = { ...fourth, name: `Fourth Closing${ev.t}` };
  // Driving credit, and two people who offered to drive, so they have a tick.
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db.insert(eventCars).values(
    [ev.approve, ev.reject].map((p) => ({
      eventId: ev.id,
      driverId: p.id,
      seats: 3,
    })),
  );

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);
  const row = (who: { name: string }) => personRow(page, who.name).first();
  const choice = (who: { name: string }, name: string) =>
    row(who).getByRole("radio", { name });
  const drove = (who: { name: string }) =>
    row(who).getByRole("checkbox", { name: /^Drove/ });
  const changeCredit = async (who: { name: string }) => {
    await click(row(who).getByRole("button", { name: "More actions" }));
    await click(
      page
        .locator('[role="menu"][data-state="open"]')
        .getByRole("menuitem", { name: "Change credit…" }),
    );
    const sheet = page.getByRole("dialog", { name: "Change credit" });
    await sheet.getByLabel(ev.service.name).fill("2");
    await click(sheet.getByRole("button", { name: "Save credit" }));
    await expect(sheet).toBeHidden();
  };

  /** Another officer rejects them; the open page doesn't know yet. */
  const reject = async (who: { id: string }, droveThem: boolean) => {
    const saved = await saveDecisions(
      db,
      { memberId: second.id },
      {
        eventId: ev.id,
        decisions: [
          { memberId: who.id, decision: "rejected", drove: droveThem },
        ],
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
  };

  const toasts = page.getByRole("region", { name: /^Notifications/ });
  await reject(ev.excuse, false);
  await changeCredit(ev.excuse);
  await expect(
    toasts.getByText(
      `${secondName} marked ${ev.excuse.name} Rejected, so their credit wasn't changed. Reload the page to see the latest.`,
    ),
  ).toBeVisible();
  await expect(toasts.getByText("Credit changed.")).toHaveCount(0);
  await expect(choice(ev.excuse, "Rejected")).toBeChecked();

  // Loaded afresh, so no earlier message is left, then out of date again.
  await page.reload();
  await listLoaded(page);
  await reject(ev.approve, true);
  await click(drove(ev.approve));
  await expect(choice(ev.approve, "Rejected")).toBeChecked();
  // A refused tick says nothing more: the row shows the decision.
  await expect(toasts.getByRole("listitem")).toHaveCount(0);
  expect(await savedDecisions(ev.id)).toEqual({
    [ev.approve.id]: "rejected",
    [ev.excuse.id]: "rejected",
  });
  await shot(page, testInfo, "drove-and-credit-after-another-officer");

  // Nobody else has decided these two.
  await click(drove(ev.reject));
  await expect(choice(ev.reject, "Approved")).toBeChecked();
  await changeCredit(credited);
  await expect(choice(credited, "Approved")).toBeChecked();
  await expect
    .poll(() => savedDecisions(ev.id))
    .toEqual({
      [ev.approve.id]: "rejected",
      [ev.excuse.id]: "rejected",
      [ev.reject.id]: "approved",
      [credited.id]: "approved",
    });
});

/**
 * The Close event page with two checked-in people nobody has decided, after
 * the closer pressed Approve everyone who checked in and, before that was
 * answered, marked one of them Rejected. The saves are held until `release`;
 * `first` says whether the first then reaches HQ. Every other one fails.
 */
async function overlappingSaves(browser: Browser, first: "saves" | "fails") {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  await getDb()
    .insert(eventCheckIns)
    .values({ eventId: ev.id, memberId: ev.reject.id, method: "hand" });
  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route("**/events/**", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !("next-action" in request.headers())) {
      return route.continue();
    }
    const n = ++sent;
    await held;
    return n === 1 && first === "saves" ? route.continue() : route.abort();
  });
  const choice = (who: { name: string }, name: string) =>
    personRow(page, who.name).first().getByRole("radio", { name });
  await clickReady(
    MAIN(page).getByRole("button", {
      name: "Approve everyone who checked in",
    }),
  );
  await expect.poll(() => sent).toBe(1);
  await click(choice(ev.reject, "Rejected"));
  await expect(choice(ev.reject, "Rejected")).toBeChecked();
  release();
  await expect.poll(() => sent).toBe(2);
  // No worker on this page, so none of its saves went unseen.
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    ),
  ).toBe(0);
  const failures = page.getByText(
    /^Couldn't (save the decision for .+|approve the people who checked in)\. Check your connection and try again\.$/,
  );
  return { ev, page, choice, failures };
}

test.describe("two overlapping saves, held back", () => {
  // A save can get past page.route while the service worker has the page, and
  // the test then waits for a request it never hears of.
  test.use({ serviceWorkers: "block" });

  test("Confirm when two overlapping saves on Close event both fail, every row goes back to what HQ last saved", async ({
    browser,
  }, testInfo) => {
    const { ev, page, choice, failures } = await overlappingSaves(
      browser,
      "fails",
    );
    await expect(failures).toHaveCount(2);
    for (const who of [ev.approve, ev.reject, ev.excuse]) {
      for (const name of ["Approved", "Rejected", "Excused"]) {
        await expect(choice(who, name)).not.toBeChecked();
      }
    }
    expect(await savedDecisions(ev.id)).toEqual({});
    await shot(page, testInfo, "overlapping-saves-failed");
  });

  test("Confirm when the first of two overlapping saves succeeds and the second fails, the person shows the first one's Approved", async ({
    browser,
  }) => {
    const { ev, choice, failures } = await overlappingSaves(browser, "saves");
    await expect(failures).toHaveCount(1);
    await expect(choice(ev.reject, "Approved")).toBeChecked();
    await expect(choice(ev.reject, "Rejected")).not.toBeChecked();
    await expect(choice(ev.approve, "Approved")).toBeChecked();
    expect(await savedDecisions(ev.id)).toEqual({
      [ev.approve.id]: "approved",
      [ev.reject.id]: "approved",
    });
  });
});

test("Confirm ticking Drove or changing credit on a row shown Approved leaves another officer's later Rejected or Excused, saves when nobody changed it, and choosing a decision still replaces it", async ({
  browser,
}, testInfo) => {
  test.slow();
  const organiser = await officer(`Org${tag()}`);
  const secondLast = `Second${tag()}`;
  const second = await officer(secondLast, "close-events");
  const secondName = `Pat ${secondLast}`;
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  const fourth = await makeMember({
    firstName: "Fourth",
    lastName: `Closing${ev.t}`,
    signIn: false,
  });
  await db.insert(eventSignUps).values({ eventId: ev.id, memberId: fourth.id });
  const credited = { ...fourth, name: `Fourth Closing${ev.t}` };
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db.insert(eventCars).values(
    [ev.approve, ev.reject, credited].map((p) => ({
      eventId: ev.id,
      driverId: p.id,
      seats: 3,
    })),
  );
  /** Another officer, or the closer before the page loaded, saves these. */
  const decide = async (
    by: { id: string },
    decision: "approved" | "rejected" | "excused",
    people: { id: string }[],
  ) => {
    const saved = await saveDecisions(
      db,
      { memberId: by.id },
      {
        eventId: ev.id,
        decisions: people.map((p) => ({
          memberId: p.id,
          decision,
          drove: p.id !== ev.excuse.id,
        })),
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
  };
  const savedFor = async (who: { id: string }) => {
    const rows = await db
      .select()
      .from(eventAttendanceDecisions)
      .where(eq(eventAttendanceDecisions.eventId, ev.id));
    return rows.find((r) => r.memberId === who.id)!;
  };
  await decide(organiser, "approved", [
    ev.approve,
    ev.reject,
    ev.excuse,
    credited,
  ]);

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);
  const row = (who: { name: string }) => personRow(page, who.name).first();
  const choice = (who: { name: string }, name: string) =>
    row(who).getByRole("radio", { name });
  const drove = (who: { name: string }) =>
    row(who).getByRole("checkbox", { name: /^Drove/ });
  const changeCredit = async (who: { name: string }) => {
    await click(row(who).getByRole("button", { name: "More actions" }));
    await click(
      page
        .locator('[role="menu"][data-state="open"]')
        .getByRole("menuitem", { name: "Change credit…" }),
    );
    const sheet = page.getByRole("dialog", { name: "Change credit" });
    await sheet.getByLabel(ev.service.name).fill("2");
    await click(sheet.getByRole("button", { name: "Save credit" }));
    await expect(sheet).toBeHidden();
  };
  await expect(choice(ev.approve, "Approved")).toBeChecked();

  // Another officer rejects one and excuses one after this page loaded.
  await decide(second, "rejected", [ev.approve]);
  await decide(second, "excused", [ev.excuse]);
  const toasts = page.getByRole("region", { name: /^Notifications/ });
  await changeCredit(ev.excuse);
  await expect(
    toasts.getByText(
      `${secondName} marked ${ev.excuse.name} Excused, so their credit wasn't changed. Reload the page to see the latest.`,
    ),
  ).toBeVisible();
  await expect(toasts.getByText("Credit changed.")).toHaveCount(0);
  await expect(choice(ev.excuse, "Excused")).toBeChecked();
  // The refused change also brings the other officer's Rejected onto the page.
  await expect(choice(ev.approve, "Rejected")).toBeChecked();

  // Loaded afresh, so no earlier message is left, then out of date again.
  await page.reload();
  await listLoaded(page);
  await expect(choice(ev.reject, "Approved")).toBeChecked();
  await decide(second, "rejected", [ev.reject]);
  await click(drove(ev.reject));
  await expect(choice(ev.reject, "Rejected")).toBeChecked();
  // A refused tick says nothing more: the row shows the decision.
  await expect(toasts.getByRole("listitem")).toHaveCount(0);
  expect((await savedFor(ev.approve)).decision).toBe("rejected");
  expect((await savedFor(ev.excuse)).decision).toBe("excused");
  expect(await savedFor(ev.reject)).toMatchObject({
    decision: "rejected",
    drove: true,
  });
  await shot(page, testInfo, "approved-rows-since-rejected");

  // Nobody has changed this one, so the tick and the credit are saved.
  await click(drove(credited));
  await expect.poll(async () => (await savedFor(credited)).drove).toBe(false);
  await changeCredit(credited);
  await expect
    .poll(async () => Object.values((await savedFor(credited)).amounts ?? {}))
    .toContain(120);
  expect((await savedFor(credited)).decision).toBe("approved");

  // Choosing a decision replaces whatever is saved, seen on this page or not.
  // Each choice differs from what the row shows before and after it catches up.
  await decide(second, "excused", [ev.approve, ev.reject]);
  await decide(second, "rejected", [credited]);
  await click(choice(ev.approve, "Approved"));
  await click(choice(ev.reject, "Approved"));
  await click(choice(credited, "Excused"));
  await expect
    .poll(async () => [
      (await savedFor(ev.approve)).decision,
      (await savedFor(ev.reject)).decision,
      (await savedFor(credited)).decision,
    ])
    .toEqual(["approved", "approved", "excused"]);
});

/**
 * An event with driving credit, two people shown Approved who drove, and two
 * officers with its Close event page already open.
 */
async function twoOfficers(browser: Browser) {
  const organiser = await officer(`Org${tag()}`);
  const second = await officer(`Second${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db.insert(eventCars).values(
    [ev.approve, ev.excuse].map((p) => ({
      eventId: ev.id,
      driverId: p.id,
      seats: 3,
    })),
  );
  const saved = await saveDecisions(
    db,
    { memberId: organiser.id },
    {
      eventId: ev.id,
      decisions: [ev.approve, ev.excuse].map((p) => ({
        memberId: p.id,
        decision: "approved",
        drove: true,
      })),
    },
  );
  expect(saved.ok, JSON.stringify(saved)).toBe(true);

  const open = async (email: string) => {
    const page = await sessionFor(browser, email);
    await page.goto(`/events/${ev.id}/close`);
    await listLoaded(page);
    return page;
  };
  const first = await open(organiser.email);
  const other = await open(second.email);
  type Page = typeof first;
  type Person = { id: string; name: string };

  const row = (page: Page, p: Person) => personRow(page, p.name);
  const drove = (page: Page, p: Person) =>
    row(page, p).getByRole("checkbox", { name: /^Drove/ });
  const changeCredit = async (
    page: Page,
    p: Person,
    requirement: { name: string },
    hours: string,
  ) => {
    await click(row(page, p).getByRole("button", { name: "More actions" }));
    await click(
      page
        .locator('[role="menu"][data-state="open"]')
        .getByRole("menuitem", { name: "Change credit…" }),
    );
    const sheet = page.getByRole("dialog", { name: "Change credit" });
    await sheet.getByLabel(requirement.name).fill(hours);
    await click(sheet.getByRole("button", { name: "Save credit" }));
    await expect(sheet).toBeHidden();
  };
  /** What's saved for them; an amount not changed is the event's own. */
  const stored = async (p: Person) => {
    const rows = await db
      .select()
      .from(eventAttendanceDecisions)
      .where(eq(eventAttendanceDecisions.eventId, ev.id));
    const d = rows.find((r) => r.memberId === p.id)!;
    return {
      decision: d.decision,
      drove: d.drove,
      service: d.amounts?.["attending:0"] ?? 60,
      fellowship: d.amounts?.["attending:1"] ?? 120,
    };
  };
  const close = () =>
    Promise.all([first.context().close(), other.context().close()]);
  return { ev, first, other, row, drove, changeCredit, stored, close };
}

test("Confirm when one officer changes someone's credit and another unticks their Drove from a page loaded before that, both stay, in either order", async ({
  browser,
}, testInfo) => {
  test.slow();
  const s = await twoOfficers(browser);
  try {
    const { approve, excuse, service } = s.ev;

    // The credit first, then the tick from the page that hasn't seen it.
    await s.changeCredit(s.other, approve, service, "2");
    await expect.poll(async () => (await s.stored(approve)).service).toBe(120);
    await click(s.drove(s.first, approve));
    await expect.poll(async () => (await s.stored(approve)).drove).toBe(false);
    expect(await s.stored(approve)).toMatchObject({
      decision: "approved",
      service: 120,
    });
    await expect(s.row(s.first, approve)).toContainText(`${service.name} 2h`);
    await expect(s.drove(s.first, approve)).not.toBeChecked();

    // The tick first, then the credit from the page that hasn't seen it.
    await click(s.drove(s.other, excuse));
    await expect.poll(async () => (await s.stored(excuse)).drove).toBe(false);
    await s.changeCredit(s.first, excuse, service, "2");
    await expect.poll(async () => (await s.stored(excuse)).service).toBe(120);
    expect(await s.stored(excuse)).toMatchObject({
      decision: "approved",
      drove: false,
    });
    await expect(s.drove(s.first, excuse)).not.toBeChecked();
    await expect(s.row(s.first, excuse)).toContainText(`${service.name} 2h`);
    await shot(s.first, testInfo, "two-officers-credit-and-drove");
  } finally {
    await s.close();
  }
});

test("Confirm when two officers change the same credit the later amount is saved, and the first officer's page shows it after its next save", async ({
  browser,
}, testInfo) => {
  test.slow();
  const s = await twoOfficers(browser);
  try {
    const { approve, reject, service } = s.ev;
    await s.changeCredit(s.first, approve, service, "2");
    await expect.poll(async () => (await s.stored(approve)).service).toBe(120);
    await s.changeCredit(s.other, approve, service, "3");
    await expect.poll(async () => (await s.stored(approve)).service).toBe(180);

    // A save about somebody else.
    await click(
      s.row(s.first, reject).getByRole("radio", { name: "Rejected" }),
    );
    await expect(s.row(s.first, approve)).toContainText(`${service.name} 3h`);
    expect(await s.stored(approve)).toMatchObject({ service: 180 });
    await shot(s.first, testInfo, "two-officers-same-credit");
  } finally {
    await s.close();
  }
});

test("Confirm when two officers each change a different credit of one person, both amounts stay", async ({
  browser,
}, testInfo) => {
  test.slow();
  const s = await twoOfficers(browser);
  try {
    const { approve, service, fellowship } = s.ev;
    await s.changeCredit(s.first, approve, service, "2");
    await expect.poll(async () => (await s.stored(approve)).service).toBe(120);
    await s.changeCredit(s.other, approve, fellowship, "3");
    await expect
      .poll(async () => (await s.stored(approve)).fellowship)
      .toBe(180);
    expect(await s.stored(approve)).toMatchObject({
      decision: "approved",
      drove: true,
      service: 120,
    });
    await expect(s.row(s.other, approve)).toContainText(`${service.name} 2h`);
    await expect(s.row(s.other, approve)).toContainText(
      `${fellowship.name} 3h`,
    );
    await shot(s.other, testInfo, "two-officers-two-credits");
  } finally {
    await s.close();
  }
});

test("Confirm a Close event page opened before the event's credits changed saves nothing and says to reload, after which saving works", async ({
  browser,
}, testInfo) => {
  test.slow();
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const db = getDb();
  // Driving credit and a car, so the row has a Drove tick.
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.fellowship.id,
    amount: 60,
  });
  await db
    .insert(eventCars)
    .values({ eventId: ev.id, driverId: ev.approve.id, seats: 3 });
  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await listLoaded(page);

  const [event] = await db.select().from(events).where(eq(events.id, ev.id));
  const { timeZone } = await getChapterSettings(db);
  const wall = (at: Date) =>
    formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm");
  /**
   * Saves the event with these attending credits, under the open page, as the
   * member who made it: an organiser can't edit their event in every chapter.
   */
  const editor = { memberId: await execId() };
  const recredit = async (
    attend: [requirement: { id: string }, credit: string][],
  ) => {
    const changed = await updateEvent(db, editor, {
      id: ev.id,
      title: ev.title,
      starts: wall(event!.startsAt),
      ends: wall(event!.endsAt),
      organiserId: organiser.id,
      attendCredit: attend.map(([r, credit]) => ({
        requirementId: r.id,
        credit,
      })),
      driverCredit: [{ requirementId: ev.fellowship.id, credit: "1h" }],
    });
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
  };

  // Saved after the page opened, with Service taken off.
  await recredit([[ev.fellowship, "2h"]]);

  const row = () => personRow(page, ev.approve.name).first();
  const approved = () => row().getByRole("radio", { name: "Approved" });
  const rejected = () => row().getByRole("radio", { name: "Rejected" });
  const drove = () => row().getByRole("checkbox", { name: /^Drove/ });
  const changeCredit = async (requirement: string, hours: string) => {
    await click(row().getByRole("button", { name: "More actions" }));
    await click(
      page
        .locator('[role="menu"][data-state="open"]')
        .getByRole("menuitem", { name: "Change credit…" }),
    );
    const sheet = page.getByRole("dialog", { name: "Change credit" });
    await sheet.getByLabel(requirement).fill(hours);
    await click(sheet.getByRole("button", { name: "Save credit" }));
    return sheet;
  };
  const words =
    "This has changed since you opened it. Reload the page to see it.";
  const reload = page
    .getByRole("region", { name: /^Notifications/ })
    .getByText(words);
  /** The refusal shows, with nothing more saved than before it. */
  const refused = async (
    stored: Record<string, string> = {},
    shown = reload,
  ) => {
    await expect(shown.first()).toBeVisible();
    expect(await savedDecisions(ev.id)).toEqual(stored);
  };
  /** An error stays until it's dismissed, which also makes the next one new. */
  const dismiss = async () => {
    await click(
      page
        .getByRole("region", { name: /^Notifications/ })
        .getByRole("button", { name: "Dismiss" }),
    );
    await expect(reload).toHaveCount(0);
  };

  const sheet = await changeCredit(ev.service.name, "2");
  // With the sheet still open, it says so itself, and takes it along.
  await refused({}, sheet.getByRole("alert").getByText(words));
  await expect(reload).toHaveCount(0);
  // Cancel rather than Escape, which may ask about what was typed.
  const cancel = sheet.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeEnabled();
  await cancel.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(reload).toHaveCount(0);
  await expect(row()).not.toContainText("Credit changed");

  await click(rejected());
  await refused();
  await dismiss();
  await expect(rejected()).not.toBeChecked();

  await click(drove());
  await refused();
  await dismiss();
  await expect(drove()).toBeChecked();
  await expect(approved()).not.toBeChecked();
  await shot(page, testInfo, "credits-changed-since-opened");

  await page.reload();
  await listLoaded(page);
  await expect(await changeCredit(ev.fellowship.name, "3")).toBeHidden();
  await expect(row()).toContainText(`${ev.fellowship.name} 3h`);
  await expect(approved()).toBeChecked();
  await expect
    .poll(() => savedDecisions(ev.id))
    .toEqual({ [ev.approve.id]: "approved" });

  const stored = { [ev.approve.id]: "approved" };
  const other = personRow(page, ev.reject.name).first();
  const reject = other.getByRole("radio", { name: "Rejected" });

  // A requirement added at the end, the ones the page shows unmoved.
  await recredit([
    [ev.fellowship, "2h"],
    [ev.service, "1h"],
  ]);
  await click(reject);
  await refused(stored);
  await expect(reject).not.toBeChecked();

  // Only an amount changed.
  await page.reload();
  await listLoaded(page);
  await recredit([
    [ev.fellowship, "3h"],
    [ev.service, "1h"],
  ]);
  await click(reject);
  await refused(stored);
  await expect(reject).not.toBeChecked();

  await page.reload();
  await listLoaded(page);
  await click(reject);
  await expect
    .poll(() => savedDecisions(ev.id))
    .toEqual({ ...stored, [ev.reject.id]: "rejected" });
});

// A closed event's page, for the people on its closing list.

/** A line of the closed event's page, as a whole. */
const line = (page: import("@playwright/test").Page, text: string | RegExp) =>
  MAIN(page).getByText(text, { exact: true }).filter({ visible: true });

/** Shown, and none of it cut off. */
async function expectReadable(
  page: import("@playwright/test").Page,
  text: string,
) {
  const shown = line(page, text);
  await expect(shown).toBeVisible();
  expect(
    await shown.evaluate((el) => el.scrollWidth - el.clientWidth),
    `"${text}" is cut off`,
  ).toBeLessThanOrEqual(1);
}

const OUTCOME = /^(Attended|Excused|Didn't attend)$/;
const WHAT_IT_GAVE = /^(You got|No credit)/;
const WHO_CLOSED = /^Closed .+ by /;

async function openClosed(
  browser: import("@playwright/test").Browser,
  person: { email: string },
  ev: { id: string; title: string },
) {
  const page = await sessionFor(browser, person.email);
  await page.goto(`/events/${ev.id}`);
  await expect(
    page.getByRole("heading", { name: ev.title }).first(),
  ).toBeVisible();
  return page;
}

async function expectNothingDecided(page: import("@playwright/test").Page) {
  await expect(line(page, OUTCOME)).toHaveCount(0);
  await expect(line(page, WHAT_IT_GAVE)).toHaveCount(0);
}

async function decideAndClose(
  eventId: string,
  closerId: string,
  decisions: {
    memberId: string;
    decision: "approved" | "rejected" | "excused";
    drove?: boolean;
    amounts?: Record<string, number>;
  }[],
) {
  const actor = { memberId: closerId };
  const saved = await saveDecisions(getDb(), actor, {
    eventId,
    decisions: decisions.map((d) => ({ drove: false, ...d })),
  });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  const closed = await closeEvent(getDb(), actor, { eventId });
  expect(closed.ok, JSON.stringify(closed)).toBe(true);
}

/** A member with a sign-in, signed up for the event. */
async function signedUp(eventId: string, lastName: string) {
  const m = await makeMember({
    lastName: `${lastName}${tag()}`,
    signIn: true,
  });
  await getDb().insert(eventSignUps).values({ eventId, memberId: m.id });
  return m;
}

test("Confirm a closed event tells a member who attended exactly what it gave them, and only people who can close it and weren't on its list see who closed it", async ({
  browser,
}, testInfo) => {
  test.slow();
  const db = getDb();
  const organiser = await officer(`Org${tag()}`);
  const holder = await officer(`Holder${tag()}`, "close-events");
  const listedHolder = await officer(`Listed${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  await db
    .insert(eventSignUps)
    .values({ eventId: ev.id, memberId: listedHolder.id });

  // Fellowship is counted, not timed; drivers get 1h more Service; and a third
  // requirement isn't set for this term, so the close can't give it.
  await db
    .update(requirements)
    .set({ kind: "counter" })
    .where(eq(requirements.id, ev.fellowship.id));
  await db
    .update(eventCredits)
    .set({ amount: 1 })
    .where(eq(eventCredits.requirementId, ev.fellowship.id));
  const [unset] = await db
    .insert(requirements)
    .values({ name: `Unset ${ev.t}`, color: "blue", kind: "hours" })
    .returning({ id: requirements.id });
  await db.insert(eventCredits).values([
    {
      eventId: ev.id,
      kind: "driving",
      position: 0,
      requirementId: ev.service.id,
      amount: 60,
    },
    {
      eventId: ev.id,
      kind: "attending",
      position: 2,
      requirementId: unset!.id,
      amount: 60,
    },
  ]);

  const driver = await signedUp(ev.id, "Driver");
  // Checked in without signing up.
  const walkIn = await makeMember({ lastName: `Walk${tag()}`, signIn: true });
  await db
    .insert(eventCheckIns)
    .values({ eventId: ev.id, memberId: walkIn.id, method: "hand" });
  const cancelled = await signedUp(ev.id, "Cancelled");
  await db
    .update(eventSignUps)
    .set({ cancelledAt: new Date() })
    .where(eq(eventSignUps.memberId, cancelled.id));
  // Hand credit of their own isn't something this event gave them.
  await db.insert(credits).values({
    requirementId: ev.service.id,
    termId: THIS_TERM,
    memberId: driver.id,
    amount: 300,
    note: "Tutoring",
  });
  await decideAndClose(ev.id, holder.id, [
    // The closer changed their Service from 1h to 2h, and they drove.
    {
      memberId: driver.id,
      decision: "approved",
      drove: true,
      amounts: { "attending:0": 120 },
    },
    { memberId: walkIn.id, decision: "approved" },
    { memberId: listedHolder.id, decision: "approved" },
  ]);
  // What the page says has to match this, the credit progress counts.
  const given = (await eventCredit(ev.id)).filter(
    (c) => c.memberId === driver.id,
  );
  const total = (requirementId: string) =>
    given
      .filter((c) => c.requirementId === requirementId)
      .reduce((sum, c) => sum + c.amount, 0);
  expect([
    total(ev.service.id),
    total(ev.fellowship.id),
    total(unset!.id),
  ]).toEqual([180, 1, 0]);

  const got = (service: string) =>
    `You got ${ev.service.name} ${service} and ${ev.fellowship.name} 1.`;
  const driverPage = await openClosed(browser, driver, ev);
  await expectReadable(driverPage, got("3h"));
  await expect(line(driverPage, "Attended")).toBeVisible();
  await expect(line(driverPage, WHO_CLOSED)).toHaveCount(0);
  await shot(driverPage, testInfo, "closed-you-got");

  const walkInPage = await openClosed(browser, walkIn, ev);
  await expectReadable(walkInPage, got("1h"));

  const listedPage = await openClosed(browser, listedHolder, ev);
  await expectReadable(listedPage, got("1h"));
  await expect(line(listedPage, WHO_CLOSED)).toHaveCount(0);

  const { timeZone } = await getChapterSettings(db);
  const [row] = await db.select().from(events).where(eq(events.id, ev.id));
  const day = formatChapterTime(row!.closedAt!, timeZone, "EEE, MMM d");
  const holderPage = await openClosed(browser, holder, ev);
  await expect(
    line(holderPage, new RegExp(`^Closed ${day} by .*${holder.lastName}$`)),
  ).toBeVisible();
  await expectNothingDecided(holderPage);

  const plain = await makeMember({ lastName: `Plain${tag()}`, signIn: true });
  for (const outsider of [plain, cancelled]) {
    const page = await openClosed(browser, outsider, ev);
    await expectNothingDecided(page);
    await expect(line(page, WHO_CLOSED)).toHaveCount(0);
  }

  // Waiting for a second approval: nothing is decided for anyone yet.
  await db
    .update(events)
    .set({ closeApprovedAt: null })
    .where(eq(events.id, ev.id));
  await driverPage.reload();
  await expect(
    line(driverPage, "Closed, waiting for approval").first(),
  ).toBeVisible();
  await expectNothingDecided(driverPage);

  const reopened = await reopenEvent(
    db,
    { memberId: holder.id },
    { eventId: ev.id },
  );
  expect(reopened.ok, JSON.stringify(reopened)).toBe(true);
  await driverPage.reload();
  await expect(
    driverPage.getByRole("heading", { name: ev.title }).first(),
  ).toBeVisible();
  await expectNothingDecided(driverPage);
});

test("Confirm a closed event tells an excused, rejected or undecided member that it didn't count, naming the organiser to tell when there is one", async ({
  browser,
}, testInfo) => {
  test.slow();
  const db = getDb();
  const organiser = await officer(`Raman${tag()}`);
  const holder = await officer(`Holder${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  await db
    .insert(eventSignUps)
    .values({ eventId: ev.id, memberId: organiser.id });
  const excused = await signedUp(ev.id, "Away");
  const rejected = await signedUp(ev.id, "Missed");
  const undecided = await signedUp(ev.id, "Undecided");
  const nothing = await signedUp(ev.id, "Nothing");
  await decideAndClose(ev.id, holder.id, [
    { memberId: excused.id, decision: "excused" },
    { memberId: rejected.id, decision: "rejected" },
    { memberId: organiser.id, decision: "rejected" },
    // Approved, with every amount changed to none.
    {
      memberId: nothing.id,
      decision: "approved",
      amounts: { "attending:0": 0, "attending:1": 0 },
    },
  ]);
  // makeMember's first name is Pat.
  const tell = `No credit. If that's wrong, tell Pat ${organiser.lastName}.`;

  const excusedPage = await openClosed(browser, excused, ev);
  await expectReadable(
    excusedPage,
    "No credit, and it doesn't count against you.",
  );
  await expect(line(excusedPage, "Excused")).toBeVisible();
  await expect(line(excusedPage, WHO_CLOSED)).toHaveCount(0);
  await shot(excusedPage, testInfo, "closed-excused");

  const rejectedPage = await openClosed(browser, rejected, ev);
  await expectReadable(rejectedPage, tell);
  await expect(line(rejectedPage, "Didn't attend")).toBeVisible();
  await expect(line(rejectedPage, WHO_CLOSED)).toHaveCount(0);
  await shot(rejectedPage, testInfo, "closed-didnt-attend");

  const nothingPage = await openClosed(browser, nothing, ev);
  await expectReadable(nothingPage, tell);
  await expect(line(nothingPage, "Attended")).toBeVisible();

  const undecidedPage = await openClosed(browser, undecided, ev);
  await expectReadable(undecidedPage, tell);
  await expect(line(undecidedPage, OUTCOME)).toHaveCount(0);
  await expect(line(undecidedPage, "Closed").first()).toBeVisible();
  await expect(line(undecidedPage, WHO_CLOSED)).toHaveCount(0);

  // The organiser has nobody to tell about their own.
  const ownPage = await openClosed(browser, organiser, ev);
  await expectReadable(ownPage, "No credit.");
  await expect(line(ownPage, "Didn't attend")).toBeVisible();

  await db
    .update(events)
    .set({ organiserMemberId: null })
    .where(eq(events.id, ev.id));
  await rejectedPage.reload();
  await expectReadable(rejectedPage, "No credit.");
});

test("Confirm a closed event says only Attended when it gives no credit, or while a linked set's credit is still to come", async ({
  browser,
}, testInfo) => {
  test.slow();
  const db = getDb();
  const organiser = await officer(`Org${tag()}`);
  const member = await makeMember({ lastName: `Came${tag()}`, signIn: true });
  const approved = [{ memberId: member.id, decision: "approved" as const }];
  // Approved on the first part of the linked set, rejected on the second.
  const mixed = await makeMember({ lastName: `Half${tag()}`, signIn: true });
  const part = async () => {
    const ev = await endedEvent(organiser.id);
    await db
      .insert(eventSignUps)
      .values({ eventId: ev.id, memberId: member.id });
    return ev;
  };

  const none = await part();
  await db.delete(eventCredits).where(eq(eventCredits.eventId, none.id));
  await decideAndClose(none.id, organiser.id, approved);
  const first = await part();
  const second = await part();
  await db
    .insert(eventSignUps)
    .values(
      [first, second].map((ev) => ({ eventId: ev.id, memberId: mixed.id })),
    );
  const linked = await linkEvents(
    db,
    { memberId: await execId() },
    { eventIds: [first.id, second.id], name: `Set ${first.t}` },
  );
  expect(linked.ok, JSON.stringify(linked)).toBe(true);
  await decideAndClose(first.id, organiser.id, [
    ...approved,
    { memberId: mixed.id, decision: "approved" },
  ]);

  const page = await openClosed(browser, member, none);
  await expect(line(page, "Attended")).toBeVisible();
  await expect(line(page, WHAT_IT_GAVE)).toHaveCount(0);
  await expect(line(page, WHO_CLOSED)).toHaveCount(0);

  await page.goto(`/events/${first.id}`);
  await expect(line(page, "Attended")).toBeVisible();
  await expect(line(page, WHAT_IT_GAVE)).toHaveCount(0);
  await shot(page, testInfo, "closed-linked-credit-to-come");

  const mixedPage = await openClosed(browser, mixed, first);
  await expect(line(mixedPage, "Attended")).toBeVisible();
  await expect(line(mixedPage, WHAT_IT_GAVE)).toHaveCount(0);

  // With the last part closed the credit comes, each part's page saying its own.
  await decideAndClose(second.id, organiser.id, [
    ...approved,
    { memberId: mixed.id, decision: "rejected" },
  ]);
  await page.reload();
  await expectReadable(
    page,
    `You got ${first.service.name} 1h and ${first.fellowship.name} 2h.`,
  );

  // Missing a part means the set gives nothing, so there is now something to
  // be wrong about on the part they did attend. makeMember's first name is Pat.
  await mixedPage.reload();
  await expect(line(mixedPage, "Attended")).toBeVisible();
  await expectReadable(
    mixedPage,
    `No credit. If that's wrong, tell Pat ${organiser.lastName}.`,
  );
  await shot(mixedPage, testInfo, "closed-linked-part-missed");
});

// ---- deleting a closed event says who loses the credit closing gave ------------

/** An ended event whose closing approved these people, and gave them its credit. */
async function closedEventApproving(
  organiser: { id: string },
  who: (ev: Awaited<ReturnType<typeof endedEvent>>) => { id: string }[],
  decision: "approved" | "rejected" = "approved",
) {
  const ev = await endedEvent(organiser.id);
  const actor = { memberId: organiser.id };
  const decided = await saveDecisions(getDb(), actor, {
    eventId: ev.id,
    decisions: who(ev).map((p) => ({
      memberId: p.id,
      decision,
      drove: false,
    })),
  });
  expect(decided.ok, JSON.stringify(decided)).toBe(true);
  const closed = await closeEvent(getDb(), actor, { eventId: ev.id });
  expect(closed.ok, JSON.stringify(closed)).toBe(true);
  return ev;
}

async function openDeleteDialog(page: Page, eventId: string) {
  await page.goto(`/events/${eventId}`);
  await click(
    page
      .getByRole("button", { name: "More actions" })
      .filter({ visible: true })
      .first(),
  );
  await click(page.getByRole("menuitem", { name: "Delete event…" }));
  const dialog = page.getByRole("dialog", { name: "Delete this event?" });
  // Opening it asks the server what deleting would change first.
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

test(
  "Confirm deleting a closed event that gave credit says how many members lose the credit closing gave, with what each loses under it",
  // A sheet on a phone and a dialog on a desktop hold the same box.
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const organiser = await officer(`Org${tag()}`);
    const ev = await closedEventApproving(organiser, (e) => [
      e.approve,
      e.reject,
      e.excuse,
    ]);
    await signIn(context, SEEDED.exec);
    const dialog = await openDeleteDialog(page, ev.id);
    const row = dialog.getByText("3 members lose the credit closing gave", {
      exact: true,
    });
    await expect(row).toBeVisible();
    await expect(
      dialog.getByText(`${ev.service.name} 1h, ${ev.fellowship.name} 2h`, {
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, testInfo, "delete-closed-event-credit");
    // Asking changes nothing: the credit is still there.
    await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
    expect(await eventCredit(ev.id)).toHaveLength(6);
  },
);

test("Confirm deleting a closed event whose credit went to one member says 1 member loses the credit closing gave", async ({
  context,
  page,
}) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await closedEventApproving(organiser, (e) => [e.approve]);
  await signIn(context, SEEDED.exec);
  const dialog = await openDeleteDialog(page, ev.id);
  await expect(
    dialog.getByText("1 member loses the credit closing gave", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText(`${ev.service.name} 1h, ${ev.fellowship.name} 2h`, {
      exact: true,
    }),
  ).toBeVisible();
});

test("Confirm deleting an event that isn't closed, or was closed giving no credit, has no row about credit", async ({
  context,
  page,
}) => {
  const organiser = await officer(`Org${tag()}`);
  const notClosed = await endedEvent(organiser.id);
  const noCredit = await closedEventApproving(
    organiser,
    (e) => [e.approve, e.reject, e.excuse],
    "rejected",
  );
  await signIn(context, SEEDED.exec);

  for (const ev of [notClosed, noCredit]) {
    const dialog = await openDeleteDialog(page, ev.id);
    // The box still has its other rows, so a missing one is not an empty page.
    await expect(dialog.getByText(/members? lose their spot/)).toBeVisible();
    await expect(dialog.getByText(/lose the credit closing gave/)).toHaveCount(
      0,
    );
    await expect(dialog.getByText(/loses the credit closing gave/)).toHaveCount(
      0,
    );
    await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
    await expect(dialog).toHaveCount(0);
  }
});

test("Confirm how many are still undecided is said once: under Close event on desktop, and in the Attendance header on phones and tablets", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const page = await sessionFor(browser, organiser.email);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/events/${ev.id}/close`);
  await expect(personRow(page, ev.approve.name).first()).toBeVisible();

  const underClose = MAIN(page).getByText(
    /^3 (undecided|people have no decision yet)\.$/,
  );
  const inHeader = MAIN(page).getByText("3 to decide", { exact: true });
  await expect(underClose).toBeVisible();
  await expect(MAIN(page).getByText(/to decide/)).toBeHidden();
  await shot(page, testInfo, "close-undecided-desktop");

  // Nothing sits under Close event at these widths, so the header says it.
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(inHeader).toBeVisible();
    await expect(underClose).toBeHidden();
  }
  await shot(page, testInfo, "close-undecided-phone");
});
