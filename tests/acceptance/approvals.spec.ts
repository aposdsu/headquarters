import { eq } from "drizzle-orm";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendarEditors,
  eventAttendanceDecisions,
  events,
} from "../../server/db/schema.ts";
import { makeMember } from "./roster-helpers";
import { makeWriter, makePublisher, seedPost } from "./blog-helpers";
import {
  makeFormTask,
  makeOfficer,
  newAudience,
  sendAnswers,
} from "./task-forms-helpers";
import { seedCalendar } from "./calendar-sharing-helpers";
import { suggestedEvent } from "./details-panel-closing-helpers";
import { click, needsDatabase, openMenu, shot } from "./shell-helpers";
import {
  MAIN,
  close,
  day,
  giveCloseEvents,
  givePermissions,
  makeEvent,
  openAs,
  order,
  person,
  reopen,
  rowOf,
  tag,
  withPermissions,
} from "./closing-queue-helpers";

// Approvals (/approvals): everything waiting on the member's approval, in the
// Officer group of the menu. Kinds, in this order, each only for people who can
// approve it: Closed events, Suggested events, Blog posts, Form answers.
//
// SHARED STATE: a member who can approve closed events or suggested events or
// blog posts also sees every other test's items, so such a test finds its own
// rows by tag and never counts. Form answers belong to the approver each task
// names, so a test that only approves form answers can count.
//
// What the tests expect that the design gives no exact accessible name for:
// - a kind's box on All has a heading named for the kind ("Closed events",
//   "Suggested events", "Blog posts", "Form answers") with its counter next to it;
// - a row is one link whose text holds the whole line, at every width;
// - the menu entry is a link whose name starts with "Approvals" (a counter may
//   follow).

needsDatabase();

const both = { tag: "@both" } as const;

const kindHeading = (page: import("@playwright/test").Page, name: string) =>
  MAIN(page).getByRole("heading", { name: new RegExp(`^${name}`) });
const kindTab = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("tab", { name: new RegExp(`^${name}`) });

async function approvalsAs(
  browser: import("@playwright/test").Browser,
  who: { id: string; email: string; lastName: string },
) {
  const page = await openAs(browser, who, "/approvals");
  await expect(
    page.getByRole("heading", { name: "Approvals", level: 1 }),
  ).toBeVisible();
  return page;
}

test(
  "Confirm Approvals is the first entry of the Officer group for someone who can approve something, and a member with no officer permission has no Approvals entry and no Officer section",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const closer = await withPermissions(`Closer${t}`, "close-events");
    const page = await openAs(browser, closer, "/");
    const menu = await openMenu(page);
    const entry = menu.getByRole("link", { name: /^Approvals/ }).first();
    await expect(entry).toBeVisible();
    const officer = menu.getByText("Officer", { exact: true }).first();
    await expect(officer).toBeVisible();
    const others = menu.getByRole("link", {
      name: /^(Free time|Manage requirements|Money|Reports|Group email|Manage announcements|Manage shared files|Membership|Groups and positions)$/,
    });
    const entryY = (await entry.boundingBox())!.y;
    expect(entryY).toBeGreaterThan((await officer.boundingBox())!.y);
    for (const other of await others.all()) {
      if (!(await other.isVisible())) continue;
      expect((await other.boundingBox())!.y).toBeGreaterThan(entryY);
    }
    await click(entry);
    await expect(page).toHaveURL(/\/approvals/);
    await shot(page, testInfo, "approvals-in-menu");

    // A member who chairs an event but holds no permission sees no Officer
    // section at all.
    const chair = await person(`Chair${t}`);
    const organiser = await person(`Organiser${t}`);
    await makeEvent({
      title: `Approvals ${t} chaired`,
      endedDaysAgo: 2.1,
      organiserId: organiser.id,
      chairIds: [chair.id],
    });
    const chairPage = await openAs(browser, chair, "/");
    const chairMenu = await openMenu(chairPage);
    await expect(
      chairMenu.getByRole("link", { name: /^Approvals/ }),
    ).toHaveCount(0);
    await expect(chairMenu.getByText("Officer", { exact: true })).toHaveCount(
      0,
    );
  },
);

