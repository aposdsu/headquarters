import { createTask } from "../../server/actions/tasks.ts";
import { getDb } from "../../server/db/index.ts";
import { memberAccountTypes } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { focusRings, reachByKeyboard } from "./focus-ring-helpers";
import { officerWith, query } from "./officer-table-helpers";
import { makeAccountType, THIS_TERM } from "./roster-helpers";
import { needsDatabase, shot } from "./shell-helpers";
import {
  DAY,
  END_MESSAGE,
  dayLabel,
  earlierToday,
  earlyInWeek,
  iconColor,
  itemRows,
  itemTexts,
  main,
  makeMember,
  middayAgo,
  note,
  noteMany,
  openNotifications,
  openSeededToday,
  paintedBackground,
  readStates,
  row,
  rows,
  scrollToEnd,
  startInBackground,
  twoHoursAgoIsToday,
} from "./notifications-helpers";

// The notifications page's list.
//
// - An announcement row has NO "Banner" and NO "Pop-up" label (those are for
//   Manage announcements). Only the megaphone's colour by banner tone, an
//   attention "Important" label for an Important one with no banner, and a
//   default "Exec board" label are tested, and that the other two labels never show.
// - Rows scrolled past STAY on the page (one endless list, no windowing), so
//   there is no test of a row cap. After several batches the earliest rows
//   are still on the page and the scroll position never jumps.
//
// Assumed markup: see notifications-helpers.ts. The list has aria-busy="true" while a
// batch loads and a polite live region saying "Loaded 50 older notifications."

needsDatabase();

const y = async (target: ReturnType<typeof row>) =>
  (await target.boundingBox())!.y;

test("Confirm all of the member's notifications show newest first under Today, Yesterday, Earlier this week and Older, today's with how long ago, older ones with the day, and the very end says That's everything from the last 12 months", async ({
  context,
  page,
}, info) => {
  let recent = false;
  let forty = new Date();
  await openSeededToday(context, page, async (m) => {
    recent = twoHoursAgoIsToday();
    await note(m, {
      text: "Today one.",
      ...(recent ? { ago: 2 * 60 * 60_000 } : { createdAt: earlierToday(1) }),
    });
    await note(m, { text: "Yesterday one.", createdAt: middayAgo(1) });
    await note(m, { text: "Two days one.", createdAt: middayAgo(2) });
    forty = middayAgo(40);
    await note(m, { text: "Forty days one.", createdAt: forty });
    await note(m, { text: "Eleven months one.", createdAt: middayAgo(330) });
    await note(m, {
      text: "Too old one.",
      createdAt: new Date(Date.now() - 400 * DAY),
    });
  });

  const heading = (name: string) => main(page).getByText(name, { exact: true });
  await expect(heading("Today")).toBeVisible();
  await expect(heading("Yesterday")).toBeVisible();
  await expect(heading("Older")).toBeVisible();

  // Newest first, each under its heading.
  const order = [
    await y(heading("Today")),
    await y(row(page, "Today one.")),
    await y(heading("Yesterday")),
    await y(row(page, "Yesterday one.")),
    await y(row(page, "Two days one.")),
    await y(heading("Older")),
    await y(row(page, "Forty days one.")),
    await y(row(page, "Eleven months one.")),
  ];
  expect(order, "headings and rows run top to bottom, newest first").toEqual(
    [...order].sort((a, b) => a - b),
  );
  if (!earlyInWeek()) {
    await expect(heading("Earlier this week")).toBeVisible();
    expect(await y(heading("Earlier this week"))).toBeLessThan(
      await y(row(page, "Two days one.")),
    );
  }

  if (recent) await expect(row(page, "Today one.")).toContainText("2h ago");
  await expect(row(page, "Forty days one.")).toContainText(dayLabel(forty));

  // Twelve months: the older one isn't shown, and the end says so.
  await expect(row(page, "Too old one.")).toHaveCount(0);
  await expect(page.getByText(END_MESSAGE)).toBeVisible();
  expect(await y(page.getByText(END_MESSAGE))).toBeGreaterThan(
    await y(row(page, "Eleven months one.")),
  );
  await shot(page, info, "list-grouped");
});

