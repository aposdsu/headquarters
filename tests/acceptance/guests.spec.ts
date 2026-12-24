import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { eventGuests, eventSignUps, outbox } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { execMemberId } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import {
  COOKIE_GONE,
  ENDED_ON_SERVER,
  expectSignedOut,
  fillSignIn,
  goToSignIn,
  makeMember as makeSigningMember,
  signedOutDialog,
  startSession,
  useOwnClientAddress,
} from "./signed-out-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Guests, screens: the "Add guests" dialog on the event page, and the guests
// on the event's sign-up list. Server rules are in guests.test.ts; with every
// switch off, guests.switches-off.spec.ts.
//
// Only an event's organiser and chairs get "Add guests" on its page.
//
// SHARED STATE: every test makes its own event, members and guests (the seeded
// executive board member makes the events, and organises them unless a test
// names someone else), with names no other test uses. Guests that a test only
// needs to see are inserted straight into the event_guests table, so the list
// and menu tests don't depend on the add action.
//
// What the tests expect that the design gives no exact accessible name for:
// - on a phone "Add guests" is an item of the "More actions" menu; on a tablet
//   or desktop it is a button in the column beside the page (a menu item there
//   is accepted as well);
// - the dialog (a sheet on phones) is a role "dialog" named "Add guests", with the
//   segments "By email" and "By name only" (radios, tabs or buttons), the one
//   text field of the "By email" side takes an address and "Add" adds it, and
//   the "By name only" side's field is labelled "Name";
// - a guest's row on the sign-up list is a list item in the page's main area;
//   its "…" menu button is the only button in the row; the menu's answers are
//   "menuitemradio" items under the heading "Answer", and "Remove guest…" is a
//   menu item; the confirmation is a dialog titled "Remove <name>?".

needsDatabase();

const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);
const MAIN = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Add guests" });
const segment = (scope: Locator, name: string) =>
  scope
    .getByRole("radio", { name })
    .or(scope.getByRole("tab", { name }))
    .or(scope.getByRole("button", { name, exact: true }));
const rowFor = (page: Page, text: string) =>
  MAIN(page)
    .getByRole("listitem")
    .filter({ hasText: text })
    .filter({ visible: true });

/** An event 2030 never reaches, made by the seeded executive board member. */
async function makeEvent(over: Record<string, unknown> = {}) {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title: `Guests ${t}`,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
    ...over,
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, t };
}
type Made = Awaited<ReturnType<typeof makeEvent>>;

/** Puts members straight on the event's list; returns the names the page shows. */
async function signedUp(ev: Made, count: number) {
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const m = await makeMember({ lastName: `Gst${ev.t}x${i}` });
    await getDb()
      .insert(eventSignUps)
      .values({ eventId: ev.id, memberId: m.id });
    names.push(`Pat Gst${ev.t}x${i}`);
  }
  return names;
}

async function seedGuest(
  ev: Made,
  guest: { name: string; email?: string; answer?: string },
) {
  await getDb()
    .insert(eventGuests)
    .values({ eventId: ev.id, email: null, ...guest });
}

const guestsOn = (ev: Made) =>
  getDb().select().from(eventGuests).where(eq(eventGuests.eventId, ev.id));

/** The queued Google work that invites or updates guests of this event. */
async function attendeeRows(ev: Made) {
  const rows = await getDb().select().from(outbox);
  return rows.filter(
    (r) =>
      r.kind === "google-event-attendees" &&
      (r.payload as { eventId?: string }).eventId === ev.id,
  );
}

/** Opens the Add guests dialog, from More actions on a phone. */
async function openAddGuests(page: Page) {
  const direct = control(page, "Add guests").filter({ visible: true });
  if (isPhone(page) || (await direct.count()) === 0) {
    await click(
      page
        .getByRole("button", { name: "More actions" })
        .filter({ visible: true })
        .first(),
    );
    await click(page.getByRole("menuitem", { name: "Add guests" }));
  } else {
    await click(direct.first());
  }
  await expect(dialog(page)).toBeVisible();
}

/** Types a name on the "By name only" side and adds it to the chosen list. */
async function addNamed(page: Page, name: string) {
  const d = dialog(page);
  await d.getByLabel("Name", { exact: true }).fill(name);
  await click(d.getByRole("button", { name: "Add", exact: true }));
  await expect(d.getByText(name)).toBeVisible();
}