test(
  "Confirm closed events waiting for a second approval are in the Closed events box, oldest close first, with who closed them and the decisions made, and never for the member who closed them",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const owner = await person(`Owner${t}`);
    const closer = await withPermissions(`Raman${t}`, "close-events");
    const earlier = await makeEvent({
      title: `Approvals ${t} closed-earlier`,
      endedDaysAgo: 6.1,
      organiserId: owner.id,
    });
    const later = await makeEvent({
      title: `Approvals ${t} closed-later`,
      endedDaysAgo: 6.2,
      organiserId: owner.id,
    });
    const ownClose = await makeEvent({
      title: `Approvals ${t} closed-by-owner`,
      endedDaysAgo: 6.3,
      organiserId: owner.id,
    });
    const earlierClosedAt = await close(earlier.id, closer.id, 3);
    await close(later.id, closer.id, 1);
    await close(ownClose.id, owner.id, 2);
    const decided = await Promise.all(
      ["a", "b", "c", "d"].map((n) => person(`Decided${n}${t}`)),
    );
    const decisions = ["approved", "approved", "rejected", "excused"];
    await getDb()
      .insert(eventAttendanceDecisions)
      .values(
        decided.map((m, i) => ({
          eventId: earlier.id,
          memberId: m.id,
          decision: decisions[i]!,
          decidedByMemberId: closer.id,
        })),
      );

    const page = await approvalsAs(browser, owner);
    await expect(kindHeading(page, "Closed events")).toBeVisible();
    await expect
      .poll(() => order(page, [earlier.id, later.id, ownClose.id]))
      .toEqual([earlier.id, later.id]);
    await expect(MAIN(page).getByText(ownClose.title)).toHaveCount(0);
    await expect(rowOf(page, earlier.title)).toContainText(
      `Closed ${day(earlierClosedAt, earlier.timeZone)} by Pat Raman${t}`,
    );
    await expect(rowOf(page, earlier.title)).toContainText(
      "2 approved, 1 rejected",
    );
    await shot(page, testInfo, "approvals-closed-events");

    // Whoever closed them never sees them to approve.
    const closerPage = await approvalsAs(browser, closer);
    await expect(MAIN(closerPage).getByText(earlier.title)).toHaveCount(0);
    await expect(MAIN(closerPage).getByText(later.title)).toHaveCount(0);

    // Someone else who can close any event sees all three.
    const second = await person(`Second${t}`);
    await giveCloseEvents(second.id);
    const secondPage = await approvalsAs(browser, second);
    await expect(rowOf(secondPage, earlier.title)).toBeVisible();
    await expect(rowOf(secondPage, later.title)).toBeVisible();
    await expect(rowOf(secondPage, ownClose.title)).toBeVisible();
  },
);

test(
  "Confirm an approved or reopened event is gone from Approvals after the page reloads",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const owner = await person(`Owner${t}`);
    const closer = await withPermissions(`Closer${t}`, "close-events");
    const approved = await makeEvent({
      title: `Approvals ${t} approved`,
      endedDaysAgo: 6.1,
      organiserId: owner.id,
    });
    const reopened = await makeEvent({
      title: `Approvals ${t} reopened`,
      endedDaysAgo: 6.2,
      organiserId: owner.id,
    });
    const waiting = await makeEvent({
      title: `Approvals ${t} waiting`,
      endedDaysAgo: 6.3,
      organiserId: owner.id,
    });
    for (const e of [approved, reopened, waiting]) {
      await close(e.id, closer.id, 2);
    }

    const page = await approvalsAs(browser, owner);
    for (const e of [approved, reopened, waiting]) {
      await expect(rowOf(page, e.title)).toBeVisible();
    }
    await getDb()
      .update(events)
      .set({ closeApprovedAt: new Date() })
      .where(eq(events.id, approved.id));
    await reopen(reopened.id);
    await page.reload();
    await expect(rowOf(page, waiting.title)).toBeVisible();
    await expect(MAIN(page).getByText(approved.title)).toHaveCount(0);
    await expect(MAIN(page).getByText(reopened.title)).toHaveCount(0);
    await shot(page, testInfo, "approvals-approved-gone");
  },
);