test("Confirm each keyboard stop in a notification's row shows one focus ring: its row's on the link, and their own on its buttons", async ({
  context,
  page,
}, info) => {
  const text =
    "A spot opened for the beach cleanup on Saturday morning, and it is held for you until Friday at noon.";
  await openSeededToday(context, page, async (m) => {
    await note(m, { text, actions: ["accept-spot", "decline-spot"] });
  });
  const item = row(page, text);
  const link = item.getByRole("link", { name: text });
  const outline = (target: typeof item) =>
    target.evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });

  // Away and back with the keyboard, so the link is reached the way Tab does.
  await link.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(link).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();

  await expect
    .poll(() => outline(item))
    .toEqual({ style: "solid", width: "2px" });
  await expect.poll(async () => (await outline(link)).style).toBe("none");
  await expect.poll(() => focusRings(page)).toEqual(["around it"]);
  await shot(page, info, "notification-row-focus");

  for (const name of ["Accept spot", "Decline", "More for this notification"]) {
    await reachByKeyboard(page, item.getByRole("button", { name }));
    await expect
      .poll(() => focusRings(page), { message: name })
      .toEqual(["its own"]);
    await expect.poll(async () => (await outline(item)).style).toBe("none");
  }
});

test("Confirm a member with no notifications sees No notifications yet and what HQ will tell them", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await openNotifications(page);
  await expect(page.getByText("No notifications yet")).toBeVisible();
  await expect(
    page.getByText(
      "The app tells you here when an event, task or payment needs you.",
    ),
  ).toBeVisible();
  await expect(page.getByText(END_MESSAGE)).toHaveCount(0);
});

test("Confirm the first 50 come with the page itself, scrolling loads 50 older at a time with the list busy while it loads, nothing scrolled past leaves the page, and the end has no Show more", async ({
  context,
  page,
}, info) => {
  test.setTimeout(90_000);
  const m = await makeMember();
  await noteMany(m, 130);
  await signIn(context, m.email);

  // The page works without JavaScript: the server's HTML holds the first 50.
  const html = await (await context.request.get("/notifications")).text();
  expect(html).toContain("Item 001.");
  expect(html).toContain("Item 050.");
  expect(html).not.toContain("Item 051.");

  // Slow every batch so the busy state can be seen.
  await page.route(/\/api\/notifications/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await openNotifications(page);
  expect(await itemRows(page).count()).toBeGreaterThanOrEqual(50);
  await expect(row(page, "Item 130.")).toHaveCount(0);

  await itemRows(page).last().scrollIntoViewIfNeeded();
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  await expect(page.getByText("Loaded 50 older notifications.")).toBeAttached();
  await expect(row(page, "Item 051.")).toBeAttached();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await scrollToEnd(page);
  await expect(itemRows(page)).toHaveCount(130);
  // Rows scrolled past are still on the page, in order.
  await expect(row(page, "Item 001.")).toBeAttached();
  expect(await itemTexts(page)).toEqual(
    Array.from(
      { length: 130 },
      (_, i) => `Item ${String(i + 1).padStart(3, "0")}.`,
    ),
  );
  await expect(page.getByText(END_MESSAGE)).toBeVisible();
  await expect(page.getByRole("button", { name: /show more/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^(Next|Page \d)/ })).toHaveCount(
    0,
  );
  await shot(page, info, "list-at-the-end");
});

test("Confirm the scroll position never jumps when a batch loads", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await noteMany(m, 110);
  await signIn(context, m.email);
  await openNotifications(page);

  const anchor = row(page, "Item 040.");
  await anchor.scrollIntoViewIfNeeded();
  const handle = (await anchor.elementHandle())!;
  // Watch the row's place on screen through the loading of the next batch.
  const drift = await page.evaluate(async (el) => {
    const tops: number[] = [];
    const until = performance.now() + 3000;
    while (performance.now() < until) {
      tops.push(el.getBoundingClientRect().top);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return Math.max(...tops) - Math.min(...tops);
  }, handle);
  expect(
    drift,
    "the row stayed where it was while batches loaded",
  ).toBeLessThanOrEqual(2);
  await expect(row(page, "Item 060.")).toBeAttached();
});

test("Confirm an announcement's row is styled by its banner's tone or its priority, with an Important and an Exec board label as they apply and never a Banner or Pop-up label", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const announce = (
    text: string,
    ago: number,
    a: {
      tone: "urgent" | "warning" | "notice" | null;
      priority?: "standard" | "important";
      popup?: boolean;
      execBoard?: boolean;
    },
  ) =>
    note(m, {
      text,
      ago,
      category: "announcements",
      kind: "announcement",
      icon: "megaphone",
      announcement: {
        priority: "standard",
        popup: false,
        execBoard: false,
        ...a,
      },
    });
  await announce("Urgent one.", 60_000, { tone: "urgent", popup: true });
  await announce("Warning one.", 120_000, { tone: "warning" });
  await announce("Notice one.", 180_000, { tone: "notice" });
  await announce("Important one.", 240_000, {
    tone: null,
    priority: "important",
  });
  await announce("Standard one.", 300_000, { tone: null, popup: true });
  await announce("Board one.", 360_000, { tone: null, execBoard: true });
  await signIn(context, m.email);
  await openNotifications(page);

  const colour = async (text: string) => iconColor(row(page, text));
  const [urgent, warning, notice, important, standard] = [
    await colour("Urgent one."),
    await colour("Warning one."),
    await colour("Notice one."),
    await colour("Important one."),
    await colour("Standard one."),
  ];
  expect(important, "Important without a banner uses the Warning colour").toBe(
    warning,
  );
  expect(
    new Set([urgent, warning, notice, standard]).size,
    "each tone has its own colour",
  ).toBe(4);

  await expect(
    row(page, "Important one.").getByText("Important", { exact: true }),
  ).toBeVisible();
  for (const text of [
    "Urgent one.",
    "Warning one.",
    "Notice one.",
    "Standard one.",
    "Board one.",
  ])
    await expect(
      row(page, text).getByText("Important", { exact: true }),
    ).toHaveCount(0);
  await expect(
    row(page, "Board one.").getByText("Exec board", { exact: true }),
  ).toBeVisible();
  await expect(
    row(page, "Standard one.").getByText("Exec board", { exact: true }),
  ).toHaveCount(0);
  await expect(main(page).getByText(/^(Banner|Pop-up)$/)).toHaveCount(0);
  await shot(page, info, "announcement-rows");
});

