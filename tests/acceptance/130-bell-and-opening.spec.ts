import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { isPhone, needsDatabase, shot } from "./37-shell-helpers";
import {
  bell,
  bellName,
  main,
  makeMember,
  markRead,
  note,
  openNotifications,
  paintedBackground,
  readStates,
  row,
} from "./130-helpers";

// Ticket 130, the bell and opening the notifications page (criteria 1 to 3 and
// 5). The list's own rows are in 130-list.spec.ts, live updates and the
// background rule in 130-live.spec.ts, the filter in 130-filter.spec.ts.
//
// Words and rules come from DESIGN.md > Components > Bell and notifications
// (2026-12-09), which is newer than the ticket: the bell's aria-label says the
// count ("Notifications, 3 new"), "99+" over 99, and the page has no back
// button or "Home /" path. Each test makes its own member and notifications.

needsDatabase();

test("Confirm the bell's name says how many notifications arrived since the member last opened the page, on any page, and the number comes with the page load", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await note(m, { text: "First one." });
  await note(m, { text: "Second one." });
  await note(m, { text: "Third one." });
  await signIn(context, m.email);

  await page.clock.install();
  await page.goto("/");
  await expect(bell(page)).toHaveAttribute(
    "aria-label",
    "Notifications, 3 new",
  );
  await expect(bell(page)).toHaveAttribute("href", "/notifications");
  await expect(bell(page).getByText("3", { exact: true })).toBeVisible();
  await shot(page, info, "bell-with-three-new");

  // Nothing checks on a timer: a fourth one is counted only when a page loads.
  await note(m, { text: "Fourth one." });
  await page.clock.fastForward(10 * 60_000);
  await page.waitForTimeout(500);
  expect(await bellName(page)).toBe("Notifications, 3 new");
  await page.reload();
  expect(await bellName(page)).toBe("Notifications, 4 new");
});

test("Confirm the bell has no badge and is just named Notifications when nothing is new", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/");
  await expect(bell(page)).toHaveAttribute("aria-label", "Notifications");
  await expect(bell(page).getByText(/\d/)).toHaveCount(0);
});

test("Confirm more than 99 new notifications show 99+ on the bell", async ({
  context,
  page,
}) => {
  test.setTimeout(60_000);
  const m = await makeMember();
  await Promise.all(
    Array.from({ length: 100 }, (_, i) => note(m, { text: `Bulk ${i}.` })),
  );
  await signIn(context, m.email);
  await page.goto("/");
  await expect(bell(page).getByText("99+", { exact: true })).toBeVisible();
  expect(await bellName(page)).toMatch(/^Notifications, .+ new$/);
});

test("Confirm the bell sits in the sidebar's top row on a desktop and in the app bar's right side on a phone", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/");
  const box = (await bell(page).boundingBox())!;
  expect(box, "the bell is on the page").not.toBeNull();
  if (isPhone(page)) {
    expect(box.y, "in the app bar").toBeLessThan(64);
    expect(box.x, "on the right, before the avatar").toBeGreaterThan(195);
  } else {
    expect(box.x, "in the sidebar").toBeLessThan(280);
    expect(box.y, "in its top row").toBeLessThan(56);
  }
});

test("Confirm pressing the bell opens the notifications page as one list, with no tabs, no Mark all as read, no back button and no Home path, and the bell shows as current", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await note(m, { text: "Pay the fee." });
  await signIn(context, m.email);
  await page.goto("/");

  await bell(page).click();
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(
    page.getByRole("heading", { name: "Notifications", level: 1 }),
  ).toBeVisible();
  await expect(row(page, "Pay the fee.")).toBeVisible();

  await expect(bell(page)).toHaveAttribute("aria-current", "page");
  const here = main(page);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText(/^(Unread|All)$/)).toHaveCount(0);
  await expect(page.getByText("Mark all as read")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /show more/i })).toHaveCount(0);
  await expect(here.getByRole("link", { name: /^(Home|Back)/i })).toHaveCount(
    0,
  );
  await expect(here.getByRole("button", { name: /^Back/i })).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: /breadcrumb/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Notification settings" }),
  ).toHaveAttribute("href", "/settings/notifications");
  await shot(page, info, "notifications-page-chrome");
});

