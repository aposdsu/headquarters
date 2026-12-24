import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { control, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  bellName,
  closeFilter,
  comeBack,
  makeMember,
  markRead,
  note,
  noteMany,
  openFilter,
  openNotifications,
  paintedBackground,
  readStates,
  row,
  showPage,
  startInBackground,
} from "./notifications-helpers";

// An open notifications page: new ones arrive
// live, and nothing is marked read unless the page is visible and its window
// has focus. HQ checks every 30 seconds while the page is visible AND at once
// when the tab becomes visible or the window gains focus (visibilitychange and
// focus events). A background tab is simulated by overriding
// document.visibilityState, document.hidden and document.hasFocus before the
// page loads (startInBackground in notifications-helpers.ts).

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

test.describe("while a check is still going", () => {
  // The first check's answer is held back here, and a page the service worker
  // has can ask HQ without Playwright seeing it.
  test.use({ serviceWorkers: "block" });

  test("Confirm coming back while a check for new notifications is still going shows what arrived after that check looked", async ({
    context,
    page,
  }) => {
    test.skip(!isPhone(page), "Coming back doesn't depend on the width");
    const m = await makeMember();
    await note(m, { text: "Already here.", ago: 3_600_000 });
    await signIn(context, m.email);

    let asked = 0;
    const firstRead = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route(/\/api\/notifications(\?|$)/, async (route) => {
      asked += 1;
      if (asked > 1) return route.continue();
      // Read from the database now, and answer only when released.
      const response = await route.fetch();
      firstRead.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    await openNotifications(page);
    await expect(row(page, "Already here.")).toBeVisible();
    await firstRead.promise;

    await note(m, { text: "Arrived during the check." });
    // A visibility and a focus event within 100 ms of a check starting count as
    // the same return, so come back clearly later than that.
    const read = await page.evaluate(() => performance.now());
    await page.waitForFunction((from) => performance.now() - from > 150, read);
    await comeBack(page);
    release.resolve();
    await expect(row(page, "Arrived during the check.")).toBeVisible();

    // With no check going, one return (both its events) asks once.
    const before = asked;
    const later = await page.evaluate(() => performance.now());
    await page.waitForFunction((from) => performance.now() - from > 150, later);
    await note(m, { text: "Arrived afterwards." });
    await comeBack(page);
    await expect(row(page, "Arrived afterwards.")).toBeVisible();
    // Working the filter gives a second request time to be seen.
    await openFilter(page);
    expect(asked - before, "one check for one return").toBe(1);
    await closeFilter(page);
  });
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
  // What the page asks of HQ to mark rows read (a server action) or to look for
  // new ones.
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.headers()["next-action"] || r.url().includes("/api/notifications"))
      asked.push(r.url());
  });
  // Opening the filter proves the page's scripts are running, so anything they
  // were going to send on their own has been sent.
  const stayedQuiet = async () => {
    await openFilter(page);
    await closeFilter(page);
    expect(asked, "a hidden page sends nothing").toEqual([]);
  };
  await openNotifications(page);
  await expect(row(page, "Background A.")).toBeVisible();
  await stayedQuiet();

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
  await stayedQuiet();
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
