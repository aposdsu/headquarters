import type { Browser, Page, TestInfo } from "@playwright/test";
import type { PoolClient } from "pg";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  accounts,
  auditLog,
  calendarAudiences,
  credits,
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  groups,
  members,
  requirements,
  requirementTerms,
  savedReports,
} from "../../server/db/schema.ts";
import { offerToDrive, takeSeat } from "../../server/actions/carpools.ts";
import {
  cancelEventSignUp,
  createEvent,
  signUpForEvent,
} from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { joinWaitlist } from "../../server/actions/waitlist.ts";
import {
  removeCalendar,
  seedCalendar,
  seedEvent,
} from "./calendar-sharing-helpers";
import {
  endedEvent,
  execId,
  officer as memberWith,
  personRow,
} from "./closing-helpers";
import { deleteAccountByOfficer, withSwitches } from "./delete-account-helpers";
import {
  arrangeDues,
  arrangeFee,
  makeAccountType,
  makeTreasurer,
} from "./dues-helpers";
import { openFilter } from "./events-calendar-helpers";
import { execMemberId, makeAudienceEvent } from "./events-helpers";
import { grantOnly } from "./invitations-helpers";
import { savedReport } from "./report-builder-helpers";
import {
  grantRoster,
  main,
  makeMember,
  tag,
  THIS_TERM,
} from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { seedFile } from "./stored-files-helpers";
import {
  byId,
  makeFormTask,
  makeOfficer,
  newAudience,
  sendAnswers,
} from "./task-forms-helpers";
import { expectUnderlined } from "./link-underline-helpers";
import { expectNoDialog } from "./discard-helpers";

// Deleting a member's account, screens: the "..." menu entry, the "What
// changes" confirmation with its typed-name guard, the Removed tab (which
// lists only people who can be restored), a deleted account's profile, and the
// refusal for the chapter's only admin. The name stays on the chapter's own
// records (credit, past sign-up lists, past events' organiser and chairs) and
// reads "Former member" elsewhere; events still to come drop the person. The
// last tests cover what the member left in other features: form answers, saved
// reports and calendars only they could see. The action's rules (what is
// deleted, who may, the audit entry) are in delete-account.test.ts; the
// switched-off server is in delete-account.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own officer and member. The one that opens
// the seeded admin's menu holds the same database lock as the other last-admin
// tests.
//
// Assumed markup: the "..." button on /members/<id> is named "More for <name>"
// (or "More actions"); its menu item is "Delete account…"; the Removed tab is
// at /members/removed.

needsDatabase();

const ADMIN_LOCK = 40_000_078;

/** An officer who may delete accounts and sees full names. */
async function makeDeleter(t: string) {
  const officer = await makeMember({ lastName: `Deleter${t}`, signIn: true });
  await grantOnly(officer.id, "delete-an-account");
  await grantRoster(officer.id);
  return officer;
}

const profile = (id: string) => `/members/${id}`;
const moreButton = (page: Page) =>
  page.getByRole("button", { name: /^More (actions|for )/ });
const deleteItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Delete account…" });
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();
/** A person's row on the Removed tab: a table row, or a list row on phones. */
const removedEntry = (page: Page, name: string) =>
  main(page)
    .getByRole("row", { name: new RegExp(name) })
    .or(main(page).getByRole("listitem").filter({ hasText: name }))
    .first();

/** A member who has been removed from the chapter, with their account kept. */
async function makeRemoved(lastName: string, by: string) {
  const member = await makeMember({ lastName, signIn: true });
  await getDb()
    .update(members)
    .set({ removedAt: new Date(), removedByMemberId: by })
    .where(eq(members.id, member.id));
  return member;
}

async function openDeleteDialog(page: Page) {
  await click(moreButton(page));
  await click(deleteItem(page));
  const d = dialog(page);
  await expect(d).toBeVisible();
  return d;
}

async function deleteAccountOf(page: Page, name: string) {
  const d = await openDeleteDialog(page);
  await d.getByLabel(/^Type .* to confirm$/).fill(name);
  await click(d.getByRole("button", { name: "Delete account", exact: true }));
  await expect(page.getByText("Account deleted.")).toBeVisible();
}

