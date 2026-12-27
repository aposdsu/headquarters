import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createAccount } from "../../server/accounts.ts";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import {
  calendarEditors,
  grants,
  members,
  rolePermissions,
  roles,
  sessions,
} from "../../server/db/schema.ts";
import { sessionCookies, signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { ADDING_SCOPE, SCOPES, connect, makeMember } from "./calendar-helpers";
import {
  queuedFor,
  removeCalendar,
  seedCalendar,
  seedEvent,
  seedRequirementCalendar,
} from "./calendar-sharing-helpers";
import { clickReady, openFilter } from "./events-calendar-helpers";
import { THIS_TERM } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { memberIdOf } from "./subscribed-calendar-helpers";

// Sharing on screen: the Share sheet of a calendar and of an event. What
// Google is asked to do, who may share and which links exist are in
// calendar-sharing.test.ts.

needsDatabase();

const WARNING =
  "You already add events you sign up for to Google Calendar. Subscribing as well shows them twice.";
const HOW =
  "In Google Calendar, choose Other calendars, then From URL, and paste the iCal address. In Apple Calendar, choose File, then New Calendar Subscription.";

const calendarSheet = (page: Page, name: string) =>
  page.getByRole("dialog", { name: `Share ${name} calendar` });

/** Events, Filter, then the calendar's share button. */
async function openCalendarSheet(page: Page, name: string) {
  await page.goto("/events?view=list");
  return openCalendarSheetHere(page, name);
}

/** The same from the Events page already open, without loading it again. */
async function openCalendarSheetHere(page: Page, name: string) {
  const filter = await openFilter(page);
  await clickReady(
    filter.getByRole("button", { name: `Share ${name} calendar` }),
  );
  const sheet = calendarSheet(page, name);
  await expect(sheet).toBeVisible();
  return sheet;
}

async function openEventSheet(page: Page, eventId: string) {
  await page.goto(`/events/${eventId}`);
  await clickReady(
    page.getByRole("main").getByRole("button", { name: "Share", exact: true }),
  );
  const sheet = page.getByRole("dialog", { name: "Share event" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Confirm someone with Share calendars shares a calendar with two addresses from the Events Filter, sees them listed, and can stop sharing with one", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await seedCalendar();
  const tag = randomUUID().slice(0, 8);
  const [sam, ria] = [`sam-${tag}@example.com`, `ria-${tag}@example.com`];
  try {
    await signIn(context, SEEDED.admin);
    let sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText("Share with specific people")).toBeVisible();
    await expect(
      sheet.getByText(
        "They can see all event details. Google emails them a link.",
      ),
    ).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: /^Share with/ }),
    ).toBeDisabled();

    const field = sheet.getByRole("textbox");
    await field.fill(sam);
    await field.press("Enter");
    await field.fill(ria);
    await clickReady(sheet.getByRole("button", { name: "Add", exact: true }));
    await clickReady(
      sheet.getByRole("button", { name: "Share with 2 people" }),
    );
    await expect(page.getByText("Shared with 2 people.")).toBeVisible();
    expect(await queuedFor("calendar-share", sam)).toBe(1);
    expect(await queuedFor("calendar-share", ria)).toBe(1);

    sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText("Shared with")).toBeVisible();
    await expect(sheet.getByText(sam)).toBeVisible();
    await expect(sheet.getByText(ria)).toBeVisible();
    await shot(page, testInfo, "shared-with-two");

    await clickReady(
      sheet.getByRole("button", { name: `Stop sharing with ${sam}` }),
    );
    await expect(page.getByText(`Stopped sharing with ${sam}.`)).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: `Stop sharing with ${sam}` }),
    ).toHaveCount(0);
    expect(await queuedFor("calendar-unshare", sam)).toBe(1);

    sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText(ria)).toBeVisible();
    await expect(sheet.getByText(sam)).toHaveCount(0);
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a wrong address stays in the list marked as not an email address", async ({
  context,
  page,
}) => {
  const calendar = await seedCalendar();
  try {
    await signIn(context, SEEDED.admin);
    const sheet = await openCalendarSheet(page, calendar.name);
    const field = sheet.getByRole("textbox");
    await field.fill("not-an-address");
    await field.press("Enter");
    await expect(sheet.getByText("not-an-address")).toBeVisible();
    await expect(sheet.getByText("Not an email address.")).toBeVisible();
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a requirement calendar's share sheet gives any member its public address, its iCal address and how to subscribe, with no way to share it with people", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await seedRequirementCalendar();
  await signIn(context, SEEDED.plain);
  const sheet = await openCalendarSheet(page, calendar.name);

  await expect(sheet.getByText("Public URL to this calendar")).toBeVisible();
  await expect(sheet.getByText("Public address in iCal format")).toBeVisible();
  await expect(sheet).toContainText("https://calendar.google.com/calendar/");
  await expect(sheet).toContainText(
    new RegExp(`/calendar/ical/${calendar.tag}.*/public/basic\\.ics`),
  );
  await expect(sheet.getByText(HOW)).toBeVisible();
  if (isPhone(page)) {
    await expect(control(sheet, "Add to Google Calendar")).toBeVisible();
    await expect(control(sheet, "Add to Apple Calendar")).toBeVisible();
  }
  // Nothing to warn a member who adds nothing to Google.
  await expect(sheet.getByText(WARNING)).toHaveCount(0);
  await expect(sheet.getByText("Share with specific people")).toHaveCount(0);
  await expect(sheet.getByRole("textbox")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /^Share with/ })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "subscribe");
});

