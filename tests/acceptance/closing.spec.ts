import { eq } from "drizzle-orm";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { credits, events } from "../../server/db/schema.ts";
import { closeEvent, saveDecisions } from "../../server/actions/closing.ts";
import { click, control, needsDatabase, shot } from "./shell-helpers";
import {
  endedEvent,
  eventCredit,
  officer,
  personRow,
  sessionFor,
  tag,
} from "./closing-helpers";
import { makeMember, THIS_TERM } from "./roster-helpers";

// Closing and reopening an event, screens: the event page's "Close event", the Close
// event page (/events/{id}/close) and "Reopen event...". The rules (once-only credit,
// two closers at once, drivers, chairs, the second approval) are in closing.test.ts;
// the settings page and the second approval's screens are in closing.alone.spec.ts.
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