test("Confirm an officer deletes an account from the More menu: the dialog says what changes, Delete account stays disabled until the name is typed, and after the toast the Removed tab opens without them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({
    lastName: `Okafor${t}`,
    signIn: true,
    phone: "555-0100",
    birthday: [4, 9],
  });
  const name = `Pat Okafor${t}`;
  // Someone only removed, so the Removed tab has a row to show it has loaded.
  await makeRemoved(`Stays${t}`, officer.id);

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openDeleteDialog(page);
  await expect(
    d.getByRole("heading", { name: `Delete ${name}'s account?` }),
  ).toBeVisible();
  await expect(
    d.getByText(
      "This can't be undone. The app deletes their personal details and keeps their name only in the chapter's own records.",
    ),
  ).toBeVisible();
  await expect(d.getByText("What changes")).toBeVisible();
  await expect(d.getByText("Removed from the chapter")).toBeVisible();
  await expect(d.getByText("Personal details deleted")).toBeVisible();
  await expect(
    d.getByText(
      "Contact details, address, birthday, photo, profile fields and Google connection",
    ),
  ).toBeVisible();
  await expect(d.getByText("Name kept")).toBeVisible();
  await expect(
    d.getByText(
      "On past sign-up lists, credit, payments, positions and the record of changes",
    ),
  ).toBeVisible();
  await expect(d.getByText("Former member everywhere else")).toBeVisible();
  await expect(
    d.getByText("The family tree, their profile and reports they shared"),
  ).toBeVisible();

  const confirm = d.getByRole("button", {
    name: "Delete account",
    exact: true,
  });
  const field = d.getByLabel(`Type ${name} to confirm`);
  await expect(confirm).toBeDisabled();
  await field.fill("Pat");
  await expect(confirm).toBeDisabled();
  await shot(page, testInfo, "delete-confirmation");

  // Case and extra spaces don't matter.
  await field.fill(`  ${name.toLowerCase().replace(" ", "   ")} `);
  await expect(confirm).toBeEnabled();
  await click(confirm);
  await expect(page.getByText("Account deleted.")).toBeVisible();
  await expect(d).toBeHidden();
  await shot(page, testInfo, "delete-done");

  // The Removed tab opens, and the deleted person isn't in it.
  await expect(page.getByRole("tab", { name: /^Removed/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(removedEntry(page, `Pat Stays${t}`)).toBeVisible();
  // Loaded afresh, so the profile just left isn't still held, hidden, in the page.
  await page.reload();
  await expect(removedEntry(page, `Pat Stays${t}`)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(`Okafor${t}`);
  await shot(page, testInfo, "deleted-not-in-removed-tab");
});

test("Confirm a member who is only removed stays on the Removed tab with Restore, and drops off it once their account is deleted", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeDeleter(t);
  await grantOnly(officer.id, "remove-members");
  const stays = await makeRemoved(`Stays${t}`, officer.id);
  const goes = await makeRemoved(`Leaves${t}`, officer.id);

  await signIn(context, officer.email);
  await page.goto("/members/removed");
  for (const who of [stays, goes]) {
    await expect(
      removedEntry(page, `Pat ${who.lastName}`).getByRole("button", {
        name: "Restore…",
      }),
    ).toBeVisible();
  }

  await deleteAccountByOfficer(goes.id);
  await page.reload();

  await expect(
    removedEntry(page, `Pat ${stays.lastName}`).getByRole("button", {
      name: "Restore…",
    }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(goes.lastName);
  await shot(page, testInfo, "removed-tab-after-deletion");
});

test("Confirm Cancel, or Escape over part of the typed name, closes the delete dialog without asking and deletes nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({ lastName: `Keep${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openDeleteDialog(page);
  // The name typed to confirm isn't something to save.
  await d.getByLabel(/^Type .* to confirm$/).fill("Pat");
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await openDeleteDialog(page);
  await click(d.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
  await expect(page.getByText("Account deleted.")).toHaveCount(0);
  await expect(moreButton(page)).toBeVisible();
});

test("Confirm a deleted account's profile is headed Former member with only the day it was deleted: no name or initials, no label, Edit profile, More menu or personal details", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({
    lastName: `Gone${t}`,
    signIn: true,
    phone: "555-0199",
    email: `gone-${t}@example.test`,
  });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await deleteAccountOf(page, `Pat Gone${t}`);

  await page.goto(profile(target.id));
  await expect(
    page.getByRole("heading", { name: "Former member", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    main(page).getByText(/^This account was deleted [A-Z][a-z]{2} \d{1,2}\.$/),
  ).toBeVisible();
  await expect(page.getByText(/Its name stays/)).toHaveCount(0);
  await expect(page.getByText("Account deleted", { exact: true })).toHaveCount(
    0,
  );
  // No avatar lettered with anyone's initials.
  await expect(main(page).getByText(/^[A-Z]{1,2}$/)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(`Gone${t}`);
  const html = await page.content();
  expect(html).not.toContain(`Gone${t}`);
  expect(html).not.toContain(`gone-${t}@example.test`);
  expect(html).not.toContain("555-0199");
  await expect(page.getByRole("link", { name: "Edit profile" })).toHaveCount(0);
  await expect(moreButton(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Restore…" })).toHaveCount(0);
  await shot(page, testInfo, "deleted-profile");
});

test("Confirm a deleted account's name still shows on the credit it earned", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeDeleter(t);
  await grantOnly(officer.id, "set-requirements");
  const target = await makeMember({ lastName: `Credited${t}`, signIn: true });
  const db = getDb();
  const [req] = await db
    .insert(requirements)
    .values({ name: `Service ${t}`, color: "blue", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: req!.id, termId: THIS_TERM });
  await db.insert(credits).values({
    requirementId: req!.id,
    termId: THIS_TERM,
    memberId: target.id,
    amount: 120,
    note: `Beach cleanup ${t}`,
  });

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await deleteAccountOf(page, `Pat Credited${t}`);

  await page.goto(`/requirements/${req!.id}`);
  await click(page.getByRole("tab", { name: "Credit" }));
  const row = main(page)
    .getByRole("row")
    .filter({ hasText: `Pat Credited${t}` });
  await expect(row).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "2h", exact: true }),
  ).toBeVisible();
  // The note says what the credit was for, so it stays with the record.
  await expect(
    page.getByText(`Beach cleanup ${t}`).filter({ visible: true }).first(),
  ).toBeVisible();
});

test("Confirm a deleted account's name still shows on the sign-up list of an event that has ended", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const attendee = await makeMember({ lastName: `Attended${t}`, signIn: true });
  const viewer = await makeMember({ lastName: `Looker${t}`, signIn: true });
  // Long over, so it has ended whenever the suite runs.
  const eventId = await makeAudienceEvent({
    title: `Past cleanup ${t}`,
    starts: "2020-03-02T14:00",
    ends: "2020-03-02T16:00",
  });
  await getDb().insert(eventSignUps).values({ eventId, memberId: attendee.id });

  await deleteAccountByOfficer(attendee.id);

  await signIn(context, viewer.email);
  await page.goto(`/events/${eventId}`);
  await expect(
    main(page)
      .getByRole("listitem")
      .filter({ hasText: `Pat Attended${t}` })
      .filter({ visible: true }),
  ).toHaveCount(1);
  await shot(page, testInfo, "deleted-on-past-sign-up-list");
});

/** An upcoming event of the seeded executive board member's, open to everyone. */
async function upcomingEvent(title: string, attendanceLimit?: number) {
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(getDb(), actor, {
    name: `Service ${tag()}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(getDb(), actor, {
    title,
    starts: "2030-04-06T14:00",
    ends: "2030-04-06T16:00",
    whoCanSee: "everyone",
    attendanceLimit,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

/** Runs one of the member's own event actions, which has to succeed. */
async function done(action: () => Promise<{ ok: boolean }>) {
  const r = await withSwitches(action);
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

test("Confirm deleting an account takes the member off upcoming events altogether: no name or cancelled place on their sign-up lists, waiting lists or carpools", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const goes = await makeMember({ lastName: `Dropped${t}`, signIn: true });
  const stays = await makeMember({ lastName: `Staying${t}`, signIn: true });
  const ordinary = await makeMember({ lastName: `Onlooker${t}`, signIn: true });
  const goesName = `Pat Dropped${t}`;
  const staysName = `Pat Staying${t}`;
  const db = getDb();
  const signUp = (memberId: string, id: string) =>
    done(() => signUpForEvent(db, { memberId }, { id }));

  // Signed up and driving, beside someone who stays.
  const joined = await upcomingEvent(`Joined ${t}`);
  for (const who of [goes, stays]) {
    await signUp(who.id, joined);
    await done(() =>
      offerToDrive(db, { memberId: who.id }, { eventId: joined, seats: 3 }),
    );
  }
  // A place already cancelled.
  const cancelled = await upcomingEvent(`Cancelled earlier ${t}`);
  await signUp(goes.id, cancelled);
  await done(() =>
    cancelEventSignUp(db, { memberId: goes.id }, { id: cancelled }),
  );
  // Waiting for the one spot.
  const full = await upcomingEvent(`Full ${t}`, 1);
  await signUp(stays.id, full);
  await done(() =>
    joinWaitlist(db, { memberId: goes.id }, { eventId: full, askFirst: false }),
  );

  const signUpList = (page: Page) =>
    main(page)
      .locator("section")
      .filter({
        has: page.getByRole("heading", { name: "Sign-up list", exact: true }),
      });
  const listed = (page: Page, name: string) =>
    signUpList(page).getByRole("listitem").filter({ hasText: name });
  const shows = (page: Page, text: string) =>
    main(page).getByText(text).filter({ visible: true }).first();

  const onlooker = await asViewer(browser, testInfo, ordinary.email);
  const organiser = await asViewer(browser, testInfo, SEEDED.exec);
  try {
    // Everything is there to begin with, so its absence later means something.
    const before = onlooker.page;
    await before.goto(`/events/${joined}`);
    await expect(listed(before, goesName)).toBeVisible();
    await before.goto(`/events/${cancelled}`);
    await expect(
      listed(before, goesName).getByText("Cancelled", { exact: true }),
    ).toBeVisible();
    await before.goto(`/events/${full}`);
    await expect(shows(before, "1 of 1 signed up · 1 waiting")).toBeVisible();
    await before.goto(`/events/${joined}/carpools`);
    await expect(shows(before, goesName)).toBeVisible();

    await deleteAccountByOfficer(goes.id);

    for (const { page } of [onlooker, organiser]) {
      const expectGone = async () => {
        await expect(page.locator("body")).not.toContainText(`Dropped${t}`);
        expect(await page.content()).not.toContain(`Dropped${t}`);
        await expect(
          main(page).getByText("Cancelled", { exact: true }),
        ).toHaveCount(0);
        await expect(main(page)).not.toContainText("Former member");
      };

      await page.goto(`/events/${joined}`);
      await expect(listed(page, staysName)).toBeVisible();
      await expectGone();
      await page.goto(`/events/${cancelled}`);
      await expect(shows(page, "No sign-ups.")).toBeVisible();
      await expectGone();
      await page.goto(`/events/${full}`);
      await expect(listed(page, staysName)).toBeVisible();
      await expect(shows(page, "1 of 1 signed up")).toBeVisible();
      await expect(main(page).getByText(/\d+ waiting/)).toHaveCount(0);
      await expectGone();
      await page.goto(`/events/${joined}/carpools`);
      await expect(shows(page, staysName)).toBeVisible();
      await expectGone();
    }
    await shot(onlooker.page, testInfo, "deleted-off-upcoming-carpools");
  } finally {
    await onlooker.context.close();
    await organiser.context.close();
  }
});

test("Confirm a deleted account reads as Former member for organiser on its upcoming event and comes off as chair, while its past event still names it as organiser and chair", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const goes = await makeMember({ lastName: `Runner${t}`, signIn: true });
  const other = await makeMember({ lastName: `Cochair${t}` });
  const goesName = `Pat Runner${t}`;
  const run = async (title: string, day: string, chairIds: string[]) => {
    const actor = { memberId: await execMemberId() };
    const requirement = await createRequirement(getDb(), actor, {
      name: `Service ${tag()}`,
      kind: "hours",
    });
    if (!requirement.ok) throw new Error(JSON.stringify(requirement));
    const made = await createEvent(getDb(), actor, {
      title,
      starts: `${day}T14:00`,
      ends: `${day}T16:00`,
      organiserId: goes.id,
      chairIds,
      attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    return made.data.id as string;
  };
  const upcomingTitle = `Still on ${t}`;
  const upcoming = await run(upcomingTitle, "2030-04-13", [goes.id, other.id]);
  // Long over, so it has ended whenever the suite runs.
  const past = await run(`Been and gone ${t}`, "2020-03-09", [goes.id]);
  const line = (text: string) =>
    main(page).getByText(text, { exact: true }).filter({ visible: true });

  // The seeded executive board member can edit both.
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${upcoming}`);
  await expect(line(`Organiser ${goesName}`).first()).toBeVisible();

  await deleteAccountByOfficer(goes.id);

  const expectNameNowhere = async () => {
    await expect(page.locator("body")).not.toContainText(`Runner${t}`);
    expect(await page.content()).not.toContain(`Runner${t}`);
  };
  await page.goto(`/events/${upcoming}`);
  await expect(line("Organiser Former member").first()).toBeVisible();
  await expect(line(`Event chair Pat Cochair${t}`).first()).toBeVisible();
  await expectNameNowhere();
  await shot(page, testInfo, "deleted-organiser-upcoming-event");

  await page.goto(`/events/${upcoming}/edit`);
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    upcomingTitle,
  );
  await expectNameNowhere();

  await page.goto(`/events/${past}`);
  await expect(line(`Organiser ${goesName}`).first()).toBeVisible();
  await expect(line(`Event chair ${goesName}`).first()).toBeVisible();
  await shot(page, testInfo, "deleted-organiser-past-event");
});

/** An event of 2018 that's closed and approved, attended by these members. */
async function attendedEvent(t: string, day: string, attendees: string[]) {
  const db = getDb();
  const requirement = await createRequirement(
    db,
    { memberId: await execId() },
    { name: `Service ${t}`, kind: "hours" },
  );
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const startsAt = new Date(`${day}T19:00:00Z`);
  const [event] = await db
    .insert(events)
    .values({
      title: `Long ago ${t}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60_000),
      closedAt: startsAt,
      closeApprovedAt: startsAt,
    })
    .returning({ id: events.id });
  const eventId = event!.id;
  await db.insert(eventCredits).values({
    eventId,
    kind: "attending",
    position: 0,
    requirementId: requirement.data.id as string,
    amount: 60,
  });
  for (const memberId of attendees) {
    await db.insert(eventSignUps).values({ eventId, memberId });
    await db
      .insert(eventAttendanceDecisions)
      .values({ eventId, memberId, decision: "approved" });
  }
}

/** Every link on the page that leads to this member's profile. */
const profileLinks = (page: Page, memberId: string) =>
  page.locator(`a[href="/members/${memberId}"]`);

test("Confirm a deleted account's name is plain text on the attendance report, the audit log and their Money account, while another member's name still links", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const goes = await makeMember({ lastName: `Unlinked${t}`, signIn: true });
  const stays = await makeMember({ lastName: `Linked${t}`, signIn: true });
  const goesName = `Pat Unlinked${t}`;
  const staysName = `Pat Linked${t}`;
  const reporter = await memberWith(`Reports${t}`, "view-reports");
  const auditor = await memberWith(`Auditor${t}`, "see-the-audit-log");
  const treasurer = await memberWith(`Purse${t}`, "manage-dues-and-fees");
  const day = "2018-05-07";
  await attendedEvent(t, day, [goes.id, stays.id]);
  const eraser = await deleteAccountByOfficer(goes.id);
  // An entry about someone still here, by the same officer.
  await getDb()
    .insert(auditLog)
    .values({
      at: new Date(),
      actorMemberId: eraser,
      action: "members.save-profile-answers",
      summary: `Changed a profile ${t}`,
      recordType: "member",
      recordId: stays.id,
      recordName: staysName,
    });
  const named = (page: Page, name: string) =>
    main(page).getByText(name).filter({ visible: true }).first();

  const report = await asViewer(browser, testInfo, reporter.email);
  const audit = await asViewer(browser, testInfo, auditor.email);
  const money = await asViewer(browser, testInfo, treasurer.email);
  try {
    await report.page.goto(`/reports/attendance?from=${day}&to=${day}`);
    await expect(named(report.page, goesName)).toBeVisible();
    await expect(profileLinks(report.page, stays.id).first()).toBeVisible();
    await expect(profileLinks(report.page, goes.id)).toHaveCount(0);
    await shot(report.page, testInfo, "deleted-name-on-attendance");

    // Narrowed to what that officer did: the deletion and the entry above.
    await audit.page.goto(`/admin/audit?person=${eraser}`);
    // The row says Deleted, with the record's name as plain text; the link
    // to a record is only in the entry.
    const entryRow = (name: string) =>
      main(audit.page)
        .getByRole(isPhone(audit.page) ? "listitem" : "row")
        .filter({ hasText: name })
        .first();
    await expect(entryRow(goesName)).toContainText("Deleted");
    await expect(named(audit.page, goesName)).toBeVisible();
    await expect(profileLinks(audit.page, goes.id)).toHaveCount(0);
    await click(entryRow(goesName));
    await expect(profileLinks(audit.page, goes.id)).toHaveCount(0);
    await audit.page.keyboard.press("Escape");
    await click(entryRow(staysName));
    await expect(profileLinks(audit.page, stays.id).first()).toBeVisible();
    await shot(audit.page, testInfo, "deleted-name-in-audit-log");

    // One account each, so the member still here is the comparison.
    await money.page.goto(`/money/members/${stays.id}`);
    await expect(
      main(money.page).getByRole("link", { name: "View profile" }),
    ).toBeVisible();
    await money.page.goto(`/money/members/${goes.id}`);
    await expect(
      money.page.getByRole("heading", { name: goesName, level: 1 }),
    ).toBeVisible();
    // Nothing new can be charged to a deleted account.
    await expect(
      main(money.page).getByRole("button", { name: "Add fee" }),
    ).toHaveCount(0);
    await expect(
      money.page.getByRole("link", { name: "View profile" }),
    ).toHaveCount(0);
    await expect(profileLinks(money.page, goes.id)).toHaveCount(0);
    await shot(money.page, testInfo, "deleted-name-on-money-account");
  } finally {
    await report.context.close();
    await audit.context.close();
    await money.context.close();
  }
});

test("Confirm the Close event page names a deleted account without offering View profile, which another member's row still does", async ({
  context,
  page,
}, testInfo) => {
  const organiser = await memberWith(`Organiser${tag()}`);
  const event = await endedEvent(organiser.id);
  await deleteAccountByOfficer(event.approve.id);
  const viewProfile = page.getByRole("menuitem", { name: "View profile" });
  const more = (name: string) =>
    personRow(page, name).getByRole("button", { name: "More actions" });

  await signIn(context, organiser.email);
  await page.goto(`/events/${event.id}/close`);
  await expect(personRow(page, event.approve.name)).toBeVisible();
  await click(more(event.reject.name));
  await expect(viewProfile).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewProfile).toHaveCount(0);

  // A row with nothing left to offer has no menu at all.
  if (await more(event.approve.name).count()) {
    await click(more(event.approve.name));
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(viewProfile).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  await expect(profileLinks(page, event.approve.id)).toHaveCount(0);
  await shot(page, testInfo, "deleted-name-on-close-event");
});

test("Confirm a rider's page for an event that has ended says they're riding with Former member once the driver's account is deleted, as the Carpools page does", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const driver = await makeMember({ lastName: `Wheels${t}` });
  const rider = await makeMember({ lastName: `Seated${t}`, signIn: true });
  const driverName = `Pat Wheels${t}`;
  const db = getDb();
  const eventId = await upcomingEvent(`Drove there ${t}`);
  for (const who of [driver, rider]) {
    await done(() => signUpForEvent(db, { memberId: who.id }, { id: eventId }));
  }
  await done(() =>
    offerToDrive(db, { memberId: driver.id }, { eventId, seats: 3 }),
  );
  await done(() =>
    takeSeat(db, { memberId: rider.id }, { eventId, driverId: driver.id }),
  );
  // Seats are taken before an event, so it's moved into the past afterwards.
  await db
    .update(events)
    .set({
      startsAt: new Date("2020-03-02T22:00:00Z"),
      endsAt: new Date("2020-03-03T00:00:00Z"),
    })
    .where(eq(events.id, eventId));
  // The Carpools line alone: the sign-up list beside it is a record of the
  // chapter's, where the driver's name stays.
  const carpoolsLine = main(page)
    .getByRole("link", { name: /^Carpools/ })
    .filter({ visible: true });

  await signIn(context, rider.email);
  await page.goto(`/events/${eventId}`);
  await expect(carpoolsLine).toContainText(`You're riding with ${driverName}`);

  await deleteAccountByOfficer(driver.id);

  await page.goto(`/events/${eventId}`);
  await expect(carpoolsLine).toContainText("You're riding with Former member");
  await expect(carpoolsLine).not.toContainText(`Wheels${t}`);
  await shot(page, testInfo, "deleted-driver-on-event-page");

  await page.goto(`/events/${eventId}/carpools`);
  await expect(
    main(page).getByRole("heading", { name: "Former member's car" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(`Wheels${t}`);
  await shot(page, testInfo, "deleted-driver-on-carpools");
});

test("Confirm deleting the chapter's only admin opens the refusal dialog instead of the confirmation, with a Role assignments link and Close", async ({
  context,
  page,
}, testInfo) => {
  const lock: PoolClient = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMIN_LOCK]);
  try {
    const t = tag();
    const officer = await makeDeleter(t);
    const [admin] = await getDb()
      .select({ id: members.id })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(accounts.email, SEEDED.admin));
    await signIn(context, officer.email);
    await page.goto(profile(admin!.id));
    const d = await openDeleteDialog(page);
    await expect(
      d.getByRole("heading", { name: "Riley Nguyen can't be deleted" }),
    ).toBeVisible();
    await expect(
      d.getByText(
        "They're the chapter's only admin, and someone has to be able to change permissions. Make another member an admin in Role assignments first.",
      ),
    ).toBeVisible();
    await expect(
      d.getByRole("link", { name: "Role assignments" }),
    ).toBeVisible();
    await expectUnderlined(
      page,
      d.getByRole("link", { name: "Role assignments" }),
    );
    await expect(d.getByLabel(/^Type .* to confirm$/)).toHaveCount(0);
    await expect(
      d.getByRole("button", { name: "Delete account", exact: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "last-admin-delete");
    await click(d.getByRole("button", { name: "Close" }));
    await expect(d).toBeHidden();
  } finally {
    await lock.query("select pg_advisory_unlock($1)", [ADMIN_LOCK]);
    lock.release();
  }
});

test("Confirm an officer who may only remove members sees Remove from chapter but no Delete account", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember({ lastName: `Rem${t}`, signIn: true });
  await grantOnly(officer.id, "remove-members");
  await grantRoster(officer.id);
  const target = await makeMember({ lastName: `Safe${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreButton(page));
  await expect(
    page.getByRole("menuitem", { name: "Remove from chapter…" }),
  ).toBeVisible();
  await expect(deleteItem(page)).toHaveCount(0);
});

test("Confirm an officer without any member permission sees no Delete account entry", async ({
  context,
  page,
}) => {
  const t = tag();
  const roster = await makeMember({ lastName: `Rost${t}`, signIn: true });
  await grantRoster(roster.id);
  const target = await makeMember({ lastName: `Plain${t}`, signIn: true });
  await signIn(context, roster.email);
  await page.goto(profile(target.id));
  await expect(page.getByRole("heading", { name: /Plain/ })).toBeVisible();
  if (await moreButton(page).count()) await click(moreButton(page));
  await expect(deleteItem(page)).toHaveCount(0);
});

/** A form task whose member typed an answer, uploaded a file and sent both. */
async function sentAnswers() {
  const a = await newAudience("Answerer");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: [
      { kind: "short", label: "Emergency contact", required: true },
      { kind: "file", label: "Transcript", required: true },
    ],
    title: `Paperwork ${a.t}`,
  });
  const typed = `Call Aunt ${a.t}`;
  const fileName = `transcript-${a.t}.pdf`;
  const file = await seedFile(a.t, "task-upload", {
    belongsToType: "task-submission",
    belongsToId: `${task.id}:${a.member.id}`,
    uploadedBy: a.member.id,
    contentType: "application/pdf",
  });
  const fileQuestion = task.questions.find((q) => q.label === "Transcript")!;
  await sendAnswers(task.id, a.member, {
    ...byId(task.questions, { "Emergency contact": typed }),
    [fileQuestion.id]: { fileId: file.id, name: fileName },
  });
  const path = `/tasks/${task.id}/members/${a.member.id}`;
  /** Takes the upload records away again, which every Stored files test sees. */
  const tidy = () =>
    getDb().$client.query(
      "delete from stored_files where belongs_to_type = 'task-submission' and belongs_to_id like $1",
      [`${task.id}:%`],
    );
  return { a, officer, task, typed, fileName, path, tidy };
}

test("Confirm after an account is deleted, its approved answers page is headed Former member, still says who approved, says the answers were deleted, and shows neither the typed answer nor the file, with no way to reopen or approve", async ({
  context,
  page,
}, testInfo) => {
  const s = await sentAnswers();
  try {
    const { approveSubmission } = await import("../../server/actions/tasks.ts");
    const approved = await withSwitches(() =>
      approveSubmission(
        getDb(),
        { memberId: s.officer.id },
        { taskId: s.task.id, memberId: s.a.member.id },
      ),
    );
    expect(approved.ok, JSON.stringify(approved)).toBe(true);

    // Someone other than the approver, who would read "by you".
    const viewer = await makeOfficer();
    await signIn(context, viewer.email);
    await page.goto(s.path);
    await expect(main(page).getByText(s.typed)).toBeVisible();
    await expect(main(page).getByText(s.fileName)).toBeVisible();

    await deleteAccountByOfficer(s.a.member.id);
    await page.goto(s.path);

    await expect(
      page.getByRole("heading", {
        name: "Former member",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(s.a.member.lastName);
    await expect(
      main(page).getByText("Approved", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      main(page).getByText(new RegExp(`by Olive ${s.officer.lastName}`)),
    ).toBeVisible();
    await expect(
      main(page).getByText("Their answers were deleted with their account."),
    ).toBeVisible();
    await expect(page.getByText(s.typed)).toHaveCount(0);
    await expect(page.getByText(s.fileName)).toHaveCount(0);
    await expect(control(page, /^Reopen/)).toHaveCount(0);
    await expect(control(page, /^Approve/)).toHaveCount(0);
    await shot(page, testInfo, "deleted-account-approved-answers");
  } finally {
    await s.tidy();
  }
});

test("Confirm after an account is deleted, the page for answers it sent that were never approved answers not found", async ({
  context,
  page,
}) => {
  const s = await sentAnswers();
  try {
    await signIn(context, s.officer.email);
    await page.goto(s.path);
    await expect(main(page).getByText(s.typed)).toBeVisible();

    await deleteAccountByOfficer(s.a.member.id);
    await page.goto(s.path);

    await expect(
      page.getByRole("heading", { name: "This is no longer available" }),
    ).toBeVisible();
    await expect(page.getByText(s.typed)).toHaveCount(0);
    await expect(page.getByText(s.fileName)).toHaveCount(0);
  } finally {
    await s.tidy();
  }
});

test("Confirm after an account is deleted, a report it shared stays listed as shared by Former member, and its private report is gone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const owner = await makeMember({ lastName: `Reporter${t}`, signIn: true });
  await grantOnly(owner.id, "view-reports");
  const viewer = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await grantOnly(viewer.id, "view-reports");
  const shared = `Shared list ${t}`;
  await savedReport(owner, { name: shared, search: t, shared: true });
  const privateId = await savedReport(owner, {
    name: `Private list ${t}`,
    search: t,
  });

  await deleteAccountByOfficer(owner.id);

  await signIn(context, viewer.email);
  await page.goto("/reports/custom");
  const row = main(page).getByRole("listitem").filter({ hasText: shared });
  await expect(row).toContainText("Shared by Former member");
  await expect(page.getByText(`Pat Reporter${t}`)).toHaveCount(0);
  await shot(page, testInfo, "deleted-account-shared-report");
  expect(
    await getDb()
      .select({ id: savedReports.id })
      .from(savedReports)
      .where(eq(savedReports.id, privateId)),
  ).toEqual([]);
});

/** A page of its own for someone signed in, at this run's screen width. */
async function asViewer(browser: Browser, testInfo: TestInfo, email: string) {
  const context = await browser.newContext(testInfo.project.use);
  await signIn(context, email);
  return { context, page: await context.newPage() };
}

test("Confirm a calendar only a deleted account could see stays private: an ordinary member sees neither it nor its events, and Settings lists it as Not set", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const t = tag();
  const only = await makeMember({ lastName: `Solo${t}`, signIn: true });
  const ordinary = await makeMember({ lastName: `Ordinary${t}`, signIn: true });
  const manager = await makeMember({ lastName: `Manager${t}`, signIn: true });
  await grantOnly(manager.id, "manage-calendars");
  const hidden = await seedCalendar({ only: [only.id] });
  // One everyone sees, to show the ordinary member's filter has loaded.
  const open = await seedCalendar();
  try {
    const event = await seedEvent(hidden);
    await deleteAccountByOfficer(only.id);

    const other = await asViewer(browser, testInfo, ordinary.email);
    try {
      await other.page.goto("/events?view=list");
      const filter = await openFilter(other.page);
      await expect(
        filter.getByRole("checkbox", { name: new RegExp(open.name) }),
      ).toBeVisible();
      await expect(
        filter.getByRole("checkbox", { name: new RegExp(hidden.name) }),
      ).toHaveCount(0);
      const res = await other.page.goto(`/events/${event.id}`);
      expect(res?.status()).toBe(404);
      await expect(other.page.getByText(event.title)).toHaveCount(0);
    } finally {
      await other.context.close();
    }

    await signIn(context, manager.email);
    await page.goto("/settings/chapter/calendars");
    const row = main(page)
      .getByRole("listitem")
      .filter({ hasText: hidden.name });
    await expect(row).toContainText("Not set");
    await expect(row).not.toContainText("Former member");
    await expect(row).not.toContainText("Everyone in the chapter");
    await expect(page.getByText(`Pat Solo${t}`)).toHaveCount(0);
    await shot(page, testInfo, "deleted-account-private-calendar");
  } finally {
    await removeCalendar(hidden.id);
    await removeCalendar(open.id);
  }
});

test("Confirm a calendar that a group and a deleted account could see is listed with just the group", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const gone = await makeMember({ lastName: `Paired${t}`, signIn: true });
  const manager = await makeMember({ lastName: `Keeper${t}`, signIn: true });
  await grantOnly(manager.id, "manage-calendars");
  const [group] = await getDb()
    .insert(groups)
    .values({ name: `Crew ${t}` })
    .returning({ id: groups.id });
  const calendar = await seedCalendar({ only: [gone.id] });
  try {
    await getDb()
      .insert(calendarAudiences)
      .values({ calendarId: calendar.id, groupId: group!.id });
    await deleteAccountByOfficer(gone.id);

    await signIn(context, manager.email);
    await page.goto("/settings/chapter/calendars");
    const row = main(page)
      .getByRole("listitem")
      .filter({ hasText: calendar.name });
    await expect(row).toContainText(`Crew ${t}`);
    await expect(row).not.toContainText("Former member");
    await expect(row).not.toContainText("Everyone in the chapter");
    await expect(page.getByText(`Pat Paired${t}`)).toHaveCount(0);
    await shot(page, testInfo, "deleted-account-group-calendar");
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm a deleted account's money page can still record a payment and lower dues, with no Add fee and no Reset", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Deleted dues type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const goes = await makeMember({ lastName: `Owing${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await arrangeFee(treasurer, {
    name: `Formal ${t}`,
    amount: "15.00",
    memberIds: [goes.id],
  });
  const { changeDues } = await import("../../server/actions/dues.ts");
  const changed = await changeDues(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: goes.id,
      termId: THIS_TERM,
      amount: "45.00",
      note: "Request form",
    },
  );
  expect(changed.ok, JSON.stringify(changed)).toBe(true);
  await deleteAccountByOfficer(goes.id);

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${goes.id}`);
  await expect(
    page.getByRole("button", { name: "Record payment" }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Change dues…" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add fee" })).toHaveCount(0);

  const row = main(page)
    .getByText("Dues changed", { exact: true })
    .locator("xpath=ancestor::li[1]");
  await click(row.getByRole("button").first());
  await expect(
    page.getByRole("menuitem", { name: "Change dues again…" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Reset to/ })).toHaveCount(0);
  await shot(page, testInfo, "deleted account money page");
  // The page behind an open menu is hidden, so it closes before the test ends.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("Confirm a removed member's money page still offers Add fee, since they can be restored", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const removed = await makeRemoved(`Kept${t}`, treasurer.id);

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${removed.id}`);
  await expect(
    main(page).getByRole("button", { name: "Add fee" }),
  ).toBeVisible();
  await shot(page, testInfo, "removed member money page");
});
