import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, needsDatabase, openMenu, shot } from "./shell-helpers";
import {
  makeAudience,
  makeBoardMember,
  makePoster,
  tag,
  toAccountTypes,
} from "./announcements-helpers";
import {
  delayWindow,
  dismissal,
  endWindow,
  hushOthers,
  makeReaderWithPassword,
  markSeen,
  memberIdOf,
  nextPopup,
  popupClose,
  popupFor,
  popupWindow,
  previousPopup,
  remove,
  seed,
  settle,
  signInWithForm,
  visit,
  popupX,
} from "./announcements-banners-helpers";

// Pop-ups, screens: the one window "News from the chapter" that opens when a
// member opens HQ, how it pages and closes, what marks a pop-up seen, which
// pop-ups never show, and when in a visit it opens. The form's section for a
// pop-up is in announcements-banners.spec.ts, what the actions accept in
// announcements-banners-popups.test.ts, and the wait past onboarding in
// announcements-popups-onboarding.spec.ts.
//
// A pop-up opens a window over the page, which hides the page from a test that
// looks it up by role. Every test here makes its own account type and readers,
// and the executive board's pop-up is marked seen for every board member and
// admin the test didn't make before anyone loads a page, then deleted
// (announcements-banners-helpers.ts).
//
// A visit is one browser tab: a new tab, or a new browser, is opening HQ; a
// later page in the same tab is not. Nothing can be waited for to prove a
// window never opens, so such a test waits for the page's requests to settle
// and then looks.
//
// Manual checks: the window as a 560px dialog on tablet and desktop and as the
// bottom sheet on phones, its look in dark mode, and the installed app opening
// it.

needsDatabase();

const textOf = (label: string) => `${label} ${tag()}`;

test("Confirm a member with unseen pop-ups gets one window, News from the chapter, holding all of them latest first with the poster, the audience and the text, paged by Previous, 1 of 3 and Next and the arrow keys, and focus starting on the title", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Window");
  const audience = toAccountTypes(type);
  const titles = [1, 2, 3].map((n) => textOf(`Pop-up title ${n}`));
  const bodies = [1, 2, 3].map((n) => textOf(`Pop-up body ${n}`));
  for (const [i, title] of titles.entries()) {
    await seed(poster, {
      text: textOf(`News ${i + 1}`),
      audience,
      ...popupFor(title, bodies[i]!),
    });
  }

  await signIn(context, readers[0]!.email);
  await page.goto("/");
  const window = popupWindow(page);
  await expect(window).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(window.getByRole("heading", { name: titles[2]! })).toBeFocused();
  await expect(window).toContainText(`Pat ${poster.lastName}`);
  await expect(window).toContainText(type.plural);
  await expect(window).toContainText(bodies[2]!);
  const count = (n: number) => window.getByText(`${n} of 3`, { exact: true });
  await expect(count(1)).toBeVisible();
  await expect(previousPopup(page)).toBeDisabled();
  await shot(page, testInfo, "popup-window");

  await click(nextPopup(page));
  await expect(count(2)).toBeVisible();
  await expect(window.getByRole("heading", { name: titles[1]! })).toBeVisible();
  await expect(window).toContainText(bodies[1]!);
  await expect(window).not.toContainText(bodies[2]!);

  await page.keyboard.press("ArrowRight");
  await expect(count(3)).toBeVisible();
  await expect(window.getByRole("heading", { name: titles[0]! })).toBeVisible();
  await expect(nextPopup(page)).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(count(2)).toBeVisible();
  await click(previousPopup(page));
  await expect(count(1)).toBeVisible();
});

test("Confirm a member with one unseen pop-up gets the window without paging", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Single");
  const title = textOf("Only pop-up");
  await seed(poster, {
    text: textOf("Only news"),
    audience: toAccountTypes(type),
    ...popupFor(title, "Its words."),
  });
  await signIn(context, readers[0]!.email);
  await page.goto("/");
  await expect(
    popupWindow(page).getByRole("heading", { name: title }),
  ).toBeVisible();
  await expect(previousPopup(page)).toHaveCount(0);
  await expect(nextPopup(page)).toHaveCount(0);
  await expect(popupWindow(page).getByText(/^\d+ of \d+$/)).toHaveCount(0);
});