test("Confirm a held spot has Accept spot and Decline in its row, using one swaps the buttons for a line saying what happened, marks it read and keeps the row in place", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const spot = ["accept-spot", "decline-spot"] as const;
  const newer = await note(m, {
    text: "Spot at Newer night.",
    ago: 60_000,
    actions: [...spot],
  });
  const older = await note(m, {
    text: "Spot at Older night.",
    ago: 300_000,
    actions: [...spot],
  });
  const task = await note(m, {
    text: "New task: Pay dues.",
    ago: 600_000,
    category: "tasks",
    kind: "task-added",
    icon: "list-checks",
    actions: ["mark-done"],
  });
  await signIn(context, m.email);
  // In the background, so opening the page marks nothing: only the buttons do.
  await startInBackground(page);
  await openNotifications(page);

  const accept = (text: string) =>
    row(page, text).getByRole("button", { name: "Accept spot" });
  await expect(accept("Spot at Newer night.")).toBeVisible();
  await expect(
    row(page, "Spot at Newer night.").getByRole("button", { name: "Decline" }),
  ).toBeVisible();
  await expect(
    row(page, "New task: Pay dues.").getByRole("button", {
      name: "Mark as done",
    }),
  ).toBeVisible();
  expect(
    await paintedBackground(accept("Spot at Newer night.")),
    "only the newest held spot's Accept is green",
  ).not.toBe(await paintedBackground(accept("Spot at Older night.")));
  expect(await readStates([newer, older, task])).toEqual({
    [newer]: false,
    [older]: false,
    [task]: false,
  });

  const before = await y(row(page, "Spot at Older night."));
  await accept("Spot at Newer night.").click();
  await expect(row(page, "Spot at Newer night.")).toContainText(
    "You accepted the spot.",
  );
  await expect(
    row(page, "Spot at Newer night.").getByRole("button", {
      name: /^(Accept spot|Decline)$/,
    }),
  ).toHaveCount(0);
  expect(
    Math.abs((await y(row(page, "Spot at Older night."))) - before),
    "nothing moves under the thumb",
  ).toBeLessThanOrEqual(2);
  await shot(page, info, "spot-accepted");

  await row(page, "Spot at Older night.")
    .getByRole("button", { name: "Decline" })
    .click();
  await expect(row(page, "Spot at Older night.")).toContainText(
    "You declined the spot.",
  );
  await row(page, "New task: Pay dues.")
    .getByRole("button", { name: "Mark as done" })
    .click();
  await expect(row(page, "New task: Pay dues.")).toContainText(
    "Marked as done.",
  );

  expect(await readStates([newer, older, task])).toEqual({
    [newer]: true,
    [older]: true,
    [task]: true,
  });
  // The outcome is kept: the buttons don't come back.
  await page.reload();
  await expect(row(page, "Spot at Newer night.")).toContainText(
    "You accepted the spot.",
  );
  await expect(page.getByRole("button", { name: "Accept spot" })).toHaveCount(
    0,
  );
});

