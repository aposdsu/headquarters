import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts, members } from "../../server/db/schema.ts";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createTask } from "../../server/actions/tasks.ts";
import { joinWaitlist } from "../../server/actions/waitlist.ts";
import { now } from "../../server/clock.ts";
import { listOwnTasks } from "../../server/tasks.ts";
import { arrangeDues } from "./dues-helpers";
import { execMemberId } from "./events-helpers";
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
const SIGN_IN_HEADING = "Sign in to APO HQ";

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
      "They can sign in again. Their old positions, sign-ups and tasks don't come back.",
    ),
  ).toBeVisible();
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

test("Confirm removing the chapter's only admin opens the refusal dialog instead of the confirmation, with a Permissions link and Close", async ({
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
        "They're the chapter's only admin, and someone has to be able to change permissions. Make another member an admin in Permissions first.",
      ),
    ).toBeVisible();
    await expect(d.getByRole("link", { name: "Permissions" })).toBeVisible();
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
  const expectSpotPassedOn = async () => {
    await page.goto(`/events/${eventId}`);
    await expect(signUpList.getByText(`Pat Waiter${t}`)).toBeVisible();
    await expect(signUpList.getByText(name)).toHaveCount(0);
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