test("Confirm someone who can edit the event adds two guests by name only, after switching sides closes without a question and a typed or listed name asks first, and the sign-up list then shows them first, each with a Guest label and no answer, and counts them", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent();
  const members = await signedUp(ev, 2);
  const guests = [`Sam Rivera ${ev.t}`, `Alex Chen ${ev.t}`];

  await page.goto(`/events/${ev.id}`);
  await shot(page, testInfo, "before-adding-guests");
  await openAddGuests(page);
  const d = dialog(page);
  await expect(segment(d, "By email")).toBeVisible();
  // Only changing how guests are added leaves nothing to lose.
  await click(segment(d, "By name only"));
  await page.keyboard.press("Escape");
  await expectNoDialog(page);

  await openAddGuests(page);
  await click(segment(d, "By name only"));
  const typed = d.getByLabel("Name", { exact: true });
  await typed.fill(guests[0]);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(typed).toHaveValue(guests[0]);
  // A guest on the list still asks, on either side.
  await click(d.getByRole("button", { name: "Add", exact: true }));
  await expect(d.getByText(guests[0])).toBeVisible();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await click(segment(d, "By email"));
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);

  await openAddGuests(page);
  await click(segment(d, "By name only"));
  for (const name of guests) await addNamed(page, name);
  await shot(page, testInfo, "add-guests-dialog");
  await click(d.getByRole("button", { name: "Add 2 guests" }));

  await expect(page.getByText("Added 2 guests.")).toBeVisible();
  await expect(d).toBeHidden();
  for (const name of guests) {
    const row = rowFor(page, name);
    await expect(row.getByText("Guest", { exact: true })).toBeVisible();
    await expect(row).toContainText("Hasn't answered");
  }
  await expect(
    MAIN(page)
      .getByText(/2 members\s*·\s*2 guests/)
      .first(),
  ).toBeVisible();
  // Guests are at the top of the list, above the members.
  const guestAt = (await rowFor(page, guests[0]!).boundingBox())!.y;
  const memberAt = (await rowFor(page, members[0]!).boundingBox())!.y;
  expect(guestAt).toBeLessThan(memberAt);
  await shot(page, testInfo, "guests-on-the-list");

  // Saved, and nobody was invited: a guest with no email has nothing to send.
  await page.reload();
  await expect(rowFor(page, guests[1]!)).toBeVisible();
  expect((await guestsOn(ev)).map((g) => [g.name, g.email]).sort()).toEqual(
    guests.map((name) => [name, null]).sort(),
  );
  expect(await attendeeRows(ev)).toHaveLength(0);
});

test("Confirm adding a guest by email lists them for the person who can edit with their address and a Guest label, and queues the invitation from Google", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent();
  const email = `sam.${ev.t}@example.com`;

  await page.goto(`/events/${ev.id}`);
  await openAddGuests(page);
  const d = dialog(page);
  // "By email" is the side the dialog opens on.
  await d.getByRole("textbox").first().fill(email);
  await click(d.getByRole("button", { name: "Add", exact: true }));
  await expect(d.getByText(email)).toBeVisible();
  await shot(page, testInfo, "add-guests-by-email");
  await click(d.getByRole("button", { name: /^Add 1 guests?$/ }));

  await expect(page.getByText(/^Added 1 guests?\.$/)).toBeVisible();
  const row = rowFor(page, email);
  await expect(row.getByText("Guest", { exact: true })).toBeVisible();
  await expect(row).toContainText("Hasn't answered");
  await shot(page, testInfo, "email-guest-on-the-list");
  expect((await guestsOn(ev)).map((g) => g.email)).toEqual([email]);
  expect(await attendeeRows(ev)).toHaveLength(1);
});

test("Confirm a full event's Add guests dialog says so, links to Edit event and has its fields disabled", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent({ attendanceLimit: 2 });
  await signedUp(ev, 2);

  await page.goto(`/events/${ev.id}`);
  await openAddGuests(page);
  const d = dialog(page);
  await expect(
    d.getByText("The event is full. Raise the attendance limit to add guests."),
  ).toBeVisible();
  await expect(d.getByRole("link", { name: "Edit event" })).toHaveAttribute(
    "href",
    `/events/${ev.id}/edit`,
  );
  await expect(d.getByRole("textbox").first()).toBeDisabled();
  await shot(page, testInfo, "event-full");
  expect(await guestsOn(ev)).toHaveLength(0);
});

