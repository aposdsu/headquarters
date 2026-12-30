import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventCars,
  events,
  eventSignUps,
  notifications,
} from "../../server/db/schema.ts";
import { makeAudienceEvent } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import { control, click, needsDatabase, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";

// Carpools, screens: the Carpools row on the event page, /events/{id}/carpools,
// and the Offer to drive sheet. Server rules are in carpools.test.ts; with the
// switch off, carpools.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own event and members.
//
// What the tests expect that the design gives no exact accessible name for:
// - the event page's row is a link whose name starts with "Carpools";
// - the "…" icon button on the driver's own box is named "Options for your car";
// - the sheet or dialog is a role "dialog" named "Offer to drive", with the
//   fields "Seats for riders", "Leaving from" and "Leaving at".

needsDatabase();

const tag = () => randomUUID().slice(0, 6);
const MAIN = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog");

async function newEvent() {
  const t = tag();
  const title = `Carpool ${t}`;
  const id = await makeAudienceEvent({ title });
  return { id, title, t };
}

async function person(
  browser: Browser,
  ev: { id: string },
  firstName: string,
  signedUp = true,
) {
  const member = await makeMember({
    firstName,
    lastName: `Cp${tag()}`,
    signIn: true,
  });
  if (signedUp) {
    await getDb()
      .insert(eventSignUps)
      .values({ eventId: ev.id, memberId: member.id });
  }
  const context = await browser.newContext();
  await signIn(context, member.email);
  const page = await context.newPage();
  return { member, name: `${firstName} ${member.lastName}`, context, page };
}
type Person = Awaited<ReturnType<typeof person>>;

async function offer(p: Person, ev: { id: string }, seats?: number) {
  await p.page.goto(`/events/${ev.id}/carpools`);
  await click(control(p.page, "Offer to drive").first());
  if (seats !== undefined)
    await dialog(p.page).getByLabel("Seats for riders").fill(String(seats));
  await click(dialog(p.page).getByRole("button", { name: "Offer to drive" }));
  await expect(
    p.page.getByText(/^You're driving\. \d seats? (is|are) open\.$/),
  ).toBeVisible();
}

test("Confirm a member signed up for an event offers to drive with 3 seats and the event shows them as a driver with 3 seats", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  try {
    await d.page.goto(`/events/${ev.id}`);
    await expect(d.page.getByRole("link", { name: /^Carpools/ })).toContainText(
      "No drivers",
    );
    await click(d.page.getByRole("link", { name: /^Carpools/ }));
    await expect(
      d.page.getByRole("heading", { name: "Carpools", level: 1 }),
    ).toBeVisible();
    await expect(d.page.getByText("No drivers").first()).toBeVisible();
    // The button says it, so no line does.
    await expect(
      d.page.getByText("Offer to drive and others can take a seat."),
    ).toHaveCount(0);

    await click(control(d.page, "Offer to drive").first());
    await expect(dialog(d.page).getByLabel("Seats for riders")).toHaveValue(
      "3",
    );
    await dialog(d.page)
      .getByLabel("Leaving from")
      .fill("Aztec Student Union lot");
    await shot(d.page, testInfo, "offer-to-drive");
    await click(dialog(d.page).getByRole("button", { name: "Offer to drive" }));

    await expect(
      d.page.getByText("You're driving. 3 seats are open."),
    ).toBeVisible();
    await expect(MAIN(d.page).getByText(`${d.name}'s car`)).toBeVisible();
    await expect(MAIN(d.page).getByText("3 of 3 seats left")).toBeVisible();
    await expect(
      MAIN(d.page).getByText(/Leaving from Aztec Student Union lot/),
    ).toBeVisible();
    await shot(d.page, testInfo, "driver-with-3-seats");

    await d.page.goto(`/events/${ev.id}`);
    await expect(d.page.getByRole("link", { name: /^Carpools/ })).toContainText(
      "You're driving · 3 seats left",
    );
  } finally {
    await d.context.close();
  }
});

test("Confirm offering to drive again from a second tab says nothing changed, shows the car as it is and keeps the first tab's seats", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const second = await d.context.newPage();
  try {
    await second.goto(`/events/${ev.id}/carpools`);
    await expect(control(second, "Offer to drive").first()).toBeVisible();
    await offer(d, ev, 3);

    await click(control(second, "Offer to drive").first());
    await dialog(second).getByLabel("Seats for riders").fill("5");
    await click(dialog(second).getByRole("button", { name: "Offer to drive" }));
    await expect(
      second.getByText(
        "You're already driving, so nothing was saved. Use Change seats on your car.",
      ),
    ).toBeVisible();
    await expect(second.getByText(/^You're driving\./)).toHaveCount(0);
    await expect(dialog(second)).toHaveCount(0);
    await expect(MAIN(second).getByText("3 of 3 seats left")).toBeVisible();
    await shot(second, testInfo, "already-driving");
    const cars = await getDb()
      .select({ seats: eventCars.seats })
      .from(eventCars)
      .where(eq(eventCars.eventId, ev.id));
    expect(cars).toEqual([{ seats: 3 }]);
  } finally {
    await d.context.close();
  }
});

test("Confirm once an event is cancelled its Carpools page shows the cars, says why they can't change, and has no buttons for a driver or anyone signed up", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const r = await person(browser, ev, "Rae");
  try {
    await offer(d, ev, 3);
    await getDb()
      .update(events)
      .set({ cancelledAt: new Date() })
      .where(eq(events.id, ev.id));
    for (const p of [d, r]) {
      await p.page.goto(`/events/${ev.id}/carpools`);
      await expect(
        MAIN(p.page).getByText(
          "This event was cancelled, so its carpools can't be changed.",
        ),
      ).toBeVisible();
      await expect(MAIN(p.page).getByText(`${d.name}'s car`)).toBeVisible();
      for (const name of [
        "Offer to drive",
        "Take a seat",
        "Options for your car",
      ]) {
        await expect(control(p.page, name)).toHaveCount(0);
      }
    }
    await shot(r.page, testInfo, "carpools-of-a-cancelled-event");
  } finally {
    for (const p of [d, r]) await p.context.close();
  }
});

test("Confirm Escape over an open Leaving at list closes only the list, and the next Escape asks only if a time or something else was changed", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  try {
    const { page } = d;
    await page.goto(`/events/${ev.id}/carpools`);
    const open = () => click(control(page, "Offer to drive").first());
    const sheet = page.getByRole("dialog", { name: "Offer to drive" });
    const time = sheet.getByRole("combobox", { name: "Leaving at" });
    const list = page.getByRole("listbox");
    const closeList = async () => {
      await expect(list).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect(sheet).toBeVisible();
      await expect(time).toBeFocused();
    };

    // Nothing chosen: the list, then the sheet, with no question.
    await open();
    await click(time);
    await closeList();
    await page.keyboard.press("Escape");
    await expectNoDialog(page);

    await open();
    await click(time);
    await click(page.getByRole("option", { name: "3:00 PM", exact: true }));
    await expect(time).toHaveValue("3:00 PM");
    await click(time);
    await closeList();
    await shot(page, testInfo, "time-list-closed");
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Keep editing");
    await expect(time).toBeFocused();
    await expect(time).toHaveValue("3:00 PM");
    // The x, since focus coming back may have opened the list again.
    await click(sheet.getByRole("button", { name: "Close", exact: true }));
    await answerDiscard(page, "Discard");
    await expectNoDialog(page);
    await open();
    await expect(time).toHaveValue("");
  } finally {
    await d.context.close();
  }
});

