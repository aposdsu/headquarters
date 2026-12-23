import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { expectNoDialog } from "./discard-helpers";
import {
  END_MESSAGE,
  bell,
  closeFilter,
  comeBack,
  earlierToday,
  filterButton,
  itemRows,
  kindBox,
  main,
  makeMember,
  middayAgo,
  note,
  noteMany,
  openFilter,
  openNotifications,
  openSeededToday,
  pickDate,
  readStates,
  row,
  scrollToEnd,
  type Member,
} from "./notifications-helpers";

// The Filter button and panel: a popover on a desktop (the
// panel's choices apply as they change; Escape closes it) and a sheet on a
// phone titled "Filter notifications" with "Clear all" and a green "Show N
// notifications" that applies them. "Kind" is a checkbox each with its count
// ("Events and sign-ups · 3"), "Only" has "Needs something from me" and
// "Important, banners and pop-ups", and "From" and "To" are Date pickers. The
// Blog checkbox only shows while the blog is on.

needsDatabase();

const spot = ["accept-spot", "decline-spot"] as const;

/** Nine notifications: 3 events, 2 tasks, 1 money, 3 announcements. */
async function seed(m: Member) {
  await note(m, {
    text: "Spot at Trivia.",
    createdAt: earlierToday(1),
    actions: [...spot],
  });
  await note(m, { text: "Beach cleanup moved.", createdAt: earlierToday(2) });
  await note(m, { text: "Yesterday's event.", createdAt: middayAgo(1) });
  const task = {
    category: "tasks",
    kind: "task-added",
    icon: "list-checks",
  } as const;
  await note(m, {
    ...task,
    text: "Task A.",
    createdAt: earlierToday(3),
    actions: ["mark-done"],
  });
  await note(m, { ...task, text: "Task B.", createdAt: earlierToday(4) });
  await note(m, {
    category: "money",
    kind: "dues",
    icon: "wallet",
    text: "Dues due.",
    createdAt: earlierToday(5),
  });
  const ann = {
    category: "announcements",
    kind: "announcement",
    icon: "megaphone",
  } as const;
  await note(m, {
    ...ann,
    text: "Important announcement.",
    createdAt: earlierToday(6),
    announcement: {
      tone: null,
      priority: "important",
      popup: false,
      execBoard: false,
    },
  });
  await note(m, {
    ...ann,
    text: "Plain announcement.",
    createdAt: earlierToday(7),
    announcement: {
      tone: null,
      priority: "standard",
      popup: false,
      execBoard: false,
    },
  });
  await note(m, {
    ...ann,
    text: "Banner announcement.",
    createdAt: earlierToday(8),
    announcement: {
      tone: "warning",
      priority: "standard",
      popup: false,
      execBoard: false,
    },
  });
}

const ALL = [
  "Spot at Trivia.",
  "Beach cleanup moved.",
  "Yesterday's event.",
  "Task A.",
  "Task B.",
  "Dues due.",
  "Important announcement.",
  "Plain announcement.",
  "Banner announcement.",
];

async function expectShown(page: Page, shown: string[]) {
  for (const text of ALL) {
    const target = row(page, text);
    if (shown.includes(text)) await expect(target, text).toBeVisible();
    else await expect(target, text).toHaveCount(0);
  }
}

test("Confirm pressing Filter offers Kind with a count for each kind, Only with Needs something from me and Important, banners and pop-ups, and From and To dates, in a sheet on a phone", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await seed(m);
  await signIn(context, m.email);
  await openNotifications(page);
  await expectShown(page, ALL);
  await expect(
    page
      .getByRole("link", { name: "Notification settings" })
      .or(page.getByRole("button", { name: "Notification settings" }))
      .first(),
  ).toBeVisible();

  await openFilter(page);
  const counts: [string, RegExp][] = [
    ["Events and sign-ups", /3/],
    ["Tasks", /2/],
    ["Money", /1/],
    ["Announcements", /3/],
  ];
  for (const [kind, count] of counts)
    await expect(kindBox(page, kind)).toHaveAccessibleName(count);
  for (const kind of ["Attendance and credit", "Members and access", "System"])
    await expect(kindBox(page, kind)).toBeVisible();
  await expect(kindBox(page, "Blog")).toHaveCount(switchOn("blog") ? 1 : 0);
  await expect(
    page.getByRole("checkbox", { name: /^Needs something from me/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /^Important, banners and pop-ups/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^From/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^To/ })).toBeVisible();
  if (isPhone(page)) {
    await expect(
      page.getByRole("dialog", { name: "Filter notifications" }),
    ).toBeVisible();
    await expect(control(page, "Clear all")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Show 9 notifications" }),
    ).toBeVisible();
  }
  await shot(page, info, "filter-panel");
});

test("Confirm choosing a kind narrows the list, the Filter button counts the filters on, no chips show, and Clear all inside the panel turns them off", async ({
  context,
  page,
}) => {
  await openSeededToday(context, page, seed);

  await openFilter(page);
  await kindBox(page, "Tasks").check();
  if (isPhone(page))
    await expect(
      page.getByRole("button", { name: "Show 2 notifications" }),
    ).toBeVisible();
  await closeFilter(page);
  await expectShown(page, ["Task A.", "Task B."]);
  await expect(filterButton(page, "Filter 1")).toBeVisible();
  await expect(
    main(page).getByRole("button", { name: /, remove$/ }),
  ).toHaveCount(0);
  await expect(main(page).getByText("Today", { exact: true })).toBeVisible();

  await openFilter(page);
  await control(page, "Clear all").click();
  await closeFilter(page);
  await expectShown(page, ALL);
  await expect(filterButton(page)).toHaveAccessibleName("Filter");
});

