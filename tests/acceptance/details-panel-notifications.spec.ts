import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { createStoreItem, placeOrder } from "../../server/actions/store.ts";
import {
  grants,
  rolePermissions,
  roles,
  taskAudiences,
  tasks,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { seedPost, makePublisher } from "./blog-helpers";
import { back } from "./discard-helpers";
import {
  note,
  openNotifications,
  row,
  type Member,
} from "./notifications-helpers";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import { endedEvent, officer } from "./closing-helpers";
import { makeTreasurer } from "./dues-helpers";
import {
  makeReport,
  memberByEmail,
  removeReports,
  sql,
} from "./message-reports-helpers";
import { SEEDED, needsDatabase } from "./shell-helpers";
import {
  insertSubmission,
  makeFormTask,
  makeOfficer as makeFormOfficer,
  newAudience,
} from "./task-forms-helpers";

// A notification that opens one record's page (a task, a store order, a post)
// opens it in a details panel from the right on tablet and desktop, and
// navigates to the page on phones. A row that goes to a list or a settings
// page navigates as always, and a row that isn't a link opens nothing. Up and
// Down skip every row that doesn't open in the panel, and the position counts
// only the rows that do.
//
// Each test makes its own member and six notifications, newest first: a task,
// a list (Requirements), a store order, a row that isn't a link, a post and a
// settings page.

needsDatabase();

const DIALOG = (page: Page) => page.getByRole("dialog");

async function world() {
  const t = tag();
  const db = getDb();
  const recipient = await makeMember({
    lastName: `Notified${t}`,
    signIn: true,
  });
  const member: Member = { email: recipient.email, memberId: recipient.id };

  const [task] = await db
    .insert(tasks)
    .values({
      title: `Read the bylaws ${t}`,
      termId: THIS_TERM,
      dueOn: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      how: "tick",
    })
    .returning({ id: tasks.id });
  await db
    .insert(taskAudiences)
    .values({ taskId: task!.id, memberId: recipient.id });

  const manager = await makeMember({ lastName: `Shop${t}`, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Store ${t}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-store" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: manager.id });
  const item = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name: `Beanie ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!item.ok) throw new Error(JSON.stringify(item));
  const order = await placeOrder(
    getDb(),
    { memberId: recipient.id },
    { itemId: item.data.id as string, size: "M", quantity: 1 },
  );
  if (!order.ok) throw new Error(JSON.stringify(order));
  const orderId = order.data.id as string;

  const writer = await makePublisher();
  const postId = await seedPost(writer, `Spring recap ${t}`, "published");

  // Publishing the post and placing the order made the app notify the
  // recipient itself. Only the rows made below are the test's own, so the
  // count of rows that open in the panel is theirs alone.
  // Publishing a post tells members through the outbox, later; send those now
  // so none arrives after the clearing below.
  const { handlers } = await import("../../server/jobs/handlers.ts");
  const { processOutbox } = await import("../../server/jobs/outbox.ts");
  await processOutbox(getDb(), handlers);
  await sql("delete from notifications where member_id = $1", [recipient.id]);

  const text = {
    task: `Task row ${t}.`,
    list: `List row ${t}.`,
    order: `Order row ${t}.`,
    plain: `Plain row ${t}.`,
    post: `Post row ${t}.`,
    settings: `Settings row ${t}.`,
  };
  const ids = {
    task: await note(member, {
      text: text.task,
      href: `/tasks/${task!.id}`,
      ago: 1 * 60_000,
    }),
    list: await note(member, {
      text: text.list,
      href: "/tasks",
      ago: 2 * 60_000,
    }),
    order: await note(member, {
      text: text.order,
      href: `/store/orders/${orderId}`,
      ago: 3 * 60_000,
    }),
    plain: await note(member, {
      text: text.plain,
      href: null,
      ago: 4 * 60_000,
    }),
    post: await note(member, {
      text: text.post,
      href: `/blog/${postId}`,
      ago: 5 * 60_000,
    }),
    settings: await note(member, {
      text: text.settings,
      href: "/settings",
      ago: 6 * 60_000,
    }),
  };
  const targets = {
    task: `/tasks/${task!.id}`,
    order: `/store/orders/${orderId}`,
    post: `/blog/${postId}`,
  };
  return { t, recipient, member, text, ids, targets };
}

const clickRow = (page: Page, text: string) =>
  row(page, text).getByText(text).click();

/** Focus is on the row or something inside it. */
async function expectFocusIn(target: Locator) {
  await expect
    .poll(() =>
      target.evaluate(
        (el) =>
          el === document.activeElement || el.contains(document.activeElement),
      ),
    )
    .toBe(true);
}

const position = (page: Page, n: number) =>
  DIALOG(page).getByText(`${n} of 3`, { exact: true });

test.describe("details panel from Notifications", { tag: "@desktop" }, () => {
  test("Confirm a task, a store order and a post notification each open their page in the panel with the notification in the address, Open full page, and a count of only the rows that open in the panel", async ({
    context,
    page,
  }) => {
    const w = await world();
    await signIn(context, w.recipient.email);
    await openNotifications(page);

    await clickRow(page, w.text.task);
    await expect(page).toHaveURL(new RegExp(`notification=${w.ids.task}`));
    await expect(DIALOG(page)).toBeVisible();
    await expect(
      DIALOG(page).getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", w.targets.task);
    await expect(position(page, 1)).toBeVisible();
    await expect(
      DIALOG(page).getByRole("button", { name: "Previous" }),
    ).toBeDisabled();

    await DIALOG(page).getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`notification=${w.ids.order}`));
    await expect(position(page, 2)).toBeVisible();
    await expect(
      DIALOG(page).getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", w.targets.order);

    await DIALOG(page).getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`notification=${w.ids.post}`));
    await expect(position(page, 3)).toBeVisible();
    await expect(
      DIALOG(page).getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", w.targets.post);
    await expect(
      DIALOG(page).getByRole("button", { name: "Next" }),
    ).toBeDisabled();
  });

  test("Confirm Previous and Next skip rows that go to a list or a settings page and rows that aren't links", async ({
    context,
    page,
  }) => {
    const w = await world();
    await signIn(context, w.recipient.email);
    await openNotifications(page);
    await clickRow(page, w.text.post);
    await expect(position(page, 3)).toBeVisible();
    // Up from the post skips the row that isn't a link and the list row.
    await DIALOG(page).getByRole("button", { name: "Previous" }).click();
    await expect(page).toHaveURL(new RegExp(`notification=${w.ids.order}`));
    await DIALOG(page).getByRole("button", { name: "Previous" }).click();
    await expect(page).toHaveURL(new RegExp(`notification=${w.ids.task}`));
    await expect(position(page, 1)).toBeVisible();
  });

  test("Confirm a row to a list still goes to its page with no panel, and a row that isn't a link opens nothing", async ({
    context,
    page,
  }) => {
    const w = await world();
    await signIn(context, w.recipient.email);
    await openNotifications(page);
    await clickRow(page, w.text.plain);
    await expect(DIALOG(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/notifications/);
    await clickRow(page, w.text.list);
    await expect(page).toHaveURL((url) => url.pathname === "/tasks");
    await expect(DIALOG(page)).toHaveCount(0);
  });

  for (const how of ["Escape", "Back"] as const) {
    test(`Confirm ${how} closes the notifications panel, drops the notification from the address and returns focus to its row`, async ({
      context,
      page,
    }) => {
      const w = await world();
      await signIn(context, w.recipient.email);
      await openNotifications(page);
      await clickRow(page, w.text.order);
      await expect(DIALOG(page)).toBeVisible();
      if (how === "Escape") await page.keyboard.press("Escape");
      else await back(page);
      await expect(DIALOG(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/notification=/);
      await expectFocusIn(row(page, w.text.order));
    });
  }

  test("Confirm a shared notifications link opens the panel straight away", async ({
    context,
    page,
  }) => {
    const w = await world();
    await signIn(context, w.recipient.email);
    await page.goto(`/notifications?notification=${w.ids.order}`);
    await expect(DIALOG(page)).toBeVisible();
    await expect(
      DIALOG(page).getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", w.targets.order);
  });

  test("Confirm another member's notification in the address opens nothing", async ({
    context,
    page,
  }) => {
    const mine = await world();
    const theirs = await world();
    await signIn(context, mine.recipient.email);
    await page.goto(`/notifications?notification=${theirs.ids.task}`);
    await expect(row(page, mine.text.task)).toBeVisible();
    await expect(DIALOG(page)).toHaveCount(0);
  });
});

test("Confirm on a phone a task notification opens the task's page with no panel", async ({
  context,
  page,
}) => {
  const w = await world();
  await signIn(context, w.recipient.email);
  await openNotifications(page);
  await clickRow(page, w.text.task);
  await expect(page).toHaveURL(
    (url) => url.pathname === w.targets.task && !url.search,
  );
  await expect(DIALOG(page)).toHaveCount(0);
});

// The other records a notification can open in the panel. Each needs someone
// who may see that record, so each test makes its own record and the member
// it is sent to. The executive board member is a seeded one that other tests
// read too, so the notification made for them is removed afterwards.
const sentToSeeded: string[] = [];
test.afterEach(async () => {
  await sql("delete from notifications where id = any($1::uuid[])", [
    sentToSeeded.splice(0),
  ]);
});

async function openFromNotifications(
  context: Parameters<typeof signIn>[0],
  page: Page,
  who: { email: string; memberId: string },
  target: string,
  heading: string | RegExp,
  seeded = false,
) {
  const text = `Opens ${target} ${tag()}.`;
  const id = await note(who, { text, href: target, ago: 30_000 });
  if (seeded) sentToSeeded.push(id);
  await signIn(context, who.email);
  await openNotifications(page);
  await clickRow(page, text);
  await expect(page).toHaveURL(new RegExp(`notification=${id}`));
  const panel = DIALOG(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: heading })).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Open full page" }),
  ).toHaveAttribute("href", target);
}

test.describe(
  "details panel from Notifications, other records",
  { tag: "@desktop" },
  () => {
    test("Confirm a form submission notification opens the submission in the panel for an officer who approves form answers", async ({
      context,
      page,
    }) => {
      const officer = await makeFormOfficer();
      const a = await newAudience();
      const task = await makeFormTask({
        officer,
        members: [a.member],
        questions: [],
      });
      await insertSubmission(task.id, a.member, {});
      await openFromNotifications(
        context,
        page,
        { email: officer.email, memberId: officer.id },
        `/tasks/${task.id}/members/${a.member.id}`,
        new RegExp(`${task.title}|${a.member.lastName}`),
      );
    });

    test("Confirm a Close event notification opens the Close event page in the panel", async ({
      context,
      page,
    }) => {
      const closer = await officer(`Closer${tag()}`, "close-events");
      const ev = await endedEvent(closer.id);
      await openFromNotifications(
        context,
        page,
        { email: closer.email, memberId: closer.id },
        `/events/${ev.id}/close`,
        "Close event",
      );
    });

    test("Confirm a member's account notification opens it in the panel for a Treasurer", async ({
      context,
      page,
    }) => {
      const treasurer = await makeTreasurer(`Treasurer${tag()}`);
      const owing = await makeMember({
        lastName: `Owing${tag()}`,
        signIn: true,
      });
      await openFromNotifications(
        context,
        page,
        { email: treasurer.email, memberId: treasurer.id },
        `/money/members/${owing.id}`,
        new RegExp(owing.lastName),
      );
    });

    test("Confirm a message report notification opens the report in the panel for an executive board member", async ({
      context,
      page,
    }) => {
      const report = await makeReport();
      try {
        const exec = await memberByEmail(SEEDED.exec);
        await openFromNotifications(
          context,
          page,
          { email: SEEDED.exec, memberId: exec.id },
          `/message-reports/${report.id}`,
          `Report about ${report.reported.name}`,
          true,
        );
      } finally {
        await removeReports();
      }
    });
  },
);
