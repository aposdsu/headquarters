import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { control, needsDatabase, shot } from "./37-shell-helpers";
import {
  bellName,
  comeBack,
  makeMember,
  markRead,
  note,
  noteMany,
  openNotifications,
  paintedBackground,
  readStates,
  row,
  showPage,
  startInBackground,
} from "./130-helpers";

// Ticket 130, an open notifications page (criteria 9 and 10): new ones arrive
// live, and nothing is marked read unless the page is visible and its window
// has focus. HQ checks every 30 seconds while the page is visible AND at once
// when the tab becomes visible or the window gains focus (visibilitychange and
// focus events). A background tab is simulated by overriding
// document.visibilityState, document.hidden and document.hasFocus before the
// page loads (startInBackground in 130-helpers.ts).

needsDatabase();

const y = async (target: ReturnType<typeof row>) =>
  (await target.boundingBox())!.y;

test("Confirm a notification that arrives while the page is open appears at the top without a reload, within 30 seconds, with the new styling", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const first = await note(m, { text: "Already here.", ago: 3_600_000 });
  await markRead(m, [first]);
  await signIn(context, m.email);
  await page.clock.install();
  await openNotifications(page);
  await expect(row(page, "Already here.")).toBeVisible();

  const arrived = await note(m, { text: "Fresh arrival." });
  await page.clock.fastForward(31_000);
  await expect(row(page, "Fresh arrival.")).toBeVisible();
  expect(await y(row(page, "Fresh arrival.")), "at the top").toBeLessThan(
    await y(row(page, "Already here.")),
  );
  expect(await paintedBackground(row(page, "Fresh arrival."))).not.toBe(
    await paintedBackground(row(page, "Already here.")),
  );
  // The page is visible and focused, so it is marked read at once.
  await expect.poll(() => readStates([arrived])).toEqual({ [arrived]: true });
  await shot(page, info, "live-arrival-at-top");
});

test("Confirm coming back to the tab or focusing the window checks for new notifications at once", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await note(m, { text: "Already here.", ago: 3_600_000 });
  await signIn(context, m.email);
  await openNotifications(page);
  await expect(row(page, "Already here.")).toBeVisible();

  await note(m, { text: "While you were away." });
  await comeBack(page);
  await expect(row(page, "While you were away.")).toBeVisible();
});

test("Confirm a member scrolled down keeps their place when one arrives, and a pill counts the new ones and scrolls to the top when pressed", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await noteMany(m, 60);
  await signIn(context, m.email);
  await openNotifications(page);

  const anchor = row(page, "Item 045.");
  await anchor.scrollIntoViewIfNeeded();
  const before = await y(anchor);

  await note(m, { text: "Brand new one." });
  await comeBack(page);
  const pill = control(page, "1 new notification");
  await expect(pill).toBeVisible();
  expect(
    Math.abs((await y(anchor)) - before),
    "their place doesn't move",
  ).toBeLessThanOrEqual(2);

  await note(m, { text: "Second new one." });
  await comeBack(page);
  await expect(control(page, "2 new notifications")).toBeVisible();
  expect(Math.abs((await y(anchor)) - before)).toBeLessThanOrEqual(2);
  await shot(page, info, "new-notifications-pill");

  await control(page, "2 new notifications").click();
  await expect(row(page, "Second new one.")).toBeInViewport();
  await expect(row(page, "Brand new one.")).toBeInViewport();
  await expect(control(page, /new notifications?$/)).toHaveCount(0);
});

test("Confirm a page open in a background tab marks nothing read and the badge keeps counting until the page is visible and focused", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  const ids = [
    await note(m, { text: "Background A.", ago: 60_000 }),
    await note(m, { text: "Background B.", ago: 120_000 }),
    await note(m, { text: "Background C.", ago: 180_000 }),
  ];
  await signIn(context, m.email);
  await startInBackground(page);
  await openNotifications(page);
  await expect(row(page, "Background A.")).toBeVisible();
  await page.waitForTimeout(1500);

  const elsewhere = await context.newPage();
  await elsewhere.goto("/");
  expect(await bellName(elsewhere)).toBe("Notifications, 3 new");
  expect(await readStates(ids)).toEqual({
    [ids[0]]: false,
    [ids[1]]: false,
    [ids[2]]: false,
  });

  // One more arrives and the page is still hidden: still nothing marked.
  const late = await note(m, { text: "Background D." });
  await comeBack(page);
  await page.waitForTimeout(1000);
  expect(await readStates([...ids, late])).toEqual({
    [ids[0]]: false,
    [ids[1]]: false,
    [ids[2]]: false,
    [late]: false,
  });
  await shot(page, info, "background-page-marks-nothing");

  // Back in front: everything the page shows is marked and the badge clears.
  await showPage(page);
  await expect(row(page, "Background D.")).toBeVisible();
  await expect
    .poll(() => readStates([...ids, late]))
    .toEqual({ [ids[0]]: true, [ids[1]]: true, [ids[2]]: true, [late]: true });
  await elsewhere.goto("/");
  expect(await bellName(elsewhere)).toBe("Notifications");
});
