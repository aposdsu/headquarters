// The Message reports pages and their menu entry, for the executive board and
// admins. Reports are put straight into the database (message-reports-helpers),
// and the person looking is the seeded president or system admin. The test
// server has no messages service, so removing a message can only fail here.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { cutShort, enlarge } from "./large-text-helpers";
import { sidewaysScroll } from "./layout-helpers";
import {
  deletedOn,
  makeGroupReport,
  makePerson,
  makeReport,
  memberByEmail,
  removeReports,
  sql,
  turnedOff,
} from "./message-reports-helpers";
import {
  SEEDED,
  click,
  control,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  expectMenuOrder,
  shot,
} from "./shell-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

needsDatabase();
test.skip(!switchOn("messages"), "Messages is off.");
test.afterEach(removeReports);

const LIST = "/message-reports";
const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog");
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const tab = (page: Page, name: "Open" | "Closed" | "Sending is off") => {
  const starts = new RegExp(`^${name}`);
  return main(page)
    .getByRole("link", { name: starts })
    .or(main(page).getByRole("tab", { name: starts }));
};
/** A report's row, found by who reported it: no other report has that name. */
const row = (page: Page, reporter: { name: string }) =>
  main(page).getByRole("link").filter({ hasText: reporter.name });
const title = (page: Page, text: string) =>
  page.getByRole("heading", { name: text, level: 1, exact: true });
const about = (name: string) => `Report about ${name}`;
const notHere = (page: Page) =>
  page.getByRole("heading", { name: "This is no longer available" });
const gone = (page: Page) =>
  page.getByText(/This report doesn.t exist or was deleted\./);

async function openReport(
  page: Page,
  context: BrowserContext,
  id: string,
  email: string = SEEDED.exec,
) {
  await signIn(context, email);
  await page.goto(`${LIST}/${id}`);
}

const reportRow = async (id: string) =>
  (
    await sql<{
      closed_at: Date | null;
      closed_by_member_id: string | null;
      closing_note: string | null;
      message_removed_at: Date | null;
    }>(
      `select closed_at, closed_by_member_id, closing_note, message_removed_at
       from message_reports where id = $1`,
      [id],
    )
  )[0]!;

const sendingOff = (memberId: string) =>
  sql<{ turned_off_by_member_id: string; report_id: string }>(
    `select turned_off_by_member_id, report_id from message_sending_off
     where member_id = $1`,
    [memberId],
  );

test("Confirm Message reports is last in the menu's Officer group for an admin", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    heading("Officer"),
    link("Message reports"),
    heading("Admin"),
  ]);
  const top = async (target: Locator) => (await target.boundingBox())!.y;
  const officer = await top(menu.getByText("Officer", { exact: true }));
  const admin = await top(menu.getByText("Admin", { exact: true }).first());
  let lowest = { y: 0, name: "" };
  for (const item of await menu.getByRole("link").all()) {
    if (!(await item.isVisible())) continue;
    const box = (await item.boundingBox())!;
    if (!isPhone(page) && box.x >= 280) continue;
    if (box.y > officer && box.y < admin && box.y > lowest.y) {
      lowest = { y: box.y, name: (await item.innerText()).trim() };
    }
  }
  expect(lowest.name).toBe("Message reports");
  await shot(page, testInfo, "message-reports-menu");
});

test("Confirm someone on the executive board reaches Message reports from the menu", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Message reports", exact: true }));
  await expect(title(page, "Message reports")).toBeVisible();
});

test("Confirm anyone else has no menu entry and gets the not-found page, even for their own report", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeReport();
  for (const email of [SEEDED.plain, report.reporter.email!]) {
    await context.clearCookies();
    await signIn(context, email);
    await page.goto("/");
    const menu = await openMenu(page);
    await expect(
      menu.getByRole("link", { name: "Message reports" }),
    ).toHaveCount(0);
    for (const path of [LIST, `${LIST}/${report.id}`]) {
      await page.goto(path);
      await expect(notHere(page)).toBeVisible();
      await expect(page.getByText(report.said.at(-1)!.text)).toHaveCount(0);
    }
  }
  await shot(page, testInfo, "message-reports-not-for-members");
});