test("Confirm the dialog says how many spots are left, and adding more guests than that shows the form error and adds none", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent({ attendanceLimit: 3 });
  await signedUp(ev, 2);

  await page.goto(`/events/${ev.id}`);
  await openAddGuests(page);
  const d = dialog(page);
  await click(segment(d, "By name only"));
  await expect(d.getByText(/^1 spots? left\.$/)).toBeVisible();
  await addNamed(page, `Sam Rivera ${ev.t}`);
  await addNamed(page, `Alex Chen ${ev.t}`);
  const error = d.getByText(
    "Only 1 spot is left. Remove a guest or raise the attendance limit.",
  );
  await expect(error).toBeVisible();
  const add = d.getByRole("button", { name: "Add 2 guests" });
  if (await add.isEnabled()) await click(add);
  await expect(error).toBeVisible();
  await shot(page, testInfo, "more-guests-than-spots");
  expect(await guestsOn(ev)).toHaveLength(0);
});

test("Confirm a guest's row menu lists the answers Going, Maybe and Not going under Answer and Remove guest…, and choosing an answer shows it on the row and keeps it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent();
  const name = `Sam Rivera ${ev.t}`;
  const email = `sam.${ev.t}@example.com`;
  await seedGuest(ev, { name, email });

  await page.goto(`/events/${ev.id}`);
  const row = rowFor(page, name);
  await expect(row).toContainText(`${email} · Hasn't answered`);
  const menu = page.getByRole("menu");
  await click(row.getByRole("button"));
  await expect(menu.getByText("Answer", { exact: true })).toBeVisible();
  for (const answer of ["Going", "Maybe", "Not going"]) {
    await expect(
      menu.getByRole("menuitemradio", { name: answer, exact: true }),
    ).toBeVisible();
  }
  await expect(
    menu.getByRole("menuitem", { name: "Remove guest…" }),
  ).toBeVisible();
  await shot(page, testInfo, "guest-row-menu");

  await click(menu.getByRole("menuitemradio", { name: "Going", exact: true }));
  await expect(row).toContainText(`${email} · Going`);
  await page.reload();
  await expect(rowFor(page, name)).toContainText(`${email} · Going`);
  await click(rowFor(page, name).getByRole("button"));
  await expect(
    menu.getByRole("menuitemradio", { name: "Going", exact: true }),
  ).toBeChecked();

  await click(
    menu.getByRole("menuitemradio", { name: "Not going", exact: true }),
  );
  await expect(rowFor(page, name)).toContainText(
    "Not going · doesn't take a spot",
  );
  await shot(page, testInfo, "guest-not-going");
  expect((await guestsOn(ev)).map((g) => g.answer)).toEqual(["no"]);
});

test("Confirm removing a guest asks first, Cancel keeps them, and Remove guest takes them off the list", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent();
  const name = `Sam Rivera ${ev.t}`;
  await seedGuest(ev, { name, email: `sam.${ev.t}@example.com` });

  await page.goto(`/events/${ev.id}`);
  const confirm = () =>
    page
      .getByRole("dialog", { name: `Remove ${name}?` })
      .or(page.getByRole("alertdialog", { name: `Remove ${name}?` }));
  const open = async () => {
    await click(rowFor(page, name).getByRole("button"));
    await click(page.getByRole("menuitem", { name: "Remove guest…" }));
    await expect(confirm()).toBeVisible();
  };

  await open();
  await expect(
    confirm().getByText("Google tells them they're no longer invited."),
  ).toBeVisible();
  await shot(page, testInfo, "remove-guest");
  await click(confirm().getByRole("button", { name: "Cancel" }));
  await expect(confirm()).toBeHidden();
  await expect(rowFor(page, name)).toBeVisible();
  expect(await guestsOn(ev)).toHaveLength(1);

  await open();
  await click(
    confirm().getByRole("button", { name: "Remove guest", exact: true }),
  );
  // While the confirmation is open the rest of the page is hidden from role
  // queries, so the row looks gone before anything was removed. Wait for the
  // confirmation to close (the removal has finished) before looking for the row
  // or reading the table.
  await expect(confirm()).toBeHidden();
  await expect(rowFor(page, name)).toHaveCount(0);
  await expect.poll(async () => (await guestsOn(ev)).length).toBe(0);
});

