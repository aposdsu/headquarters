import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  accounts,
  events,
  eventSignUps,
  groups,
  members,
  notifications,
  outbox,
  positions,
} from "../../server/db/schema.ts";
import { seedAccountTypes } from "../../server/db/seed.ts";
import { offerToDrive, takeSeat } from "../../server/actions/carpools.ts";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { removeMember } from "../../server/actions/members.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createTask } from "../../server/actions/tasks.ts";
import { joinWaitlist } from "../../server/actions/waitlist.ts";
import { now } from "../../server/clock.ts";
import { canSeeEvent, getEvent } from "../../server/events.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import { listOwnTasks } from "../../server/tasks.ts";
import { removeCalendar, seedCalendar } from "./calendar-sharing-helpers";
import { arrangeDues } from "./dues-helpers";
import { execMemberId, makeAudienceEvent } from "./events-helpers";
import { grantOnly } from "./invitations-helpers";
import {
  THIS_TERM,
  givePosition,
  grantRoster,
  main,
  makeAccountType,
  makeMember,
  openTab,
  tag,
} from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Removing a member from the chapter and restoring them, screens: the "..."
// menu on a member's profile, the "What changes" confirmation, the refusal for
// the chapter's only admin, a removed member's profile and the Removed tab.
// The actions' rules (who may, history, the last-admin check, the audit
// entries) are in remove-members.test.ts; the switched-off server is in
// remove-members.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer and member and looks only at them. The one
// that opens the seeded admin's menu holds the same database lock as the
// Admins tab tests, so nobody adds an admin while it expects only one.
//
// Assumed markup (the tests find things by role and visible text): the "..."
// button on /members/<id> is named "More for <name>" (or "More actions"), and
// its menu item is "Remove from chapter..."; the Removed tab is on /members.

needsDatabase();

const ADMIN_LOCK = 40_000_078;
const SIGN_IN_HEADING = "Sign in to APO App";

/** An officer who may remove members and sees full names. */
async function makeRemover(t: string) {
  const officer = await makeMember({ lastName: `Remover${t}`, signIn: true });
  await grantOnly(officer.id, "remove-members");
  await grantRoster(officer.id);
  return officer;
}

const profile = (id: string) => `/members/${id}`;
const moreButton = (page: Page) =>
  page.getByRole("button", { name: /^More (actions|for )/ });
const removeItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Remove from chapter…" });
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function openRemoveDialog(page: Page) {
  await click(moreButton(page));
  await click(removeItem(page));
  const d = dialog(page);
  await expect(d).toBeVisible();
  return d;
}

/** Whether the member's own browser can still reach Home with the session it had. */
async function memberStaysSignedIn(
  browser: import("@playwright/test").Browser,
  baseURL: string | undefined,
  email: string,
) {
  const ctx = await browser.newContext({ baseURL });
  try {
    await signIn(ctx, email);
    const p = await ctx.newPage();
    await p.goto("/");
    return { ctx, page: p };
  } catch (e) {
    await ctx.close();
    throw e;
  }
}

test("Confirm an officer removes a member from the More menu on their profile: the dialog shows what changes, Remove from chapter shows the toast, and the member is signed out and moves to the Removed tab", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Okafor${t}`, signIn: true });
  await givePosition(target.id, `Historian ${t}`);
  const name = `Pat Okafor${t}`;

  // The member is signed in on their own browser first.
  const mine = await memberStaysSignedIn(browser, baseURL, target.email);
  await expect(
    mine.page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toHaveCount(0);

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await expect(
    d.getByRole("heading", { name: `Remove ${name} from the chapter?` }),
  ).toBeVisible();
  await expect(
    d.getByText(
      "They're signed out and can't sign in. Their history and their place in the family tree stay, and you can restore them later.",
    ),
  ).toBeVisible();
  await expect(d.getByText("What changes")).toBeVisible();
  await expect(d.getByText("Leaves 1 position")).toBeVisible();
  await expect(d.getByText(`Historian ${t}`)).toBeVisible();
  await expect(d.getByRole("button", { name: "Cancel" })).toBeVisible();
  await shot(page, testInfo, "remove-confirmation");

  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(`Removed. ${name} can't sign in.`)).toBeVisible();
  await expect(d).toBeHidden();
  await shot(page, testInfo, "remove-done");

  // Their browser is signed out.
  await mine.page.goto("/");
  await expect(
    mine.page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toBeVisible();
  await mine.ctx.close();

  // They are on the Removed tab, with who removed them.
  await page.goto("/members/manage");
  await openTab(page, /^Removed/);
  const m = main(page);
  const entry = m
    .getByRole("row", { name: new RegExp(name) })
    .or(m.getByRole("listitem").filter({ hasText: name }))
    .first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Pat Remover");
  await expect(entry.getByRole("button", { name: "Restore…" })).toBeVisible();
  await shot(page, testInfo, "removed-tab");
});