test("Confirm a member whose sign-ups go to Google Calendar is warned that subscribing shows them twice, and can turn adding off there", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("calendar-adding"),
    "Adding events to Google Calendar is switched off in this run",
  );
  const member = await makeMember();
  await connect(member.userId, member.address, [...SCOPES, ADDING_SCOPE]);
  const calendar = await seedCalendar();
  try {
    await signIn(context, member.email);
    let sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText(WARNING)).toBeVisible();
    await shot(page, testInfo, "shows-twice");

    await clickReady(sheet.getByRole("button", { name: "Turn off adding" }));
    await expect(
      page.getByText(
        `Saved. ${appName(await getChapterSettings(getDb()))} no longer adds the events you sign up for.`,
      ),
    ).toBeVisible();

    sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText("Public URL to this calendar")).toBeVisible();
    await expect(sheet.getByText(WARNING)).toHaveCount(0);
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a private calendar's share sheet offers no public or subscribe address, only sharing with people", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  const calendar = await seedCalendar({
    only: [await memberIdOf(member.email)],
  });
  try {
    await signIn(context, SEEDED.admin);
    const sheet = await openCalendarSheet(page, calendar.name);
    await expect(sheet.getByText("Share with specific people")).toBeVisible();
    await expect(
      sheet.getByText(
        `${calendar.name} is private in Google, so it has no public address. Only the people you add here can see it there.`,
      ),
    ).toBeVisible();
    await expect(sheet.getByText("Subscribe", { exact: true })).toHaveCount(0);
    await expect(sheet.getByText("Public URL to this calendar")).toHaveCount(0);
    await expect(sheet.getByText("Public address in iCal format")).toHaveCount(
      0,
    );
    await expect(sheet).not.toContainText("calendar.google.com");
    await expect(control(sheet, /Add to (Google|Apple) Calendar/)).toHaveCount(
      0,
    );
    await shot(page, testInfo, "private-calendar");
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a member without Share calendars gets no share button for a private calendar they can see", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  const hidden = await seedCalendar({
    only: [await memberIdOf(member.email)],
  });
  const everyone = await seedCalendar();
  try {
    await signIn(context, member.email);
    await page.goto("/events?view=list");
    const filter = await openFilter(page);
    await expect(
      filter.getByRole("button", { name: `Share ${everyone.name} calendar` }),
    ).toBeVisible();
    await expect(
      filter.getByRole("checkbox", { name: new RegExp(hidden.name) }),
    ).toBeVisible();
    await expect(
      filter.getByRole("button", { name: `Share ${hidden.name} calendar` }),
    ).toHaveCount(0);
  } finally {
    await removeCalendar(hidden.id);
    await removeCalendar(everyone.id);
  }
});

test("Confirm a calendar's settings page has a Share button that opens its share sheet", async ({
  context,
  page,
}) => {
  const calendar = await seedCalendar();
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`/settings/chapter/calendars/${calendar.id}`);
    await clickReady(
      page
        .getByRole("main")
        .getByRole("button", { name: "Share", exact: true }),
    );
    const sheet = calendarSheet(page, calendar.name);
    await expect(sheet.getByText("Share with specific people")).toBeVisible();
    await expect(sheet.getByText("Public URL to this calendar")).toBeVisible();
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm someone who can edit an event's calendar gets its link for members and its public Google link", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await seedCalendar();
  try {
    const editor = await makeMember();
    await getDb()
      .insert(calendarEditors)
      .values({
        calendarId: calendar.id,
        memberId: await memberIdOf(editor.email),
      });
    const event = await seedEvent(calendar);
    await signIn(context, editor.email);
    const sheet = await openEventSheet(page, event.id);

    await expect(sheet.getByText("Link for members")).toBeVisible();
    await expect(sheet).toContainText(`/events/${event.id}`);
    await expect(sheet.getByText("Public link")).toBeVisible();
    await expect(sheet).toContainText("https://calendar.google.com/");
    await expect(
      sheet.getByText(
        "Anyone with this link can see the title, time, place and description, and save it to their own calendar.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "share-event");
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a member who can't edit the event gets only its link for members", async ({
  context,
  page,
}) => {
  const event = await seedEvent();
  await signIn(context, SEEDED.plain);
  const sheet = await openEventSheet(page, event.id);

  await expect(
    sheet.getByText("Opens the event in HQ, for members who can see it."),
  ).toBeVisible();
  await expect(sheet).toContainText(`/events/${event.id}`);
  await expect(sheet.getByText("Public link")).toHaveCount(0);
  await expect(sheet).not.toContainText("calendar.google.com");
});

test("Confirm an event on a private calendar has no public link, even for an admin", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  const calendar = await seedCalendar({
    only: [await memberIdOf(member.email)],
  });
  try {
    const event = await seedEvent(calendar);
    await signIn(context, SEEDED.admin);
    const sheet = await openEventSheet(page, event.id);

    await expect(
      sheet.getByText(
        `Opens the event in HQ, for members who can see ${calendar.name}.`,
      ),
    ).toBeVisible();
    await expect(sheet.getByText("Public link")).toHaveCount(0);
    await expect(sheet).not.toContainText("calendar.google.com");
    await shot(page, testInfo, "private-event");
  } finally {
    await removeCalendar(calendar.id);
  }
});