test("Confirm a report about the person looking is neither listed nor counted, and its address says it doesn't exist", async ({
  context,
  page,
}, testInfo) => {
  const president = await memberByEmail(SEEDED.exec);
  const other = await makeReport();
  const mine = await makeReport({ reported: president });
  const myGroup = await makeGroupReport({ setter: president });

  await signIn(context, SEEDED.exec);
  await page.goto(LIST);
  await expect(row(page, other.reporter)).toBeVisible();
  await expect(row(page, mine.reporter)).toHaveCount(0);
  await expect(row(page, myGroup.reporter)).toHaveCount(0);
  // Read again each time: other tests add and remove reports meanwhile.
  await expect(async () => {
    await page.reload();
    const [{ count }] = (await sql<{ count: string }>(
      `select count(*) from message_reports
       where closed_at is null
         and reported_member_id is distinct from $1::uuid
         and coalesce(group_details->'name'->>'memberId', '') <> $1::text
         and coalesce(group_details->'description'->>'memberId', '') <> $1::text
         and coalesce(group_details->'photo'->>'memberId', '') <> $1::text`,
      [president.id],
    )) as [{ count: string }];
    const shown = (await tab(page, "Open").innerText()).match(/\d+/)?.[0];
    expect(shown).toBe(count);
  }).toPass();

  for (const id of [mine.id, myGroup.id, randomUUID()]) {
    await page.goto(`${LIST}/${id}`);
    await expect(gone(page)).toBeVisible();
    await expect(page.getByText(mine.said.at(-1)!.text)).toHaveCount(0);
    await expect(page.getByText(myGroup.description)).toHaveCount(0);
    await expect(control(main(page), "Back to Message reports")).toBeVisible();
  }
  await checkAccessibility(page);
  await shot(page, testInfo, "message-report-gone");
  await click(control(main(page), "Back to Message reports"));
  await expect(title(page, "Message reports")).toBeVisible();

  // Someone else who can open reports still sees it.
  await context.clearCookies();
  await openReport(page, context, mine.id, SEEDED.admin);
  await expect(title(page, about(president.name))).toBeVisible();
});

test("Confirm the list shows who was reported, what's wrong, who reported it and when, with Open and Closed tabs", async ({
  context,
  page,
}, testInfo) => {
  const open = await makeReport({ reason: "spam" });
  const closed = await makeReport({ reason: "other" });
  const president = await memberByEmail(SEEDED.exec);
  const outcome = `Talked to both ${randomUUID().slice(0, 8)}`;
  await sql(
    `update message_reports set closed_at = now(), closed_by_member_id = $2,
       closing_note = $3 where id = $1`,
    [closed.id, president.id, outcome],
  );

  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await expect(title(page, "Message reports")).toBeVisible();
  await expect(tab(page, "Open")).toContainText(/\d+/);
  const mine = row(page, open.reporter);
  await expect(mine).toContainText(open.reported.name);
  await expect(mine).toContainText("Spam or a scam");
  await expect(mine).toContainText(`Reported by ${open.reporter.name}`);
  await expect(mine).toContainText(/\d{1,2}:\d{2} [AP]M|[A-Z][a-z]{2} \d{1,2}/);
  await expect(row(page, closed.reporter)).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "message-reports-open");

  await click(tab(page, "Closed"));
  await expect(page).toHaveURL(/\?tab=closed/);
  const done = row(page, closed.reporter);
  await expect(done).toContainText(closed.reported.name);
  await expect(done).toContainText("Something else");
  await expect(done).toContainText(president.name);
  await expect(done).toContainText(outcome);
  await expect(row(page, open.reporter)).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "message-reports-closed");

  await click(tab(page, "Open"));
  await click(row(page, open.reporter));
  await expect(page).toHaveURL(new RegExp(`${LIST}/${open.id}$`));
  await expect(title(page, about(open.reported.name))).toBeVisible();
});