test("Confirm the Only choices narrow the list to rows that need something or are important, banners or pop-ups, and two filters read Filter 2", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await seed(m);
  await signIn(context, m.email);
  await openNotifications(page);

  await openFilter(page);
  await page
    .getByRole("checkbox", { name: /^Needs something from me/ })
    .check();
  await closeFilter(page);
  await expectShown(page, ["Spot at Trivia.", "Task A."]);

  await openFilter(page);
  await page
    .getByRole("checkbox", { name: /^Needs something from me/ })
    .uncheck();
  await page
    .getByRole("checkbox", { name: /^Important, banners and pop-ups/ })
    .check();
  await closeFilter(page);
  await expectShown(page, ["Important announcement.", "Banner announcement."]);

  await openFilter(page);
  await page
    .getByRole("checkbox", { name: /^Important, banners and pop-ups/ })
    .uncheck();
  await page
    .getByRole("checkbox", { name: /^Needs something from me/ })
    .check();
  await kindBox(page, "Tasks").check();
  await closeFilter(page);
  await expectShown(page, ["Task A."]);
  await expect(filterButton(page, "Filter 2")).toBeVisible();
  await shot(page, info, "filter-two-on");
});

test("Confirm From and To dates narrow the list to those days, and a phone's filter sheet with a date set closes on Escape without asking", async ({
  context,
  page,
}) => {
  await openSeededToday(context, page, seed);

  await openFilter(page);
  await pickDate(page, "From", new Date());
  await closeFilter(page);
  await expect(row(page, "Yesterday's event.")).toHaveCount(0);
  await expect(row(page, "Spot at Trivia.")).toBeVisible();

  // The panel applies as it goes, so it has nothing unsaved to ask about.
  if (isPhone(page)) {
    await openFilter(page);
    await page.keyboard.press("Escape");
    await expectNoDialog(page);
  }

  await openFilter(page);
  await control(page, "Clear all").click();
  await pickDate(page, "To", middayAgo(1));
  await closeFilter(page);
  await expectShown(page, ["Yesterday's event."]);
});

test("Confirm filters that match nothing show No notifications match these filters with Clear filters, which brings everything back", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await seed(m);
  await signIn(context, m.email);
  await openNotifications(page);

  await openFilter(page);
  await kindBox(page, "Money").check();
  await page
    .getByRole("checkbox", { name: /^Needs something from me/ })
    .check();
  await closeFilter(page);
  await expect(
    page.getByText("No notifications match these filters."),
  ).toBeVisible();
  await shot(page, info, "filter-nothing-matches");
  await control(page, "Clear filters").click();
  await expectShown(page, ALL);
  await expect(filterButton(page)).toHaveAccessibleName("Filter");
});

test("Confirm the endless list keeps loading more that match a filter, with the day headings kept, and finds matching ones older than the first batch", async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  const m = await makeMember();
  await noteMany(m, 120, { category: "events" });
  for (const n of ["One", "Two", "Three"])
    await note(m, {
      category: "tasks",
      kind: "task-added",
      icon: "list-checks",
      text: `Old task ${n}.`,
      ago: 5 * 60 * 60_000 + n.length * 1000,
    });
  await signIn(context, m.email);
  await openNotifications(page);

  await openFilter(page);
  await kindBox(page, "Tasks").check();
  await closeFilter(page);
  for (const n of ["One", "Two", "Three"])
    await expect(row(page, `Old task ${n}.`)).toBeVisible();
  await expect(itemRows(page)).toHaveCount(0);

  await openFilter(page);
  await kindBox(page, "Tasks").uncheck();
  await kindBox(page, "Events and sign-ups").check();
  await closeFilter(page);
  await scrollToEnd(page);
  await expect(itemRows(page)).toHaveCount(120);
  await expect(row(page, /Old task/)).toHaveCount(0);
  await expect(page.getByText(END_MESSAGE)).toBeVisible();
});

test("Confirm with filters on, only the notifications the page shows are marked read, and leaving and opening the page again turns the filters off", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await note(m, { text: "Already here.", ago: 3_600_000 });
  await signIn(context, m.email);
  await openNotifications(page);
  await expect(row(page, "Already here.")).toBeVisible();

  await openFilter(page);
  await kindBox(page, "Tasks").check();
  await closeFilter(page);
  await expect(filterButton(page, "Filter 1")).toBeVisible();

  const hidden = await note(m, { text: "An event the filter hides." });
  const shown = await note(m, {
    text: "A task the filter shows.",
    category: "tasks",
    kind: "task-added",
    icon: "list-checks",
  });
  await comeBack(page);
  await expect(row(page, "A task the filter shows.")).toBeVisible();
  await expect(row(page, "An event the filter hides.")).toHaveCount(0);
  await expect.poll(() => readStates([shown])).toEqual({ [shown]: true });
  await page.waitForTimeout(1000);
  expect(
    (await readStates([hidden]))[hidden],
    "a hidden row isn't marked",
  ).toBe(false);

  // Leave and come back: the filters are off.
  await page.goto("/settings");
  await bell(page).click();
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(row(page, "Already here.")).toBeVisible();
  await expect(row(page, "An event the filter hides.")).toBeVisible();
  await expect(filterButton(page)).toHaveAccessibleName("Filter");
});