test("Confirm a member who takes a seat sees the seats left drop and Leave car in that car, and the event page says who they ride with", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const r = await person(browser, ev, "Rae");
  try {
    await offer(d, ev, 3);
    await r.page.goto(`/events/${ev.id}/carpools`);
    await expect(MAIN(r.page).getByText("3 of 3 seats left")).toBeVisible();
    await click(r.page.getByRole("button", { name: "Take a seat" }));
    await expect(
      r.page.getByText(`You're riding with ${d.name}.`),
    ).toBeVisible();
    await expect(MAIN(r.page).getByText("2 of 3 seats left")).toBeVisible();
    await expect(
      r.page.getByRole("button", { name: "Leave car" }),
    ).toBeVisible();
    await expect(
      r.page.getByRole("button", { name: "Take a seat" }),
    ).toHaveCount(0);
    await shot(r.page, testInfo, "took-a-seat");

    await r.page.goto(`/events/${ev.id}`);
    await expect(r.page.getByRole("link", { name: /^Carpools/ })).toContainText(
      `You're riding with ${d.name}`,
    );
  } finally {
    await d.context.close();
    await r.context.close();
  }
});

test("Confirm when two members take the last seat at the same moment only one is riding and the other is told the seat was just taken", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const a = await person(browser, ev, "Ann");
  const b = await person(browser, ev, "Ben");
  try {
    await offer(d, ev, 1);
    for (const p of [a, b]) {
      await p.page.goto(`/events/${ev.id}/carpools`);
      await expect(
        p.page.getByRole("button", { name: "Take a seat" }),
      ).toBeVisible();
    }
    await Promise.all(
      [a, b].map((p) =>
        p.page.getByRole("button", { name: "Take a seat" }).click(),
      ),
    );
    const riding = (p: Person) =>
      p.page.getByText(`You're riding with ${d.name}.`);
    const taken = (p: Person) => p.page.getByText("That seat was just taken.");
    await expect(riding(a).or(taken(a))).toBeVisible();
    await expect(riding(b).or(taken(b))).toBeVisible();
    expect((await riding(a).count()) + (await riding(b).count())).toBe(1);
    expect((await taken(a).count()) + (await taken(b).count())).toBe(1);
    const loser = (await taken(a).count()) ? a : b;
    await expect(MAIN(loser.page).getByText("Full")).toBeVisible();
    await shot(loser.page, testInfo, "seat-just-taken");
  } finally {
    for (const p of [d, a, b]) await p.context.close();
  }
});