test(
  "Confirm Approvals has the tabs All, Closed events and Suggested events for someone who can approve both, with All open first and one box per kind with a header, and a kind's tab shows its box without a header",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const viewer = await withPermissions(
      `Viewer${t}`,
      "close-events",
      "edit-all-calendars",
    );
    const owner = await person(`Owner${t}`);
    const closer = await withPermissions(`Closer${t}`, "close-events");
    const suggester = await withPermissions(`Suggest${t}`, "suggest-events");
    const closedEvent = await makeEvent({
      title: `Approvals ${t} closed`,
      endedDaysAgo: 5.1,
      organiserId: owner.id,
    });
    await close(closedEvent.id, closer.id, 2);
    const first = `Trivia ${t} first`;
    const second = `Trivia ${t} second`;
    const firstId = await suggestedEvent(suggester.id, first);
    const secondId = await suggestedEvent(suggester.id, second);

    const page = await approvalsAs(browser, viewer);
    const tabs = page.getByRole("tab");
    await expect(tabs.nth(0)).toHaveText(/^All/);
    await expect(tabs.nth(1)).toHaveText(/^Closed events/);
    await expect(tabs.nth(2)).toHaveText(/^Suggested events/);
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    // All: a box per kind, in order, each with a header and a counter.
    const closedHeading = kindHeading(page, "Closed events");
    const suggestedHeading = kindHeading(page, "Suggested events");
    await expect(closedHeading.locator("xpath=..")).toContainText(
      /Closed events\s*[\d,]+/,
    );
    await expect(suggestedHeading.locator("xpath=..")).toContainText(
      /Suggested events\s*[\d,]+/,
    );
    expect((await closedHeading.boundingBox())!.y).toBeLessThan(
      (await suggestedHeading.boundingBox())!.y,
    );
    await expect(rowOf(page, closedEvent.title)).toBeVisible();
    await expect
      .poll(() => order(page, [firstId, secondId]))
      .toEqual([firstId, secondId]);
    await expect(rowOf(page, first)).toContainText(
      `Suggested by Pat Suggest${t}`,
    );
    await shot(page, testInfo, "approvals-all");

    // A kind's tab is one box with no header.
    await click(kindTab(page, "Suggested events"));
    await expect(rowOf(page, first)).toBeVisible();
    await expect(MAIN(page).getByText(closedEvent.title)).toHaveCount(0);
    await expect(
      MAIN(page).getByRole("heading", { name: /^Suggested events/ }),
    ).toHaveCount(0);
    await click(kindTab(page, "Closed events"));
    await expect(rowOf(page, closedEvent.title)).toBeVisible();
    await expect(MAIN(page).getByText(first)).toHaveCount(0);
  },
);

test(
  "Confirm someone who can approve only one kind has no tabs, and a kind they can't approve isn't listed",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const owner = await person(`Owner${t}`);
    const viewer = await withPermissions(`Viewer${t}`, "close-events");
    const closer = await withPermissions(`Closer${t}`, "close-events");
    const suggester = await withPermissions(`Suggest${t}`, "suggest-events");
    const closedEvent = await makeEvent({
      title: `Approvals ${t} closed`,
      endedDaysAgo: 5.1,
      organiserId: owner.id,
    });
    await close(closedEvent.id, closer.id, 2);
    const title = `Trivia ${t} hidden`;
    await suggestedEvent(suggester.id, title);

    const page = await approvalsAs(browser, viewer);
    await expect(rowOf(page, closedEvent.title)).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(MAIN(page).getByText(title)).toHaveCount(0);
    await expect(kindHeading(page, "Suggested events")).toHaveCount(0);
    await shot(page, testInfo, "approvals-one-kind");
  },
);