test("Confirm each row links to what it is about, and a row with no destination is not a link", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await note(m, { text: "Goes to settings.", href: "/settings", ago: 60_000 });
  await note(m, { text: "Goes nowhere.", href: null, ago: 120_000 });
  await signIn(context, m.email);
  await openNotifications(page);

  await expect(page.getByRole("link", { name: /Goes nowhere\./ })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: /Goes to settings\./ }),
  ).toHaveAttribute("href", "/settings");
  await row(page, "Goes to settings.").getByText("Goes to settings.").click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("Confirm opening the page marks every notification it shows read and clears the badge, the new ones keep the new styling until the member leaves, and the next visit shows them as read", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const old = await note(m, { text: "Old and read.", ago: 3 * 60 * 60_000 });
  await markRead(m, [old]);
  const a = await note(m, { text: "New one A.", ago: 2 * 60_000 });
  const b = await note(m, { text: "New one B.", ago: 1 * 60_000 });
  await signIn(context, m.email);

  await page.goto("/");
  expect(await bellName(page)).toBe("Notifications, 2 new");

  await openNotifications(page);
  await expect(row(page, "New one A.")).toBeVisible();
  await expect
    .poll(() => readStates([old, a, b]))
    .toEqual({ [old]: true, [a]: true, [b]: true });

  // What was new keeps the new styling while the member stays on the page.
  const read = await paintedBackground(row(page, "Old and read."));
  const fresh = await paintedBackground(row(page, "New one A."));
  expect(fresh, "a new row looks different from a read one").not.toBe(read);
  expect(await paintedBackground(row(page, "New one B."))).toBe(fresh);
  await shot(page, info, "new-rows-keep-their-styling");

  // The badge is cleared on the next page.
  await page.goto("/");
  expect(await bellName(page)).toBe("Notifications");

  // Next visit: all three show as read.
  await openNotifications(page);
  await expect(row(page, "New one A.")).toBeVisible();
  expect(await paintedBackground(row(page, "New one A."))).toBe(read);
  expect(await paintedBackground(row(page, "New one B."))).toBe(read);
});

test("Confirm opening a notification's link (as push and email do) marks that one read and goes to its page", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  const target = await note(m, { text: "Open me.", href: "/settings" });
  const other = await note(m, { text: "Leave me.", href: "/settings" });
  const nowhere = await note(m, { text: "No page.", href: null });
  await signIn(context, m.email);

  await page.goto(`/notifications/open/${target}`);
  await expect(page).toHaveURL(/\/settings$/);
  expect(await readStates([target, other, nowhere])).toEqual({
    [target]: true,
    [other]: false,
    [nowhere]: false,
  });

  await page.goto(`/notifications/open/${nowhere}`);
  await expect(page).toHaveURL(/\/notifications$/);
  expect((await readStates([nowhere]))[nowhere]).toBe(true);
});

test("Confirm someone else's notification and an unknown one open HQ's not found page and change nothing", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  const stranger = await makeMember();
  const theirs = await note(stranger, { text: "Not yours." });
  await signIn(context, m.email);

  for (const id of [theirs, randomUUID()]) {
    const response = await page.goto(`/notifications/open/${id}`);
    expect(response?.status()).toBe(404);
  }
  expect((await readStates([theirs]))[theirs]).toBe(false);
});

test("Confirm someone not signed in who opens a notification's link goes to sign-in, remembering the link", async ({
  page,
}) => {
  const id = randomUUID();
  await page.goto(`/notifications/open/${id}`);
  const url = new URL(page.url());
  expect(url.pathname).toBe("/");
  expect(url.searchParams.get("next")).toBe(`/notifications/open/${id}`);
});

test("Confirm a notification about something the member can no longer see opens a page that says it is no longer available", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await note(m, { text: "Gone event.", href: `/events/${randomUUID()}` });
  await signIn(context, m.email);
  await openNotifications(page);

  await row(page, "Gone event.").getByText("Gone event.").click();
  await expect(page.getByText(/no longer available/i)).toBeVisible();
  await shot(page, info, "no-longer-available");
});