test("Confirm the sign-up list counts only the guests who take a spot, a guest who said No says so, and the spots line says how many guests it includes", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const ev = await makeEvent({ attendanceLimit: 10 });
  await signedUp(ev, 2);
  const going = `Sam Rivera ${ev.t}`;
  const declined = `Alex Chen ${ev.t}`;
  await seedGuest(ev, { name: going, answer: "yes" });
  await seedGuest(ev, { name: declined, answer: "no" });

  await page.goto(`/events/${ev.id}`);
  await expect(rowFor(page, going)).toContainText("Going");
  await expect(rowFor(page, declined)).toContainText(
    "Not going · doesn't take a spot",
  );
  await expect(
    MAIN(page)
      .getByText(/2 members\s*·\s*1 guest\b/)
      .first(),
  ).toBeVisible();
  await expect(MAIN(page).getByText("Includes 1 guest").first()).toBeVisible();
  await shot(page, testInfo, "guests-and-spots");
});

test("Confirm a member who can't edit the event sees its guests with a Guest label but not their email, with no menu on their row and no Add guests", async ({
  context,
  page,
}, testInfo) => {
  const ev = await makeEvent();
  const name = `Sam Rivera ${ev.t}`;
  const email = `sam.${ev.t}@example.com`;
  await seedGuest(ev, { name, email });
  const viewer = await makeMember({ lastName: `View${ev.t}`, signIn: true });
  await signIn(context, viewer.email);

  await page.goto(`/events/${ev.id}`);
  const row = rowFor(page, name);
  await expect(row.getByText("Guest", { exact: true })).toBeVisible();
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(email)).toHaveCount(0);
  await expect(control(page, "Add guests")).toHaveCount(0);
  await shot(page, testInfo, "member-sees-guests");
});

const COULD_NOT_ADD = "Couldn't add the guests. Try again.";

/** The event's organiser, who signs in with a password, on its empty Add guests dialog. */
async function openAsOrganiser(context: BrowserContext, page: Page) {
  await useOwnClientAddress(context);
  const member = await makeSigningMember();
  const ev = await makeEvent({ organiserId: member.id });
  const path = `/events/${ev.id}`;
  await startSession(context, member);
  await page.goto(path);
  await openAddGuests(page);
  return { member, ev, path };
}

/**
 * The organiser's Add guests dialog with one guest listed by email, one by name
 * only, and a third name half typed.
 */
async function listTwoGuests(context: BrowserContext, page: Page) {
  const { member, ev, path } = await openAsOrganiser(context, page);
  const email = `sam.${ev.t}@example.test`;
  const name = `Alex Chen ${ev.t}`;
  const halfTyped = `Jo Par${ev.t}`;

  const d = dialog(page);
  await d.getByRole("textbox").first().fill(email);
  await click(d.getByRole("button", { name: "Add", exact: true }));
  await expect(d.getByText(email)).toBeVisible();
  await click(segment(d, "By name only"));
  await addNamed(page, name);
  await d.getByLabel("Name", { exact: true }).fill(halfTyped);
  return { member, ev, path, email, name, halfTyped };
}