test("Confirm a report shows the messages with the reported one marked, its earlier wording, the facts and when it is deleted", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeReport();
  await openReport(page, context, report.id);
  await expect(title(page, about(report.reported.name))).toBeVisible();
  const thread = page.getByRole("heading", {
    name: "The message and the 10 before it",
  });
  const facts = page.getByRole("heading", { name: "About this report" });
  await expect(thread).toBeVisible();
  await expect(facts).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Actions", exact: true }),
  ).toBeVisible();

  const said = report.said.map((one) =>
    main(page).getByText(one.text, { exact: true }),
  );
  const tops: number[] = [];
  for (const one of said) {
    await expect(one).toBeVisible();
    tops.push((await one.boundingBox())!.y);
  }
  expect(tops, "oldest first").toEqual([...tops].sort((a, b) => a - b));
  const mark = main(page).getByText("Reported", { exact: true });
  await expect(mark).toHaveCount(1);
  const markY = (await mark.boundingBox())!.y;
  expect(markY, "marks the last message").toBeGreaterThan(tops[1]!);
  expect(markY).toBeLessThan(tops[2]!);
  await expect(main(page)).toContainText(
    `Before the edit: ${report.said[2]!.was}`,
  );

  await expect(main(page)).toContainText("Harassment or bullying");
  await expect(main(page)).toContainText(/What.s wrong/);
  await expect(main(page)).toContainText(/Reported by, /);
  await expect(
    main(page).getByRole("link", { name: report.reporter.name }),
  ).toHaveAttribute("href", `/members/${report.reporter.id}`);
  await expect(main(page)).toContainText("Chat with one person");
  await expect(main(page)).toContainText("Where it was said");
  await expect(main(page)).toContainText(report.note!);
  await expect(main(page)).toContainText(
    `Only the executive board and admins can open this, and the audit log records each time someone does. It's deleted on ${deletedOn(report.createdAt)}.`,
  );
  await expect(button(main(page), "Close report")).toBeVisible();
  await expect(button(main(page), "Remove the message")).toBeVisible();
  await expect(button(main(page), "Turn off sending")).toBeVisible();
  await expect(main(page)).toContainText(
    `Turning off sending stops ${report.reported.firstName} from writing, reacting or starting chats until someone turns it back on.`,
  );

  const threadBox = (await thread.boundingBox())!;
  const factsBox = (await facts.boundingBox())!;
  if (isPhone(page)) {
    expect(factsBox.y, "the facts are on top").toBeLessThan(threadBox.y);
  } else {
    expect(factsBox.x, "the facts are beside").toBeGreaterThan(
      threadBox.x + 200,
    );
  }
  await expect
    .poll(async () =>
      (
        await sql<{ action: string }>(
          "select action from audit_log where record_id = $1",
          [report.id],
        )
      ).map((entry) => entry.action),
    )
    .toContain("message-reports.open");

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `message-report-${colorScheme}`);
  }
});