test("Confirm a member with no positions, sign-ups or tasks sees one muted row in the dialog, and Cancel closes it and changes nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Plain${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await expect(
    d.getByText("No positions, upcoming sign-ups or open tasks."),
  ).toBeVisible();
  await click(d.getByRole("button", { name: "Cancel" }));
  await expect(d).toBeHidden();
  await expect(page.getByText(/Removed\. /)).toHaveCount(0);
  await expect(moreButton(page)).toBeVisible();
});

/**
 * What HQ keeps of having shared a calendar with an address: a request already
 * carried out, so nothing is left to send to Google.
 */
async function recordShare(calendarId: string, email: string) {
  await getDb()
    .insert(outbox)
    .values({
      key: `e2e-remove-share-${calendarId}`,
      kind: "calendar-share",
      payload: { calendarId, email, number: 1 },
      doneAt: new Date(),
    });
}

test("Confirm the Remove dialog says a member loses the Google calendars HQ shared with them, and that someone has to share them again if they're restored", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Shared${t}`, signIn: true });
  const calendar = await seedCalendar();
  try {
    await recordShare(calendar.id, target.email);
    await signIn(context, officer.email);
    await page.goto(profile(target.id));
    const d = await openRemoveDialog(page);
    await expect(
      d.getByText("Loses the Google calendars shared with them"),
    ).toBeVisible();
    await expect(
      d.getByText("If they're restored, someone has to share them again."),
    ).toBeVisible();
    await shot(page, testInfo, "remove-stops-calendar-sharing");
    await click(d.getByRole("button", { name: "Cancel" }));
    await expect(d).toBeHidden();
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm the Remove dialog says an email that is also a position's account keeps its Google calendars, and not that the member loses them, and the Delete account dialog says the same, before and after they are removed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  await grantOnly(officer.id, "delete-an-account");
  const target = await makeMember({ lastName: `Kept${t}`, signIn: true });
  const [group] = await getDb()
    .insert(groups)
    .values({ name: `Mailbox crew ${t}` })
    .returning({ id: groups.id });
  const position = `Mailbox keeper ${t}`;
  await getDb()
    .insert(positions)
    .values({ groupId: group!.id, name: position, accountEmail: target.email });
  const calendar = await seedCalendar();
  try {
    await recordShare(calendar.id, target.email);
    await signIn(context, officer.email);
    await page.goto(profile(target.id));
    const d = await openRemoveDialog(page);
    const keeps = "An email of theirs keeps its Google calendars";
    // HQ doesn't go back to it afterwards, so each dialog says to change it first.
    const change = `It's also ${position}'s account. If that should change, change it on that position's page`;
    const why = `${change} before you remove them.`;
    const beforeDeleting = `${change} before you delete their account.`;
    await expect(d.getByText(keeps)).toBeVisible();
    await expect(d.getByText(why)).toBeVisible();
    await expect(
      d.getByText("Loses the Google calendars shared with them"),
    ).toHaveCount(0);
    await shot(page, testInfo, "remove-keeps-shared-calendars");
    await click(d.getByRole("button", { name: "Cancel" }));
    await expect(d).toBeHidden();

    await click(moreButton(page));
    await click(page.getByRole("menuitem", { name: "Delete account…" }));
    const deletion = dialog(page);
    await expect(deletion.getByText(keeps)).toBeVisible();
    await expect(deletion.getByText(beforeDeleting)).toBeVisible();
    await shot(page, testInfo, "delete-keeps-shared-calendars");
    await click(deletion.getByRole("button", { name: "Cancel" }));
    await expect(deletion).toBeHidden();

    await getDb()
      .update(members)
      .set({ removedAt: new Date(), removedByMemberId: officer.id })
      .where(eq(members.id, target.id));
    await page.goto(profile(target.id));
    await click(moreButton(page));
    await click(page.getByRole("menuitem", { name: "Delete account…" }));
    await expect(deletion.getByText(keeps)).toBeVisible();
    await expect(deletion.getByText(beforeDeleting)).toBeVisible();
    await shot(page, testInfo, "delete-removed-keeps-shared-calendars");
    await click(deletion.getByRole("button", { name: "Cancel" }));
    await expect(deletion).toBeHidden();
  } finally {
    await removeCalendar(calendar.id);
  }
});

test("Confirm an officer sees a removed member's profile with a Removed label, the removed note and Restore, and no Edit profile or More menu", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Gone${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(/Removed\. Pat Gone/)).toBeVisible();

  await page.goto(profile(target.id));
  await expect(
    page.getByRole("heading", { name: new RegExp(`Pat Gone${t}`) }),
  ).toBeVisible();
  await expect(
    page.getByText("Removed", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(/Removed from the chapter .* by Pat Remover/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore…" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit profile" })).toHaveCount(0);
  await expect(moreButton(page)).toHaveCount(0);
  await shot(page, testInfo, "removed-profile");
});

test("Confirm another member can't open a removed member's profile", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Hidden${t}`, signIn: true });
  const viewer = await makeMember({ lastName: `Viewer${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(/Removed\. Pat Hidden/)).toBeVisible();

  await context.clearCookies();
  await signIn(context, viewer.email);
  await page.goto(profile(target.id));
  await expect(
    page.getByRole("heading", { name: new RegExp(`Pat Hidden${t}`) }),
  ).toHaveCount(0);
});