const PASSWORD = "a-long-made-up-password-for-tests";

/** A member who signs in with PASSWORD and has Share calendars this term. */
async function makeSharerWithPassword() {
  const db = getDb();
  const tag = randomUUID().slice(0, 8);
  const email = `sharer-${tag}@example.test`;
  const { id: accountId } = await createAccount(db, {
    email,
    password: PASSWORD,
    name: `Sasha ${tag}`,
  });
  const [member] = await db
    .insert(members)
    .values({ firstName: "Sasha", lastName: tag, email, accountId })
    .returning({ id: members.id });
  const [role] = await db
    .insert(roles)
    .values({ name: `Sharer ${tag}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "share-calendars" });
  await db.insert(grants).values({
    roleId: role!.id,
    termId: THIS_TERM,
    memberId: member!.id,
  });
  return { email, accountId, roleId: role!.id };
}

test("Confirm addresses on a calendar's share sheet are still there after the session ends and the member signs in again, and Share then shares with both", async ({
  context,
  page,
}, testInfo) => {
  // Sign-in attempts are limited per client address, so this one has its own.
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
  const calendar = await seedCalendar();
  const member = await makeSharerWithPassword();
  const tag = randomUUID().slice(0, 8);
  const [sam, ria] = [`sam-${tag}@example.com`, `ria-${tag}@example.com`];
  try {
    // The 5-minute cached session cookie is left out, so ending the session
    // on the server takes effect at once.
    const cookies = await sessionCookies(getDb(), member.email);
    await context.addCookies(
      cookies.filter((c) => !/session_data/.test(c.name)),
    );
    let sheet = await openCalendarSheet(page, calendar.name);
    let field = sheet.getByRole("textbox");
    await field.fill(sam);
    await field.press("Enter");
    await expect(sheet.getByText(sam)).toBeVisible();
    await field.fill(ria);

    await context.clearCookies({ name: /session_data/ });
    await getDb().delete(sessions).where(eq(sessions.userId, member.accountId));
    await clickReady(
      sheet.getByRole("button", { name: "Share with 2 people" }),
    );

    const signedOut = page
      .getByRole("dialog", { name: "You're signed out" })
      .or(page.getByRole("alertdialog", { name: "You're signed out" }));
    await expect(signedOut).toBeVisible();
    await expect(
      page.getByText("Google didn't share the calendar. Try again."),
    ).toHaveCount(0);
    expect(await queuedFor("calendar-share", sam)).toBe(0);
    expect(await queuedFor("calendar-share", ria)).toBe(0);
    await shot(page, testInfo, "share-signed-out");

    await click(control(signedOut, "Sign in"));
    const password = page.getByLabel("Password", { exact: true });
    await expect(password).toBeVisible();
    await page.getByLabel("Email").fill(member.email);
    await password.fill(PASSWORD);
    await click(page.getByRole("button", { name: "Sign in", exact: true }));
    await expect(page).toHaveURL((url) => url.pathname === "/events");

    // Opened from where signing in landed: loading the page again could drop
    // what was kept.
    sheet = await openCalendarSheetHere(page, calendar.name);
    field = sheet.getByRole("textbox");
    await expect(sheet.getByText(sam)).toBeVisible();
    // The second address may come back on the list or still in the field.
    await expect
      .poll(
        async () =>
          (await sheet.getByText(ria).isVisible()) ||
          (await field.inputValue()) === ria,
        { message: `${ria} is still on the sheet` },
      )
      .toBe(true);
    const share = sheet.getByRole("button", { name: "Share with 2 people" });
    await expect(share).toBeEnabled();
    await shot(page, testInfo, "share-addresses-restored");

    await clickReady(share);
    await expect(page.getByText("Shared with 2 people.")).toBeVisible();
    expect(await queuedFor("calendar-share", sam)).toBe(1);
    expect(await queuedFor("calendar-share", ria)).toBe(1);
  } finally {
    await removeCalendar(calendar.id);
    await getDb().delete(roles).where(eq(roles.id, member.roleId));
  }
});