test(
  "Confirm submitted blog posts are in Blog posts for someone who can publish them, with the author and when it was submitted",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const writer = await makeWriter();
    const publisher = await makePublisher();
    const title = `Post ${t}`;
    await seedPost(writer, title, "submitted");
    const page = await approvalsAs(browser, publisher);
    await expect(rowOf(page, title)).toContainText(
      `${writer.name} · submitted`,
    );
    await shot(page, testInfo, "approvals-blog-posts");

    // A member who can't publish posts has no Blog posts kind.
    const other = await withPermissions(`Other${t}`, "close-events");
    const otherPage = await approvalsAs(browser, other);
    await expect(MAIN(otherPage).getByText(title)).toHaveCount(0);
  },
);

test(
  "Confirm form answers waiting on an approver are in Form answers for the approver the task names, and nobody else",
  both,
  async ({ browser }, testInfo) => {
    const a = await newAudience();
    const formOfficer = await makeOfficer();
    const approver = await makeMember({
      lastName: `Approver${a.t}`,
      signIn: true,
    });
    await givePermissions(approver.id, "approve-form-answers");
    const bystander = await makeMember({
      lastName: `Bystander${a.t}`,
      signIn: true,
    });
    await givePermissions(bystander.id, "approve-form-answers");
    const task = await makeFormTask({
      officer: formOfficer,
      members: [a.member],
      approver,
      questions: [
        { kind: "short", label: "Emergency contact", required: true },
      ],
    });
    await sendAnswers(task.id, a.member, {
      [task.questions[0]!.id]: "Aunt Bea",
    });

    const page = await approvalsAs(browser, approver);
    await expect(rowOf(page, a.member.lastName)).toContainText(
      `${task.title} · sent`,
    );
    await shot(page, testInfo, "approvals-form-answers");

    const bystanderPage = await approvalsAs(browser, bystander);
    await expect(MAIN(bystanderPage).getByText(a.member.lastName)).toHaveCount(
      0,
    );
    await expect(
      bystanderPage.getByText("Nothing waiting for your approval"),
    ).toBeVisible();
  },
);

test(
  "Confirm Approvals says nothing is waiting, and names the kinds the member can approve, when they have nothing to approve",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const approver = await makeMember({ lastName: `Idle${t}`, signIn: true });
    await givePermissions(approver.id, "approve-form-answers");
    const page = await approvalsAs(browser, approver);
    await expect(
      MAIN(page).getByText("Nothing waiting for your approval"),
    ).toBeVisible();
    await expect(
      MAIN(page).getByText(/you can approve show here\.$/),
    ).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await shot(page, testInfo, "approvals-empty");
  },
);

test(
  "Confirm the old Closing queue address goes to Approvals for a member with nothing to close but something to approve",
  both,
  async ({ browser }) => {
    const t = tag();
    const editor = await withPermissions(`Editor${t}`, "edit-all-calendars");
    const suggester = await withPermissions(`Suggest${t}`, "suggest-events");
    await suggestedEvent(suggester.id, `Trivia ${t} redirect`);
    const page = await openAs(browser, editor, "/closing-queue");
    await expect(page).toHaveURL(/\/approvals(\?|$)/);
    await expect(
      page.getByRole("heading", { name: "Approvals", level: 1 }),
    ).toBeVisible();
    await expect(rowOf(page, `Trivia ${t} redirect`)).toBeVisible();
  },
);

test(
  "Confirm a member who edits a calendar but has no other approval permission and nothing waiting follows the menu's Approvals link to the page with its empty line, not a Not found page",
  both,
  async ({ browser }, testInfo) => {
    const t = tag();
    const editor = await person(`Calendar${t}`);
    const calendar = await seedCalendar();
    await getDb()
      .insert(calendarEditors)
      .values({ calendarId: calendar.id, memberId: editor.id });
    const page = await openAs(browser, editor, "/");
    const menu = await openMenu(page);
    await click(menu.getByRole("link", { name: /^Approvals/ }).first());
    await expect(page).toHaveURL(/\/approvals/);
    await expect(
      page.getByRole("heading", { name: "Approvals", level: 1 }),
    ).toBeVisible();
    await expect(
      MAIN(page).getByText("Nothing waiting for your approval"),
    ).toBeVisible();
    await expect(page.getByText(/not found/i)).toHaveCount(0);
    await shot(page, testInfo, "approvals-editor-empty");
  },
);