test("Confirm an officer restores a removed member from the Removed tab after a confirmation, sees the toast, and the member can sign in again", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Back${t}`, signIn: true });
  const name = `Pat Back${t}`;
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(`Removed. ${name} can't sign in.`)).toBeVisible();

  await page.goto("/members/manage");
  await openTab(page, /^Removed/);
  const row = main(page)
    .getByRole("row", { name: new RegExp(name) })
    .or(main(page).getByRole("listitem").filter({ hasText: name }))
    .first();
  await click(row.getByRole("button", { name: "Restore…" }));
  const r = dialog(page);
  await expect(
    r.getByRole("heading", { name: `Restore ${name}?` }),
  ).toBeVisible();
  await expect(
    r.getByText(
      `They can sign in again. Their old positions, ${switchOn("calendar-sharing") ? "sign-ups, tasks and shared Google calendars" : "sign-ups and tasks"} don't come back.`,
    ),
  ).toBeVisible();
  await expect(r.getByRole("combobox", { name: /^Status/ })).toHaveCount(0);
  await shot(page, testInfo, "restore-confirmation");
  await click(r.getByRole("button", { name: "Restore", exact: true }));
  await expect(
    page.getByText(`Restored. ${name} can sign in again.`),
  ).toBeVisible();

  const mine = await memberStaysSignedIn(browser, baseURL, target.email);
  await expect(
    mine.page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toHaveCount(0);
  await expect(mine.page.getByRole("heading", { name: "Home" })).toBeVisible({
    timeout: 20_000,
  });
  await mine.ctx.close();
});

test("Confirm a removed member's profile has Restore for an officer with the permission", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Again${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(/Removed\. Pat Again/)).toBeVisible();
  await page.goto(profile(target.id));
  await click(page.getByRole("button", { name: "Restore…" }));
  await click(
    dialog(page).getByRole("button", { name: "Restore", exact: true }),
  );
  await expect(
    page.getByText(/Restored\. Pat Again.* can sign in again\./),
  ).toBeVisible();
  await page.goto(profile(target.id));
  await expect(page.getByRole("link", { name: "Edit profile" })).toBeVisible();
  await expect(moreButton(page)).toBeVisible();
});

/**
 * Removes a member as this officer and opens "Restore…" for them, on their
 * profile or on the Removed tab. Their status is one of the test's own, deleted
 * since unless `deleted` is false.
 */
async function openRestore(
  page: Page,
  officerEmail: string,
  t: string,
  { from = "profile", deleted = true } = {},
) {
  const status = `Gone status ${t}`;
  // One made already deleted is never listed by another spec.
  const [type] = await getDb()
    .insert(accountTypes)
    .values({ name: status, deletedAt: deleted ? new Date() : null })
    .returning({ id: accountTypes.id });
  const target = await makeMember({
    lastName: `Lapsed${t}`,
    signIn: true,
    typeId: type!.id,
  });
  const name = `Pat Lapsed${t}`;
  await signIn(page.context(), officerEmail);
  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(`Removed. ${name} can't sign in.`)).toBeVisible();

  if (from === "profile") {
    await page.goto(profile(target.id));
    await click(page.getByRole("button", { name: "Restore…" }));
  } else {
    await page.goto("/members/manage");
    await openTab(page, /^Removed/);
    const row = main(page)
      .getByRole("row", { name: new RegExp(name) })
      .or(main(page).getByRole("listitem").filter({ hasText: name }))
      .first();
    await click(row.getByRole("button", { name: "Restore…" }));
  }
  const r = dialog(page);
  await expect(r).toBeVisible();
  return {
    status,
    typeId: type!.id,
    target,
    name,
    dialog: r,
    restore: r.getByRole("button", { name: "Restore", exact: true }),
    select: r.getByRole("combobox", { name: /^Status/ }),
  };
}

const stillRemoved = async (memberId: string) =>
  (
    await getDb().$client.query(
      "select 1 from members where id = $1 and removed_at is not null",
      [memberId],
    )
  ).rows.length === 1;

const deleteStatus = (typeId: string) =>
  getDb().$client.query(
    "update account_types set deleted_at = now() where id = $1",
    [typeId],
  );

/** A remover who may also choose a status for someone coming back. */
async function makeStatusRemover(t: string) {
  const officer = await makeRemover(t);
  await grantOnly(officer.id, "change-a-members-status");
  return officer;
}

const thisTermStatus = async (memberId: string) =>
  (
    await getDb().$client.query(
      "select account_type_id from member_account_types where member_id = $1 and term_id = $2",
      [memberId, THIS_TERM],
    )
  ).rows;

/** Someone else restores them while the dialog is open. */
const restoredElsewhere = (memberId: string) =>
  getDb().$client.query(
    "update members set removed_at = null, removed_by_member_id = null where id = $1",
    [memberId],
  );