test("Confirm when a driver stops driving their rider is told and has no seat, and can take another one", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const r = await person(browser, ev, "Rae");
  const other = await person(browser, ev, "Olu");
  try {
    await offer(d, ev, 3);
    await offer(other, ev, 2);
    await r.page.goto(`/events/${ev.id}/carpools`);
    await click(r.page.getByRole("button", { name: "Take a seat" }).first());
    await expect(r.page.getByText(/^You're riding with /)).toBeVisible();
    const ridingWith = (
      await r.page.getByText(/^You're riding with /).innerText()
    ).replace(/^You're riding with (.*)\.$/, "$1");
    const [stopper, keeper] = ridingWith === d.name ? [d, other] : [other, d];

    await stopper.page.goto(`/events/${ev.id}/carpools`);
    await click(control(stopper.page, "Options for your car"));
    await click(stopper.page.getByRole("menuitem", { name: "Stop driving…" }));
    await expect(stopper.page.getByText("Stop driving?")).toBeVisible();
    await expect(
      stopper.page
        .getByText("Your 1 rider is told and loses their seat.")
        .or(
          stopper.page.getByText("Your 1 riders are told and lose their seat."),
        ),
    ).toBeVisible();
    await click(
      stopper.page
        .getByRole("button", { name: "Stop driving", exact: true })
        .last(),
    );
    // Said once it's saved. The rider's page is only read when opened.
    await expect(
      stopper.page.getByText("You stopped driving.", { exact: true }),
    ).toBeVisible();

    await r.page.goto(`/events/${ev.id}/carpools`);
    // In the notice: while the page streams in, the server also sends a
    // hidden copy of it that the browser swaps into place.
    await expect(
      r.page
        .getByRole("status")
        .getByText(`${stopper.name} stopped driving. Choose another seat.`),
    ).toBeVisible();
    await expect(MAIN(r.page).getByText(`${stopper.name}'s car`)).toHaveCount(
      0,
    );
    await shot(r.page, testInfo, "driver-stopped");
    await r.page.goto(`/events/${ev.id}`);
    await expect(r.page.getByRole("link", { name: /^Carpools/ })).toContainText(
      "You don't have a seat",
    );
    const told = await getDb()
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, r.member.id));
    expect(
      told.filter((n) => n.href === `/events/${ev.id}/carpools`),
    ).toHaveLength(1);

    await r.page.goto(`/events/${ev.id}/carpools`);
    await click(r.page.getByRole("button", { name: "Take a seat" }));
    await expect(
      r.page.getByText(`You're riding with ${keeper.name}.`),
    ).toBeVisible();
  } finally {
    for (const p of [d, r, other]) await p.context.close();
  }
});

test("Confirm a member who is not signed up sees the cars and the message to sign up, with no way to drive or take a seat", async ({
  browser,
}, testInfo) => {
  const ev = await newEvent();
  const d = await person(browser, ev, "Drew");
  const out = await person(browser, ev, "Nia", false);
  try {
    await offer(d, ev, 3);
    await out.page.goto(`/events/${ev.id}/carpools`);
    await expect(
      out.page.getByText("Sign up for the event to drive or take a seat."),
    ).toBeVisible();
    await expect(MAIN(out.page).getByText(`${d.name}'s car`)).toBeVisible();
    await expect(
      out.page.getByRole("button", { name: "Offer to drive" }),
    ).toHaveCount(0);
    await expect(
      out.page.getByRole("button", { name: "Take a seat" }),
    ).toHaveCount(0);
    await shot(out.page, testInfo, "not-signed-up");
  } finally {
    await d.context.close();
    await out.context.close();
  }
});