test("Confirm a report can be closed with what was done, and reopened", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeReport();
  const president = await memberByEmail(SEEDED.exec);
  await openReport(page, context, report.id);
  await click(button(main(page), "Close report"));
  const box = dialog(page);
  await expect(box).toHaveAccessibleName("Close this report?");
  await expect(box).toContainText(
    "Only the people who can open reports see this.",
  );
  await expect(box).toContainText(
    `${report.reporter.firstName} is told that someone looked at the report, not what was done.`,
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "message-report-close-dialog");
  await click(button(box, "Cancel"));
  await expect(dialog(page)).toHaveCount(0);
  expect((await reportRow(report.id)).closed_at).toBeNull();

  await click(button(main(page), "Close report"));
  const outcome = `Spoke about the zindle ${randomUUID().slice(0, 8)}`;
  await dialog(page)
    .getByRole("textbox", { name: /^Action taken/ })
    .fill(outcome);
  await click(button(dialog(page), "Close report"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(main(page).getByText(/Closed by you\./)).toBeVisible();
  await expect(main(page)).toContainText(outcome);
  await expect(button(main(page), "Close report")).toHaveCount(0);
  await expect(button(main(page), "Reopen")).toBeVisible();
  const closed = await reportRow(report.id);
  expect(closed.closed_at).not.toBeNull();
  expect(closed.closed_by_member_id).toBe(president.id);
  expect(closed.closing_note).toBe(outcome);
  await shot(page, testInfo, "message-report-closed");

  await click(button(main(page), "Reopen"));
  await expect(button(main(page), "Close report")).toBeVisible();
  await expect(main(page).getByText(/Closed by you\./)).toHaveCount(0);
  await expect
    .poll(async () => (await reportRow(report.id)).closed_at)
    .toBeNull();
});

test("Confirm sending can be turned off from a report and turned back on", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeReport();
  const { id, name, firstName } = report.reported;
  const president = await memberByEmail(SEEDED.exec);
  await openReport(page, context, report.id);

  await click(button(main(page), "Turn off sending"));
  const off = dialog(page);
  await expect(off).toHaveAccessibleName(`Turn off sending for ${name}?`);
  await expect(off).toContainText(
    `${firstName} can’t write messages, react or start chats until someone turns it back on. ${firstName} sees that sending is off and is asked to talk to the executive board.`,
    { ignoreCase: false },
  );
  await expect(off).toContainText(
    `${firstName} can still read messages and use the rest of the app.`,
  );
  await expect(button(off, "Cancel")).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "message-report-turn-off-dialog");
  await click(button(off, "Turn off sending"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(main(page)).toContainText(
    `Sending is off for ${firstName} since today. ${firstName} can still read messages and use the rest of the app.`,
  );
  expect(await sendingOff(id)).toEqual([
    { turned_off_by_member_id: president.id, report_id: report.id },
  ]);
  await shot(page, testInfo, "message-report-sending-off");

  await click(button(main(page), "Turn on sending"));
  const on = dialog(page);
  await expect(on).toHaveAccessibleName(`Turn on sending for ${name}?`);
  await expect(on).toContainText(
    `${firstName} can write messages again right away.`,
  );
  await checkAccessibility(page);
  await click(button(on, "Turn on sending"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(main(page), "Turn off sending")).toBeVisible();
  expect(await sendingOff(id)).toEqual([]);
});

test("Confirm removing a message asks first, and says so and changes nothing when it can't be done", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeReport();
  const { firstName } = report.reported;
  await openReport(page, context, report.id);
  await click(button(main(page), "Remove the message"));
  const box = dialog(page);
  await expect(box).toHaveAccessibleName("Remove this message?");
  await expect(box).toContainText(
    new RegExp(
      `Everyone in the chat sees .Message removed. in its place\\. This report keeps its copy\\. ${firstName} sees that it was removed, and may guess that someone reported it\\.`,
    ),
  );
  await expect(box).toContainText(
    "The audit log records that you removed it, not what it said.",
  );
  await expect(button(box, "Cancel")).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "message-report-remove-dialog");

  // HQ is out of reach for this one attempt, whatever services are running.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await click(button(box, "Remove message"));
  await expect(
    page
      .getByText("Couldn't remove the message. Try again.", { exact: true })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "message-report-remove-failed");
  await page.unroute("**/*");
  await page.reload();
  await expect(button(main(page), "Remove the message")).toBeVisible();
  await expect(main(page).getByText(/You removed this message/)).toHaveCount(0);
  expect((await reportRow(report.id)).message_removed_at).toBeNull();
});