for (const [from, where] of [
  ["profile", "their profile"],
  ["tab", "the Removed tab"],
] as const) {
  test(`Confirm restoring someone whose status was deleted, from ${where}, asks for another status as soon as the dialog opens`, async ({
    page,
  }, testInfo) => {
    const t = tag();
    const officer = await makeStatusRemover(t);
    const lapsed = await openRestore(page, officer.email, t, { from });
    const { select, restore, name } = lapsed;
    await expect(
      lapsed.dialog.getByRole("heading", { name: `Restore ${name}?` }),
    ).toBeVisible();
    await expect(select).toBeVisible();
    await expect(select.locator("option").first()).toHaveText(
      "Choose a status",
    );
    await expect(
      select.locator("option", { hasText: "Active" }),
    ).not.toHaveCount(0);
    await expect(
      select.locator("option", { hasText: lapsed.status }),
    ).toHaveCount(0);
    await expect(
      lapsed.dialog.getByText(`Theirs, ${lapsed.status}, was deleted.`),
    ).toBeVisible();
    await shot(page, testInfo, `restore-choose-status-${from}`);

    await click(restore);
    await expect(
      lapsed.dialog.getByText("Choose a status.", { exact: true }),
    ).toBeVisible();
    expect(await stillRemoved(lapsed.target.id)).toBe(true);
    expect(await thisTermStatus(lapsed.target.id)).toEqual([
      { account_type_id: lapsed.typeId },
    ]);

    await select.selectOption({ label: "Active" });
    await click(restore);
    await expect(
      page.getByText(`Restored. ${name} can sign in again.`),
    ).toBeVisible();
    expect(await thisTermStatus(lapsed.target.id)).toEqual([
      { account_type_id: seedAccountTypes.active.id },
    ]);
  });
}

test("Confirm an officer who can't change a member's status is told someone else has to restore a person whose status was deleted, with only Close", async ({
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const lapsed = await openRestore(page, officer.email, t);
  const d = lapsed.dialog;
  await expect(
    d.getByRole("heading", { name: `${lapsed.name} can't be restored yet` }),
  ).toBeVisible();
  await expect(
    d.getByText(
      `Their status, ${lapsed.status}, was deleted, and you can't give them another. Ask an admin to restore them.`,
    ),
  ).toBeVisible();
  // No Restore, and no x: Close is the one button.
  await expect(d.getByRole("button")).toHaveCount(1);
  await expect(d.getByRole("button")).toHaveText("Close");
  await expect(lapsed.select).toHaveCount(0);
  await shot(page, testInfo, "restore-needs-status-permission");
  await click(d.getByRole("button", { name: "Close" }));
  await expect(d).toBeHidden();
  expect(await stillRemoved(lapsed.target.id)).toBe(true);
});

test("Confirm a status deleted while the Restore dialog is open turns it into the one that asks for another", async ({
  page,
}) => {
  const t = tag();
  const officer = await makeStatusRemover(t);
  const lapsed = await openRestore(page, officer.email, t, { deleted: false });
  // Their status is still there, so there is nothing to choose.
  await expect(lapsed.restore).toBeVisible();
  await expect(lapsed.select).toHaveCount(0);
  await deleteStatus(lapsed.typeId);
  await click(lapsed.restore);
  await expect(lapsed.select).toBeVisible();
  await expect(
    lapsed.dialog.getByText(`Theirs, ${lapsed.status}, was deleted.`),
  ).toBeVisible();
  expect(await stillRemoved(lapsed.target.id)).toBe(true);
});

for (const choose of [false, true]) {
  const what = choose
    ? "says so, that the chosen status wasn't saved and where to check it, until closed"
    : "says they had already been restored";
  test(`Confirm restoring someone restored in the meantime ${what}`, async ({
    page,
  }) => {
    const t = tag();
    const officer = await makeStatusRemover(t);
    // With nothing to choose, their status is still there.
    const lapsed = await openRestore(page, officer.email, t, {
      deleted: choose,
    });
    if (choose) await lapsed.select.selectOption({ label: "Active" });
    await restoredElsewhere(lapsed.target.id);
    await click(lapsed.restore);
    const said = page.getByText(
      choose
        ? `${lapsed.name} had already been restored, so the status you chose wasn't saved. Check theirs in Members.`
        : `${lapsed.name} had already been restored.`,
      { exact: true },
    );
    await expect(said).toBeVisible();
    await expect(lapsed.dialog).toBeHidden();
    // Nothing was done, so it has an info icon and no check.
    const toast = page.locator("[data-sonner-toast]").filter({ has: said });
    await expect(toast.locator("svg.lucide-info")).toBeVisible();
    await expect(
      toast.locator("svg.lucide-check, svg.lucide-circle-check"),
    ).toHaveCount(0);
    if (choose) {
      // Longer than a toast that goes by itself, with no pointer resting on it.
      await page.mouse.move(0, 0);
      await page.waitForTimeout(6_000);
      await expect(said).toBeVisible();
      await click(toast.getByRole("button", { name: "Dismiss" }));
      await expect(said).toBeHidden();
    }
    await expect(page.getByText(/Restored\. /)).toHaveCount(0);
    expect(await thisTermStatus(lapsed.target.id)).toEqual([
      { account_type_id: lapsed.typeId },
    ]);
    // A status made live for this test is taken out of the chapter's list.
    await deleteStatus(lapsed.typeId);
  });
}

test("Confirm removing the chapter's only admin opens the refusal dialog instead of the confirmation, with a Role assignments link and Close", async ({
  context,
  page,
}, testInfo) => {
  const lock: PoolClient = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMIN_LOCK]);
  try {
    const t = tag();
    const officer = await makeRemover(t);
    const [admin] = await getDb()
      .select({ id: members.id })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(accounts.email, SEEDED.admin));
    await signIn(context, officer.email);
    await page.goto(profile(admin!.id));
    const d = await openRemoveDialog(page);
    await expect(
      d.getByRole("heading", { name: "Riley Nguyen can't be removed" }),
    ).toBeVisible();
    await expect(
      d.getByText(
        "They're the chapter's only admin, and someone has to be able to change permissions. Make another member an admin in Role assignments first.",
      ),
    ).toBeVisible();
    await expect(
      d.getByRole("link", { name: "Role assignments" }),
    ).toBeVisible();
    await expect(
      d.getByRole("button", { name: "Remove from chapter" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "last-admin");
    await click(d.getByRole("button", { name: "Close" }));
    await expect(d).toBeHidden();
  } finally {
    await lock.query("select pg_advisory_unlock($1)", [ADMIN_LOCK]);
    lock.release();
  }
});