test("Confirm the notifications list answers only a signed-in member, and only with that member's own notifications", async ({
  context,
  page,
  request,
}) => {
  const m = await makeMember();
  const stranger = await makeMember();
  await note(m, { text: "Mine alone." });
  await note(stranger, { text: "Someone else's." });
  await signIn(context, m.email);

  const refused = await request.get("/api/notifications", { maxRedirects: 0 });
  expect([401, 403]).toContain(refused.status());

  const ok = await context.request.get("/api/notifications");
  expect(ok.status()).toBe(200);
  const body = await ok.text();
  expect(body).toContain("Mine alone.");
  expect(body).not.toContain("Someone else's.");
  await page.goto("/notifications");
  await expect(rows(page, "Someone else's.")).toHaveCount(0);
});

test("Confirm pressing Mark as done on one of a task's two notifications shows Marked as done on both, with no error", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const officer = await officerWith("create-tasks");
  const title = `Waiver ${m.memberId.slice(0, 8)}`;
  // Making the task sends the member its "New task" notification.
  const made = await createTask(
    getDb(),
    { memberId: officer.id },
    {
      title,
      termId: THIS_TERM,
      dueOn: "2099-03-19",
      audience: { memberIds: [m.memberId] },
    },
  );
  if (!made.ok) throw new Error(`Adding a task failed: ${made.error}`);
  await note(m, {
    text: `${title} is due in 3 days.`,
    category: "tasks",
    kind: "task-due",
    icon: "clock",
    href: `/tasks/${made.data.id}`,
    actions: ["mark-done"],
  });
  await signIn(context, m.email);
  await startInBackground(page);
  await openNotifications(page);

  const added = row(page, `New task: ${title}`);
  const due = row(page, `${title} is due`);
  const button = { name: "Mark as done" };
  await expect(added.getByRole("button", button)).toBeVisible();
  await expect(due.getByRole("button", button)).toBeVisible();

  await added.getByRole("button", button).click();
  for (const one of [added, due]) {
    await expect(one).toContainText("Marked as done.");
    await expect(one.getByRole("button", button)).toHaveCount(0);
  }
  await expect(page.getByText(/couldn.t|went wrong|try again/i)).toHaveCount(0);
  await shot(page, info, "task-marked-done-on-both-rows");

  await page.reload();
  for (const one of [added, due]) {
    await expect(one).toContainText("Marked as done.");
  }
});

test("Confirm pressing Mark as done for a task that isn't the member's anymore says so and takes the button from every notification about it", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const officer = await officerWith("create-tasks");
  const tag = m.memberId.slice(0, 8);
  const type = await makeAccountType(`Leaving ${tag}`);
  await getDb().insert(memberAccountTypes).values({
    memberId: m.memberId,
    termId: THIS_TERM,
    accountTypeId: type.id,
  });
  const title = `Roster ${tag}`;
  const made = await createTask(
    getDb(),
    { memberId: officer.id },
    {
      title,
      termId: THIS_TERM,
      dueOn: "2099-03-19",
      audience: { accountTypeIds: [type.id] },
    },
  );
  if (!made.ok) throw new Error(`Adding a task failed: ${made.error}`);
  await note(m, {
    text: `${title} is due in 3 days.`,
    category: "tasks",
    kind: "task-due",
    icon: "clock",
    href: `/tasks/${made.data.id}`,
    actions: ["mark-done"],
  });
  await signIn(context, m.email);
  await startInBackground(page);
  await openNotifications(page);

  const added = row(page, `New task: ${title}`);
  const due = row(page, `${title} is due`);
  const button = { name: "Mark as done" };
  await expect(added.getByRole("button", button)).toBeVisible();
  await expect(due.getByRole("button", button)).toBeVisible();

  // Their account type changes while the page is open.
  await query("delete from member_account_types where member_id = $1", [
    m.memberId,
  ]);
  await added.getByRole("button", button).click();
  await expect(
    page.getByText("This task isn't for you anymore."),
  ).toBeVisible();
  for (const one of [added, due]) {
    await expect(one.getByRole("button", button)).toHaveCount(0);
    await expect(one).not.toContainText("Marked as done.");
  }
  await shot(page, info, "task-not-for-you");
  await page.reload();
  await expect(added).toBeVisible();
  await expect(page.getByRole("button", button)).toHaveCount(0);
});