test("Confirm removing a message its sender deleted after the report opened says the sender had already deleted it, by name", async ({
  context,
  page,
}) => {
  const report = await makeReport();
  const { firstName } = report.reported;
  await openReport(page, context, report.id);
  await click(button(main(page), "Remove the message"));
  // The sender deletes it while the dialog is open.
  const [row] = await sql<{ messages: string | { gone: string | null }[] }>(
    "select messages from message_reports where id = $1",
    [report.id],
  );
  const messages = (
    typeof row!.messages === "string"
      ? JSON.parse(row!.messages)
      : row!.messages
  ) as { gone: string | null }[];
  messages.at(-1)!.gone = "deleted";
  await sql("update message_reports set messages = $1 where id = $2", [
    JSON.stringify(messages),
    report.id,
  ]);
  await click(button(dialog(page), "Remove message"));
  await expect(
    page
      .getByText(
        `${firstName} had already deleted this message, so there was nothing to remove.`,
        { exact: true },
      )
      .first(),
  ).toBeVisible();
  await expect(page.getByText("That message was already deleted.")).toHaveCount(
    0,
  );
  expect((await reportRow(report.id)).message_removed_at).toBeNull();
});

test("Confirm a report whose message was removed says so and doesn't offer to remove it again", async ({
  context,
  page,
}) => {
  const president = await memberByEmail(SEEDED.exec);
  const report = await makeReport({ removedBy: president });
  await openReport(page, context, report.id);
  await expect(main(page)).toContainText(
    "You removed this message from the chat today.",
  );
  await expect(main(page)).toContainText(report.said.at(-1)!.text);
  await expect(button(main(page), "Remove the message")).toHaveCount(0);
});

test("Confirm a report tags a message its sender deleted 'Deleted by sender' and one an officer removed 'Removed from the chat'", async ({
  context,
  page,
}) => {
  const reporter = await makePerson("Zoe");
  const reported = await makePerson("Ryan");
  const report = await makeReport({
    reporter,
    reported,
    said: [
      { from: reporter, text: "Sender took this back", gone: "deleted" },
      { from: reported, text: "An officer took this down", gone: "removed" },
      { from: reported, text: "Still there" },
    ],
  });
  await openReport(page, context, report.id);
  await expect(main(page).getByText("Sender took this back")).toBeVisible();
  await expect(main(page)).toContainText("Deleted by sender");
  await expect(main(page)).toContainText("Removed from the chat");
  await expect(main(page).getByText("Deleted", { exact: true })).toHaveCount(0);
  await expect(main(page).getByText("Removed", { exact: true })).toHaveCount(0);
});

test("Confirm a report about a group shows its name and description with who set each, and offers to turn off their sending", async ({
  context,
  page,
}, testInfo) => {
  const report = await makeGroupReport();
  const { name, firstName } = report.setter;
  await openReport(page, context, report.id);
  await expect(
    title(page, `Report about the group ${report.group}`),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Reported content" }),
  ).toBeVisible();
  await expect(
    main(page).getByText(report.group, { exact: true }).first(),
  ).toBeVisible();
  await expect(
    main(page).getByText(report.description, { exact: true }),
  ).toBeVisible();
  await expect(main(page).getByText(`Set by ${name}`)).toHaveCount(2);
  await expect(main(page)).toContainText(report.reporter.name);
  await expect(main(page)).toContainText(
    `It's deleted on ${deletedOn(report.createdAt)}.`,
  );
  await expect(button(main(page), "Remove the message")).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "message-report-group");

  await click(button(main(page), `Turn off sending for ${firstName}`));
  await expect(dialog(page)).toHaveAccessibleName(
    `Turn off sending for ${name}?`,
  );
  await click(button(dialog(page), "Turn off sending"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(main(page), "Turn on sending")).toBeVisible();
  expect(await sendingOff(report.setter.id)).toHaveLength(1);
});