test("Confirm an officer without the permission sees no Remove from chapter and no Removed tab", async ({
  context,
  page,
}) => {
  const t = tag();
  const roster = await makeMember({ lastName: `Rost${t}`, signIn: true });
  await grantRoster(roster.id);
  const target = await makeMember({ lastName: `Keep${t}`, signIn: true });
  await signIn(context, roster.email);
  await page.goto(profile(target.id));
  await expect(page.getByRole("heading", { name: /Keep/ })).toBeVisible();
  if (await moreButton(page).count()) {
    await click(moreButton(page));
  }
  await expect(removeItem(page)).toHaveCount(0);
  await page.goto("/members/manage");
  await expect(page.getByRole("tab", { name: /^Removed/ })).toHaveCount(0);
});

/** An upcoming event everyone can see, with sign-ups open. */
async function makeUpcomingEvent(
  title: string,
  day: string,
  attendanceLimit?: number,
) {
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${tag()}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title,
    starts: `${day}T14:00`,
    ends: `${day}T16:00`,
    whoCanSee: "everyone",
    attendanceLimit,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

async function signUp(memberId: string, eventId: string) {
  const r = await signUpForEvent(getDb(), { memberId }, { id: eventId });
  if (!r.ok) throw new Error(JSON.stringify(r));
}

/** An open task this term for this member alone. */
async function giveTask(memberId: string, title: string) {
  const r = await createTask(
    getDb(),
    { memberId: await execMemberId() },
    {
      title,
      termId: THIS_TERM,
      dueOn: new Date(now().getTime() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10),
      audience: {
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [memberId],
      },
    },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
}

test("Confirm the Remove dialog lists the upcoming sign-ups and open tasks a member gives up, and removing them hands their spot to the waiting list for good", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Leaver${t}` });
  const waiter = await makeMember({ lastName: `Waiter${t}` });
  const busy = await makeMember({ lastName: `Busy${t}` });
  const name = `Pat Leaver${t}`;

  const title = `Full house ${t}`;
  const eventId = await makeUpcomingEvent(title, "2030-04-06", 1);
  await signUp(target.id, eventId);
  const waiting = await joinWaitlist(
    getDb(),
    { memberId: waiter.id },
    { eventId, askFirst: false },
  );
  if (!waiting.ok) throw new Error(JSON.stringify(waiting));
  await giveTask(target.id, `Return the banner ${t}`);

  // A second member with several of each, for the counted forms.
  const first = `First of three ${t}`;
  for (const [eventTitle, day] of [
    [first, "2030-04-06"],
    [`Second of three ${t}`, "2030-04-13"],
  ] as const) {
    await signUp(busy.id, await makeUpcomingEvent(eventTitle, day));
  }
  // The third is a place on a waiting list, which counts like a sign-up.
  const full = await makeUpcomingEvent(`Third of three ${t}`, "2030-04-20", 1);
  await signUp((await makeMember({ lastName: `Holder${t}` })).id, full);
  const queued = await joinWaitlist(
    getDb(),
    { memberId: busy.id },
    { eventId: full, askFirst: false },
  );
  if (!queued.ok) throw new Error(JSON.stringify(queued));
  await giveTask(busy.id, `Count the shirts ${t}`);
  await giveTask(busy.id, `Water the plants ${t}`);

  await signIn(context, officer.email);
  await page.goto(profile(busy.id));
  const many = await openRemoveDialog(page);
  await expect(many.getByText("Comes off 3 upcoming sign-ups")).toBeVisible();
  await expect(
    many.getByText(`${first}, Sat, Apr 6, and 2 more`),
  ).toBeVisible();
  await expect(many.getByText("2 open tasks no longer apply")).toBeVisible();
  await click(many.getByRole("button", { name: "Cancel" }));
  await expect(many).toBeHidden();

  await page.goto(profile(target.id));
  const d = await openRemoveDialog(page);
  await expect(d.getByText("Comes off 1 upcoming sign-up")).toBeVisible();
  await expect(d.getByText(`${title}, Sat, Apr 6`)).toBeVisible();
  await expect(d.getByText("1 open task no longer applies")).toBeVisible();
  await expect(d.getByText(`Return the banner ${t}`)).toBeVisible();
  await expect(
    d.getByText("No positions, upcoming sign-ups or open tasks."),
  ).toHaveCount(0);
  await shot(page, testInfo, "remove-sign-ups-and-tasks");

  await click(d.getByRole("button", { name: "Remove from chapter" }));
  await expect(page.getByText(`Removed. ${name} can't sign in.`)).toBeVisible();
  await expect(d).toBeHidden();

  const signUpList = main(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Sign-up list", exact: true }),
    });
  const row = (who: string) =>
    signUpList.getByRole("listitem").filter({ hasText: who });
  const cancelled = (who: string) =>
    row(who).getByText("Cancelled", { exact: true });
  // As for anyone who cancels, the leaver stays on the list marked cancelled.
  // The event takes one, so a spot they still held would make it 2 of 1.
  const expectSpotPassedOn = async () => {
    await page.goto(`/events/${eventId}`);
    await expect(cancelled(name)).toBeVisible();
    await expect(row(`Pat Waiter${t}`)).toBeVisible();
    await expect(cancelled(`Pat Waiter${t}`)).toHaveCount(0);
    await expect(
      main(page).getByText("1 of 1 signed up", { exact: true }),
    ).toBeVisible();
  };
  await expectSpotPassedOn();
  await shot(page, testInfo, "spot-passed-on");

  await page.goto(profile(target.id));
  await click(page.getByRole("button", { name: "Restore…" }));
  await click(
    dialog(page).getByRole("button", { name: "Restore", exact: true }),
  );
  await expect(
    page.getByText(`Restored. ${name} can sign in again.`),
  ).toBeVisible();
  await expectSpotPassedOn();
});