/** From "You're signed out" through signing in, back to the event's Add guests dialog. */
async function signInAndReopen(
  page: Page,
  typed: { member: Parameters<typeof fillSignIn>[1]; path: string },
) {
  await goToSignIn(page);
  await fillSignIn(page, typed.member);
  await expect(page).toHaveURL((url) => url.pathname === typed.path);
  // Wait for the page's buttons: "Add guests" itself, or the menu that holds it.
  await expect(
    control(page, "Add guests")
      .or(control(page, "More actions"))
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await openAddGuests(page);
}

/** Both guests are on the list, and the name side holds what was half typed. */
async function expectAsTyped(
  page: Page,
  typed: { email: string; name: string; halfTyped: string },
) {
  const d = dialog(page);
  await expect(d.getByText(typed.email)).toBeVisible();
  await expect(d.getByText(typed.name)).toBeVisible();
  await expect(d.getByLabel("Name", { exact: true })).toHaveValue(
    typed.halfTyped,
  );
  await expect(d.getByRole("button", { name: "Add 2 guests" })).toBeEnabled();
}

test("Confirm Add after the session has ended asks to sign in and adds nobody, and Not now leaves the list as it was with no error", async ({
  context,
  page,
}, testInfo) => {
  const typed = await listTwoGuests(context, page);
  await COOKIE_GONE.end(context, typed.member);
  await click(dialog(page).getByRole("button", { name: "Add 2 guests" }));
  const signedOut = await expectSignedOut(page);
  expect(await guestsOn(typed.ev)).toHaveLength(0);

  await click(control(signedOut, "Not now"));
  await expect(signedOutDialog(page)).toHaveCount(0);
  await expectAsTyped(page, typed);
  await expect(dialog(page).getByText(COULD_NOT_ADD)).toHaveCount(0);
  await shot(page, testInfo, "guests-kept-after-not-now");
  expect(await guestsOn(typed.ev)).toHaveLength(0);
  expect(await attendeeRows(typed.ev)).toHaveLength(0);
});

test("Confirm signing in again brings the listed guests and the half-typed name back to Add guests, and Add adds each guest once", async ({
  context,
  page,
}, testInfo) => {
  const typed = await listTwoGuests(context, page);
  await ENDED_ON_SERVER.end(context, typed.member);
  await click(dialog(page).getByRole("button", { name: "Add 2 guests" }));
  await expectSignedOut(page);
  expect(await guestsOn(typed.ev)).toHaveLength(0);

  await signInAndReopen(page, typed);
  await expectAsTyped(page, typed);
  await shot(page, testInfo, "guests-restored");
  // Signing in alone adds nobody: the member presses Add again.
  expect(await guestsOn(typed.ev)).toHaveLength(0);

  await click(dialog(page).getByRole("button", { name: "Add 2 guests" }));
  await expect(page.getByText("Added 2 guests.")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  expect(
    (await guestsOn(typed.ev)).map((g) => g.email ?? g.name).sort(),
  ).toEqual([typed.email, typed.name].sort());
});

test("Confirm addresses pasted before anything is typed come back to Add guests after signing in again", async ({
  context,
  page,
}, testInfo) => {
  const opened = await openAsOrganiser(context, page);
  const emails = ["sam", "alex", "jo"].map(
    (who) => `${who}.${opened.ev.t}@example.test`,
  );
  // A paste as the very first input: no key is pressed and nothing is filled.
  await dialog(page)
    .getByRole("textbox")
    .first()
    .evaluate((field, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      field.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, emails.join(", "));
  for (const email of emails) {
    await expect(dialog(page).getByText(email)).toBeVisible();
  }

  await ENDED_ON_SERVER.end(context, opened.member);
  await click(dialog(page).getByRole("button", { name: "Add 3 guests" }));
  await expectSignedOut(page);
  expect(await guestsOn(opened.ev)).toHaveLength(0);

  await signInAndReopen(page, opened);
  for (const email of emails) {
    await expect(dialog(page).getByText(email)).toBeVisible();
  }
  await expect(
    dialog(page).getByRole("button", { name: "Add 3 guests" }),
  ).toBeEnabled();
  await shot(page, testInfo, "pasted-guests-restored");
});

test("Confirm a session that ends after the first guest is added brings back only the second, and each guest ends up on the event once", async ({
  context,
  page,
}, testInfo) => {
  const typed = await listTwoGuests(context, page);
  // Guests are sent one at a time. The first one's answer is held back until
  // the session has ended, so the second can only be sent without one.
  let ended = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      ended ||
      !request.headers()["next-action"] ||
      !request.postData()?.includes(typed.email)
    ) {
      await route.fallback();
      return;
    }
    ended = true;
    const response = await route.fetch();
    await ENDED_ON_SERVER.end(context, typed.member);
    // A cookie set by this answer would bring the cached session back.
    const headers = response.headers();
    delete headers["set-cookie"];
    await route.fulfill({ response, headers });
  });

  await click(dialog(page).getByRole("button", { name: "Add 2 guests" }));
  await expectSignedOut(page);
  expect((await guestsOn(typed.ev)).map((g) => g.email)).toEqual([typed.email]);

  await signInAndReopen(page, typed);
  const d = dialog(page);
  await expect(d.getByText(typed.name)).toBeVisible();
  await expect(d.getByText(typed.email)).toHaveCount(0);
  await shot(page, testInfo, "only-the-unsent-guest");
  await click(d.getByRole("button", { name: "Add 1 guest" }));
  await expect(page.getByText("Added 1 guest.")).toBeVisible();
  await expect(d).toBeHidden();
  expect(
    (await guestsOn(typed.ev)).map((g) => g.email ?? g.name).sort(),
  ).toEqual([typed.email, typed.name].sort());
});