test("Confirm Close, the x and Escape each close the window and mark every pop-up in it seen for that member on every device, whether or not they paged to it, and a click on the backdrop doesn't close it", async ({
  browser,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Closers", 3);
  const ids: string[] = [];
  for (const n of [1, 2, 3]) {
    ids.push(
      await seed(poster, {
        text: textOf(`News ${n}`),
        audience: toAccountTypes(type),
        ...popupFor(textOf(`Title ${n}`), `Words ${n}.`),
      }),
    );
  }
  const methods: [string, (page: Page) => Promise<void>][] = [
    [
      "Close",
      async (page) => {
        // Paged to the second one only: the third is marked seen too.
        await click(nextPopup(page));
        await click(popupClose(page));
      },
    ],
    ["the x", (page) => click(popupX(page))],
    ["Escape", (page) => page.keyboard.press("Escape")],
  ];

  for (const [i, [how, close]] of methods.entries()) {
    const reader = readers[i]!;
    const first = await visit(browser, reader.email, "/");
    try {
      await expect(popupWindow(first.page), how).toBeVisible();
      if (i === 0) {
        // A click on the backdrop, then a press inside the window to prove the
        // click was handled: the window is still there and nothing is marked.
        await first.page.mouse.click(5, 5);
        await click(nextPopup(first.page));
        await click(previousPopup(first.page));
        await expect(popupWindow(first.page)).toBeVisible();
        expect(await dismissal(ids[0]!, reader.id)).toBeNull();
      }
      await close(first.page);
      await expect(popupWindow(first.page), how).toBeHidden();
      for (const id of ids) {
        await expect
          .poll(() => dismissal(id, reader.id), { message: `${how}: ${id}` })
          .toMatchObject({ popupSeen: true });
      }
    } finally {
      await first.context.close();
    }

    // Opening HQ again, here or on another device, shows nothing.
    const again = await visit(browser, reader.email, "/");
    try {
      await settle(again.page);
      await expect(popupWindow(again.page), how).toHaveCount(0);
    } finally {
      await again.context.close();
    }
  }
});

test("Confirm a pop-up the member has seen, one past its Until and one that hasn't begun never show, and what is left shows once", async ({
  browser,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Never");
  const audience = toAccountTypes(type);
  const reader = readers[0]!;
  const titles = {
    seen: textOf("Seen title"),
    expired: textOf("Expired title"),
    future: textOf("Future title"),
    live: textOf("Live title"),
  };
  const make = (key: keyof typeof titles) =>
    seed(poster, {
      text: textOf(key),
      audience,
      ...popupFor(titles[key], `${key} words.`, 3),
    });
  const seenId = await make("seen");
  const expiredId = await make("expired");
  const futureId = await make("future");
  await make("live");
  await markSeen(seenId, reader.id);
  await endWindow(expiredId, "popup");
  await delayWindow(futureId, "popup");

  const first = await visit(browser, reader.email, "/");
  try {
    const window = popupWindow(first.page);
    await expect(
      window.getByRole("heading", { name: titles.live }),
    ).toBeVisible();
    for (const hidden of [titles.seen, titles.expired, titles.future]) {
      await expect(window.getByText(hidden)).toHaveCount(0);
    }
    await expect(window.getByText(/^\d+ of \d+$/)).toHaveCount(0);
    await click(popupClose(first.page));
    await expect(window).toBeHidden();
  } finally {
    await first.context.close();
  }

  const again = await visit(browser, reader.email, "/");
  try {
    await settle(again.page);
    await expect(popupWindow(again.page)).toHaveCount(0);
  } finally {
    await again.context.close();
  }
});

test("Confirm a pop-up on an executive board announcement opens only for the board and the admins, and for nobody else", async ({
  browser,
}) => {
  const poster = await makePoster();
  const board = await makeBoardMember();
  const outsider = (await makeAudience("Outside")).readers[0]!;
  const title = textOf("Board pop-up");
  const id = await seed(poster, {
    text: textOf("Board news"),
    audience: { kind: "executive-board" },
    ...popupFor(title, "For the board."),
  });
  await hushOthers(id, [board.id, await memberIdOf(SEEDED.admin)]);
  try {
    for (const email of [board.email, SEEDED.admin]) {
      const seen = await visit(browser, email, "/");
      try {
        const window = popupWindow(seen.page);
        await expect(
          window.getByRole("heading", { name: title }),
        ).toBeVisible();
        await expect(window).toContainText("Exec board");
        await click(popupClose(seen.page));
        await expect(window).toBeHidden();
      } finally {
        await seen.context.close();
      }
    }
    for (const email of [outsider.email, SEEDED.plain, poster.email]) {
      const away = await visit(browser, email, "/");
      try {
        await settle(away.page);
        await expect(popupWindow(away.page), email).toHaveCount(0);
        await expect(away.page.getByText(title)).toHaveCount(0);
      } finally {
        await away.context.close();
      }
    }
  } finally {
    await remove(poster, id);
  }
});

test("Confirm the window opens when a member opens HQ in a new tab but not on later pages of the same visit, whether they follow a link, load an address or reload", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Visit");
  const reader = readers[0]!;
  await signIn(context, reader.email);

  // The visit starts with nothing to show.
  await page.goto("/");
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);

  // A pop-up arrives while the member is on the page.
  const title = textOf("Mid-visit pop-up");
  const id = await seed(poster, {
    text: textOf("Mid-visit news"),
    audience: toAccountTypes(type),
    ...popupFor(title, "Posted during the visit."),
  });
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Events", exact: true }));
  await expect(page).toHaveURL(/\/events/);
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);
  await page.goto("/announcements");
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);
  await page.reload();
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);
  expect(await dismissal(id, reader.id)).toBeNull();

  // A new tab is opening HQ.
  const tab = await context.newPage();
  await tab.goto("/");
  await expect(
    popupWindow(tab).getByRole("heading", { name: title }),
  ).toBeVisible();
});

test("Confirm a member who signs in on the sign-in page gets the window on the first page after it", async ({
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("SignIn");
  const reader = await makeReaderWithPassword(type.id);
  const title = textOf("After sign-in");
  await seed(poster, {
    text: textOf("Sign-in news"),
    audience: toAccountTypes(type),
    ...popupFor(title, "Waiting for you."),
  });

  await page.goto("/");
  await expect(popupWindow(page)).toHaveCount(0);
  await signInWithForm(page, reader.email);
  // The window is over the page, which hides home from a lookup by role.
  await expect(
    popupWindow(page).getByRole("heading", { name: title }),
  ).toBeVisible();
  await expect(page).toHaveURL(/^[^?#]*\/(\?.*)?$/);
});