const CANT_SEE_MONEY =
  "You can't see what they owe. Check with the Treasurer first.";

test("Confirm the Remove dialog shows what a member owes to an officer who manages dues without listing the dues task, and tells one who doesn't to check with the Treasurer, whether or not anything is owed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeRemover(`Dues${t}`);
  await grantOnly(treasurer.id, "manage-dues-and-fees");
  const officer = await makeRemover(t);
  const type = await makeAccountType(`Owing${t}`);
  const target = await makeMember({
    lastName: `Debtor${t}`,
    typeId: type.id,
  });
  const clear = await makeMember({ lastName: `Settled${t}` });
  await arrangeDues(treasurer, type.id, "55.00");
  // The dues task is theirs, so leaving it out of the dialog means something.
  const own = await listOwnTasks(getDb(), target.id, { termId: THIS_TERM });
  expect(own.todo.map((task) => task.title)).toEqual([
    expect.stringMatching(/^Pay .* dues$/),
  ]);

  await signIn(context, treasurer.email);
  await page.goto(profile(target.id));
  const full = await openRemoveDialog(page);
  await expect(full.getByText("Still owes $55.00")).toBeVisible();
  await expect(
    full.getByText("Leaves Who owes what. It comes back if they're restored."),
  ).toBeVisible();
  await expect(full.getByText(/Pay .* dues/)).toHaveCount(0);
  await expect(full.getByText(/open tasks? no longer appl/)).toHaveCount(0);
  await expect(full.getByText(CANT_SEE_MONEY)).toHaveCount(0);
  await shot(page, testInfo, "remove-still-owes");
  await click(full.getByRole("button", { name: "Cancel" }));
  await expect(full).toBeHidden();

  await page.goto(profile(clear.id));
  const nothing = await openRemoveDialog(page);
  await expect(
    nothing.getByText("No positions, upcoming sign-ups or open tasks."),
  ).toBeVisible();
  await expect(nothing.getByText(/Still owes/)).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, officer.email);
  for (const member of [target, clear]) {
    await page.goto(profile(member.id));
    const limited = await openRemoveDialog(page);
    await expect(limited.getByText(CANT_SEE_MONEY)).toBeVisible();
    await expect(limited).not.toContainText("55.00");
    await expect(limited.getByText(/Still owes/)).toHaveCount(0);
  }
  await shot(page, testInfo, "remove-money-unseen");
});