test("Confirm a report with a very long word fits the width, also with text twice the size", async ({
  context,
  page,
}, testInfo) => {
  const reporter = await makePerson("Zoe");
  const reported = await makePerson("Ryan");
  const word = "zindleblorp".repeat(16);
  const report = await makeReport({
    reporter,
    reported,
    said: [{ from: reported, text: word, was: `${word}snorf` }],
    note: word,
  });
  await openReport(page, context, report.id);
  const fits = async (what: string) => {
    await expect(title(page, about(reported.name))).toBeVisible();
    expect(await sidewaysScroll(page), what).toBe(0);
    const text = (await main(page)
      .getByText(word, { exact: true })
      .first()
      .boundingBox())!;
    expect(text.x + text.width, what).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
    await shot(page, testInfo, what);
  };
  await fits("message-report-long-word");
  if (isPhone(page)) {
    await page.setViewportSize({ width: 320, height: 700 });
    await fits("message-report-320");
    await enlarge(page, "page");
    await fits("message-report-320-large");
    expect(await cutShort(main(page))).toEqual([]);
    await page.goto(LIST);
    await expect(row(page, reporter)).toBeVisible();
    await enlarge(page, "page");
    expect(await sidewaysScroll(page), "the list").toBe(0);
  }
});

const offRow = (page: Page, member: { name: string }) =>
  main(page).getByRole("listitem").filter({ hasText: member.name });

test("Confirm the Sending is off tab lists who can't send, and turning it on there takes the row away and moves to the next", async ({
  context,
  page,
}, testInfo) => {
  const president = await memberByEmail(SEEDED.exec);
  const first = await makePerson("Ryan");
  const next = await makePerson("Ben");
  // Later than anything another test makes, so these two stay next to each other.
  const latest = Date.now() + (365 + Math.random() * 365) * 86_400_000;
  await turnedOff(first, president, new Date(latest));
  await turnedOff(next, president, new Date(latest - 1));

  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(tab(page, "Sending is off"));
  await expect(page).toHaveURL(/\?tab=sending-off/);
  await expect(tab(page, "Sending is off")).toContainText(/\d+/);
  const mine = offRow(page, first);
  await expect(mine).toContainText(
    new RegExp(
      `Off since [A-Z][a-z]{2} \\d{1,2}, \\d{4} · Turned off by ${president.name}`,
    ),
  );
  await expect(mine.getByRole("link", { name: first.name })).toHaveAttribute(
    "href",
    new RegExp(first.id),
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "message-reports-sending-off");

  await click(button(mine, "Turn on sending"));
  const ask = dialog(page);
  await expect(ask).toHaveAccessibleName(`Turn on sending for ${first.name}?`);
  await expect(ask).toContainText(
    `${first.firstName} can write messages again right away.`,
  );
  await click(button(ask, "Turn on sending"));
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByText(`Sending is on for ${first.name}. They were told.`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(mine).toHaveCount(0);
  await expect(button(offRow(page, next), "Turn on sending")).toBeFocused();
  expect(await sendingOff(first.id)).toEqual([]);

  // Someone else turns it on first.
  await sql("delete from message_sending_off where member_id = $1", [next.id]);
  await click(button(offRow(page, next), "Turn on sending"));
  await click(button(dialog(page), "Turn on sending"));
  await expect(
    page.getByText(`Sending is already on for ${next.name}.`, { exact: true }),
  ).toBeVisible();
  await expect(offRow(page, next)).toHaveCount(0);

  // The empty state shows only when no other test has someone's sending off.
  const rows = main(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Turn on sending" }) });
  if ((await rows.count()) === 0) {
    for (const words of [
      "No members to show.",
      "Members whose sending is turned off.",
    ])
      await expect(main(page).getByText(words, { exact: true })).toBeVisible();
  }
});

test("Confirm an officer whose own sending is off doesn't see themselves under Sending is off", async ({
  context,
  page,
}) => {
  test.skip(
    isPhone(page),
    "One width: it's about who is listed, and both would change the president's row",
  );
  const president = await memberByEmail(SEEDED.exec);
  const other = await makePerson("Ryan");
  await turnedOff(president, other);
  await turnedOff(other, president);

  await signIn(context, SEEDED.exec);
  await page.goto(`${LIST}?tab=sending-off`);
  await expect(offRow(page, other)).toBeVisible();
  // Their name is also on the other row, as who turned it off.
  await expect(
    main(page)
      .getByRole("listitem")
      .getByRole("link", { name: president.name }),
  ).toHaveCount(0);
});