test("Confirm the Remove dialog says when it couldn't check what removing changes, keeps Remove from chapter disabled, and Try again recovers", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Unchecked${t}` });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await expect(moreButton(page)).toBeVisible();

  // Every Server Action request fails until the route is taken away.
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? route.abort() : route.fallback(),
  );
  const d = await openRemoveDialog(page);
  const remove = d.getByRole("button", { name: "Remove from chapter" });
  await expect(d.getByText("Couldn't check what this changes.")).toBeVisible();
  await expect(remove).toBeDisabled();
  await expect(
    d.getByText("No positions, upcoming sign-ups or open tasks."),
  ).toHaveCount(0);
  await shot(page, testInfo, "remove-could-not-check");

  await page.unroute("**/*");
  await click(d.getByRole("button", { name: "Try again" }));
  await expect(
    d.getByText("No positions, upcoming sign-ups or open tasks."),
  ).toBeVisible();
  await expect(remove).toBeEnabled();
  await expect(d.getByText("Couldn't check what this changes.")).toHaveCount(0);
});

test("Confirm the Remove dialog counts a task for an event the officer may not see without naming the event, in the dialog or in what the page receives", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const officer = await makeRemover(t);
  // Their own account type, so no task another test gives a whole type lands
  // on them.
  const type = await makeAccountType(`Unseen${t}`);
  const target = await makeMember({
    lastName: `Secretive${t}`,
    typeId: type.id,
  });
  // Someone else runs the event, so closing it is nobody else's task.
  const organiser = await makeMember({ lastName: `Organiser${t}` });
  const [group] = await db
    .insert(groups)
    .values({ name: `Closed circle ${t}` })
    .returning({ id: groups.id });
  const title = `Private retreat ${t}`;
  const eventId = await makeAudienceEvent({
    title,
    whoCanSee: {
      accountTypeIds: [],
      groupIds: [group!.id],
      positionIds: [],
    },
  });
  await db.insert(eventSignUps).values({ eventId, memberId: target.id });
  const day = 24 * 60 * 60 * 1000;
  const endsAt = new Date(now().getTime() - 2 * day);
  await db
    .update(events)
    .set({
      startsAt: new Date(endsAt.getTime() - 2 * 60 * 60 * 1000),
      endsAt,
      organiserMemberId: organiser.id,
    })
    .where(eq(events.id, eventId));

  try {
    // What the test rests on: they have the attendance task, and the officer
    // can't open its event.
    const own = await listOwnTasks(db, target.id, { termId: THIS_TERM });
    expect(own.todo.map((task) => task.title)).toEqual([
      `Submit attendance for ${title}`,
    ]);
    const access = await loadAccess(db, officer.id);
    expect(canSeeEvent(access, (await getEvent(db, eventId))!)).toBe(false);

    // Everything the page's Server Actions send back to it.
    const received: Promise<string>[] = [];
    page.on("response", (response) => {
      if (response.request().headers()["next-action"]) {
        received.push(response.text());
      }
    });
    const expectNeverSent = async () => {
      expect(received.length).toBeGreaterThan(0);
      for (const body of await Promise.all(received)) {
        expect(body).not.toContain(title);
      }
    };

    await signIn(context, officer.email);
    await page.goto(profile(target.id));
    const alone = await openRemoveDialog(page);
    await expect(
      alone.getByText("1 open task no longer applies"),
    ).toBeVisible();
    await expect(alone).not.toContainText(title);
    await expectNeverSent();
    await shot(page, testInfo, "remove-unseen-event-task");

    const ordinary = `Return the keys ${t}`;
    await giveTask(target.id, ordinary);
    received.length = 0;
    await page.goto(profile(target.id));
    const both = await openRemoveDialog(page);
    await expect(both.getByText("2 open tasks no longer apply")).toBeVisible();
    await expect(both.getByText(`${ordinary}, and 1 more`)).toBeVisible();
    await expect(both).not.toContainText(title);
    await expectNeverSent();
  } finally {
    // Closed the day it ended, so it leaves no task for anyone.
    await db
      .update(events)
      .set({ closedAt: endsAt })
      .where(eq(events.id, eventId));
  }
});

test("Confirm when a driver's account is deleted their rider is told a driver stopped, without the deleted person's name", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const officer = await makeMember({ lastName: `Deleter${t}`, signIn: true });
  await grantOnly(officer.id, "delete-an-account");
  await grantRoster(officer.id);
  const driver = await makeMember({
    firstName: "Drew",
    lastName: `Driver${t}`,
  });
  const rider = await makeMember({ lastName: `Rider${t}`, signIn: true });
  const driverName = `Drew Driver${t}`;

  const title = `Road trip ${t}`;
  const eventId = await makeUpcomingEvent(title, "2030-05-04");
  await signUp(driver.id, eventId);
  await signUp(rider.id, eventId);
  const offered = await offerToDrive(
    db,
    { memberId: driver.id },
    { eventId, seats: 3 },
  );
  if (!offered.ok) throw new Error(JSON.stringify(offered));
  const seated = await takeSeat(
    db,
    { memberId: rider.id },
    { eventId, driverId: driver.id },
  );
  if (!seated.ok) throw new Error(JSON.stringify(seated));

  await signIn(context, officer.email);
  await page.goto(profile(driver.id));
  await click(moreButton(page));
  await click(page.getByRole("menuitem", { name: "Delete account…" }));
  const d = dialog(page);
  await d.getByLabel(`Type ${driverName} to confirm`).fill(driverName);
  await click(d.getByRole("button", { name: "Delete account", exact: true }));
  await expect(page.getByText("Account deleted.")).toBeVisible();

  const told = await db
    .select({ parts: notifications.parts })
    .from(notifications)
    .where(
      and(
        eq(notifications.memberId, rider.id),
        eq(notifications.kind, "driver-stopped"),
      ),
    );
  expect(told).toHaveLength(1);
  const sentence = (told[0]!.parts as { text: string }[])
    .map((part) => part.text)
    .join("");
  expect(sentence).toMatch(
    new RegExp(`^Your driver stopped driving to ${title}`),
  );
  expect(sentence).not.toContain(`Driver${t}`);

  await context.clearCookies();
  await signIn(context, rider.email);
  await page.goto("/notifications");
  await expect(main(page)).toContainText(
    `Your driver stopped driving to ${title}`,
  );
  await expect(main(page)).not.toContainText(`Driver${t}`);
  await shot(page, testInfo, "deleted-driver-notification");

  await page.goto(`/events/${eventId}/carpools`);
  await expect(
    main(page).getByRole("heading", { name: "Carpools", level: 1 }),
  ).toBeVisible();
  await expect(main(page).getByText("No drivers").first()).toBeVisible();
  await expect(main(page)).not.toContainText(`Driver${t}`);
  await shot(page, testInfo, "deleted-driver-carpools");
});

/**
 * Whether some other session is waiting on a lock this connection's
 * transaction holds. pg_locks is read live, unlike pg_stat_activity, which
 * stays as it was for the rest of a transaction.
 */
async function isBlockingAnother(connection: PoolClient) {
  const { rows } = await connection.query<{ waiting: boolean }>(
    `select exists (
       select 1 from pg_locks
       where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
     ) as waiting`,
  );
  return rows[0]!.waiting;
}

/**
 * Runs `held` in a transaction on a second connection, starts `action` while it
 * is still open, commits once the action is waiting on it (or has finished
 * without waiting), and returns what the action answered. The transaction is
 * always rolled back if it didn't commit.
 */
async function whileUncommitted<T>(
  held: (connection: PoolClient) => Promise<void>,
  action: () => Promise<T>,
): Promise<T> {
  const connection = await getDb().$client.connect();
  let pending: Promise<T> | undefined;
  try {
    await connection.query("begin");
    await held(connection);
    let finished = false;
    pending = action().finally(() => {
      finished = true;
    });
    // Handled where it's awaited below; this only stops an early failure
    // counting as unhandled while we're still looking at the locks.
    pending.catch(() => undefined);
    await expect
      .poll(async () => finished || (await isBlockingAnother(connection)), {
        message: "the action neither finished nor waited on the open change",
        timeout: 20_000,
      })
      .toBe(true);
    await connection.query("commit");
    return await pending;
  } finally {
    await connection.query("rollback");
    connection.release();
    await pending?.catch(() => undefined);
  }
}

const activeSignUps = async (memberId: string) =>
  (
    await getDb()
      .select({ cancelledAt: eventSignUps.cancelledAt })
      .from(eventSignUps)
      .where(eq(eventSignUps.memberId, memberId))
  ).filter((s) => s.cancelledAt === null);

test("Confirm a member signing up at the very moment their removal is being saved is refused and holds no spot", async () => {
  const t = tag();
  const target = await makeMember({ lastName: `Late${t}` });
  const eventId = await makeUpcomingEvent(`Last minute ${t}`, "2030-05-11");

  const result = await whileUncommitted(
    async (connection) => {
      await connection.query(
        "update members set removed_at = now() where id = $1",
        [target.id],
      );
    },
    () => signUpForEvent(getDb(), { memberId: target.id }, { id: eventId }),
  );

  expect(result.ok).toBe(false);
  expect(await activeSignUps(target.id)).toEqual([]);
});

test("Confirm removing a member at the very moment their sign-up is being saved still takes them off the event", async () => {
  const t = tag();
  const officer = await makeRemover(t);
  const target = await makeMember({ lastName: `Early${t}` });
  const eventId = await makeUpcomingEvent(`Just in ${t}`, "2030-05-18");

  const result = await whileUncommitted(
    async (connection) => {
      await connection.query("select id from members where id = $1 for share", [
        target.id,
      ]);
      await connection.query(
        "insert into event_sign_ups (event_id, member_id) values ($1, $2)",
        [eventId, target.id],
      );
    },
    () =>
      removeMember(getDb(), { memberId: officer.id }, { memberId: target.id }),
  );

  expect(result.ok).toBe(true);
  const [member] = await getDb()
    .select({ removedAt: members.removedAt })
    .from(members)
    .where(eq(members.id, target.id));
  expect(member!.removedAt).not.toBeNull();
  const rows = await getDb()
    .select({ cancelledAt: eventSignUps.cancelledAt })
    .from(eventSignUps)
    .where(eq(eventSignUps.memberId, target.id));
  expect(rows).toEqual([{ cancelledAt: expect.any(Date) }]);
});
