// The Messages bar and the small window it opens on computers, between real
// signed-in members, against the messages service running beside HQ.
import type { Locator, Page, TestInfo } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import {
  anyBox,
  box,
  browserFor,
  closeBrowsers,
  expectCount,
  follow,
  liveChat,
  liveMember,
  log,
  openChat,
  said,
  send,
  startsWith,
  tokenRequests,
  watch,
} from "./messages-live-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { settle } from "./toast-still-helpers";

needsDatabase();
// The bar is only on computers. Narrower widths are set where a test needs to
// show it isn't there.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Computers only");
  test.setTimeout(120_000);
});
test.afterEach(closeBrowsers);

/** The closed bar, with or without a count. */
const bar = (page: Page) =>
  page.getByRole("button", { name: /^Messages(, \d+ unread)?$/ });

/**
 * The open window. Privacy settings has a box that is a region named Messages
 * too, so this is the one with a Close button. Hidden ones count, because a
 * dialog over the page hides what's behind it from screen readers.
 */
const smallWindow = (page: Page, { includeHidden = false } = {}) =>
  page
    .getByRole("region", { name: "Messages", exact: true, includeHidden })
    .filter({
      has: page.getByRole("button", {
        name: "Close",
        exact: true,
        includeHidden,
      }),
    })
    .first();

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

const listHeading = (page: Page) =>
  smallWindow(page).getByRole("heading", {
    level: 2,
    name: "Messages",
    exact: true,
  });

const chatRow = (page: Page, name: string) =>
  smallWindow(page)
    .getByRole("link", { name: startsWith(name) })
    .or(smallWindow(page).getByRole("button", { name: startsWith(name) }));

const hasFocusInside = (target: Locator) =>
  target.evaluate((el) => el.contains(document.activeElement));

const boundsOf = async (target: Locator) => (await target.boundingBox())!;

async function inBothSchemes(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `${name}-${colorScheme}`);
  }
}

test("Confirm the Messages bar is at the bottom right of every page but Messages on a computer, and never on a phone or tablet", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const { page } = await browserFor(browser, testInfo, alice);

  for (const path of ["/", `/members/${bob.id}`, "/settings/privacy"]) {
    await page.goto(path);
    await expect(bar(page), path).toBeVisible();
    await expect(bar(page)).toHaveAttribute("aria-expanded", "false");
    await expect(button(page.getByRole("main"), /^Messages/)).toHaveCount(0);
    await expect(smallWindow(page), "it never opens by itself").toHaveCount(0);
  }
  await page.goto("/");
  const at = await boundsOf(bar(page));
  const screen = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: window.innerHeight,
  }));
  expect(Math.abs(at.width - 288)).toBeLessThanOrEqual(1);
  expect(Math.abs(at.height - 40)).toBeLessThanOrEqual(1);
  expect(Math.abs(screen.width - (at.x + at.width) - 24)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(screen.height - (at.y + at.height))).toBeLessThanOrEqual(1);
  await shot(page, testInfo, "messages-window-bar");

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(bar(page)).toBeVisible();
  for (const width of [1023, 768, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(bar(page), `${width}px`).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/messages");
  await expect(
    page.getByRole("heading", { level: 1, name: "Messages" }),
  ).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect(smallWindow(page)).toHaveCount(0);
});

test("Confirm on Events the closed Messages bar is not at the bottom: Messages is a button in the app bar that opens the window, and the calendar reaches the window's bottom", async ({
  browser,
}, testInfo) => {
  const [alice] = [await liveMember()];
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto("/events?view=month");
  const messages = bar(page);
  await expect(messages).toBeVisible();
  const at = await boundsOf(messages);
  const height = page.viewportSize()!.height;
  expect(at.y + at.height, "not along the bottom edge").toBeLessThan(
    height - 100,
  );
  expect(at.width, "an icon button, not the 288px bar").toBeLessThan(100);
  const calendar = await boundsOf(
    page.getByRole("region", { name: "Calendar" }),
  );
  const gap = height - (calendar.y + calendar.height);
  expect(
    gap,
    "the calendar reaches the bottom with Messages on",
  ).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(40);
  await expect(smallWindow(page)).toHaveCount(0);
  await click(messages);
  await expect(smallWindow(page)).toBeVisible();
  const opened = await boundsOf(smallWindow(page));
  expect(
    opened.y + opened.height,
    "the window opens at the bottom right",
  ).toBeGreaterThan(height - 30);
  await shot(page, testInfo, "messages-on-events");
});

test("Confirm a new message changes only the closed bar's count, the window's code loads when it's first opened, and the tab keeps one connection", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  const { sockets } = watch(b.page);
  const tokens = tokenRequests(b.page);
  const people: string[] = [];
  b.page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/messages/people") {
      people.push(request.url());
    }
  });
  const scripts: Promise<string>[] = [];
  b.page.on("response", (response) => {
    if (response.request().resourceType() === "script") {
      scripts.push(response.text().catch(() => ""));
    }
  });
  // Only the window has this button, so a script holding its name is the
  // window's code.
  const windowCodeLoaded = async () =>
    (await Promise.all(scripts)).some((body) =>
      body.includes("Open in Messages"),
    );

  await b.page.goto("/");
  await expect(bar(b.page)).toHaveAccessibleName("Messages");
  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, chat.id, bob.name);
  await send(a.page, bob.name, "Are you coming on Saturday?");
  await expect(bar(b.page)).toHaveAccessibleName("Messages, 1 unread");
  await expect(bar(b.page)).toHaveAttribute("aria-expanded", "false");
  await expect(smallWindow(b.page)).toHaveCount(0);
  expect(people, "no people asked for before the bar is pressed").toEqual([]);
  expect(await windowCodeLoaded(), "before the bar is pressed").toBe(false);
  await shot(b.page, testInfo, "messages-window-bar-count");

  await click(bar(b.page));
  await expect(chatRow(b.page, alice.name)).toContainText(
    "Are you coming on Saturday?",
  );
  await expect.poll(windowCodeLoaded, { message: "once pressed" }).toBe(true);
  await click(button(smallWindow(b.page), "Close"));
  await expect(bar(b.page)).toBeVisible();

  await follow(b.page, "Messages");
  await expect(b.page).toHaveURL(/\/messages$/);
  await expect(
    b.page.getByRole("link", { name: startsWith(alice.name) }),
  ).toBeVisible();
  await expect(bar(b.page)).toHaveCount(0);
  await follow(b.page, "Events");
  await click(bar(b.page));
  await expect(chatRow(b.page, alice.name)).toBeVisible();
  expect(sockets).toHaveLength(1);
  expect(tokens).toHaveLength(1);
});

test("Confirm the window shows the list, a chat and its page one at a time, uses a mouse as the desktop page does, and Escape goes back a step then closes it", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto("/");
  await click(bar(page));
  const open = smallWindow(page);

  await expect(listHeading(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => hasFocusInside(open)).toBe(true);
  for (const name of ["New message", "Open in Messages", "Close"]) {
    await expect(button(open, name)).toBeVisible();
  }
  await expect(button(open, "Message settings")).toHaveCount(0);
  const at = await boundsOf(open);
  expect(Math.abs(at.width - 360)).toBeLessThanOrEqual(1);
  expect(at.height).toBeLessThanOrEqual(561);
  await inBothSchemes(page, testInfo, "messages-window-list");

  /** The dialog is drawn within the window's own box, not over the page. */
  const insideTheWindow = async (dialog: Locator) => {
    await expect(dialog).toBeVisible();
    await expect
      .poll(async () => {
        const inner = await boundsOf(dialog);
        return (
          inner.x >= at.x - 1 &&
          inner.y >= at.y - 1 &&
          inner.x + inner.width <= at.x + at.width + 1 &&
          inner.y + inner.height <= at.y + at.height + 1
        );
      })
      .toBe(true);
  };
  await click(button(open, "New message"));
  const newMessage = page.getByRole("dialog", { name: "New message" });
  await insideTheWindow(newMessage);
  await page.keyboard.press("Escape");
  await expect(newMessage).toHaveCount(0);
  await expect(listHeading(page)).toBeVisible();

  await click(chatRow(page, bob.name));
  await expect(box(page, bob.name)).toBeFocused();
  await expect(listHeading(page)).toHaveCount(0);
  for (const name of ["Open in Messages", "Close", /^Back/]) {
    await expect(button(open, name)).toBeVisible();
  }
  // Enter sends, as on the desktop page.
  await box(page, bob.name).fill("See you there.");
  await box(page, bob.name).press("Enter");
  await expect(said(page, "See you there.")).toBeVisible();
  await expect(box(page, bob.name)).toHaveValue("");
  await inBothSchemes(page, testInfo, "messages-window-chat");

  // A message's choices show on hover, open inside the window, and close first.
  await said(page, "See you there.").hover();
  await click(button(open, /^Options for your message/));
  const options = page.getByRole("dialog", { name: "Message options" });
  await insideTheWindow(options.getByRole("menu"));
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(box(page, bob.name)).toBeVisible();

  await click(open.getByRole("heading", { level: 2 }).getByRole("button"));
  await expect(box(page, bob.name)).toBeHidden();
  for (const name of ["Open in Messages", "Close", /^Back/]) {
    await expect(button(open, name)).toBeVisible();
  }
  await shot(page, testInfo, "messages-window-chat-page");

  await page.keyboard.press("Escape");
  await expect(box(page, bob.name)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listHeading(page)).toBeVisible();
  await expect(anyBox(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  await expect(bar(page)).toBeFocused();
});

test("Confirm the window keeps its chat and what was typed when closed, from page to page and after a reload, and Open in Messages takes them to the page", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto("/");
  await click(bar(page));
  await click(chatRow(page, bob.name));
  await box(page, bob.name).fill("Half a thought");

  const stillThere = async () => {
    await expect(smallWindow(page)).toBeVisible();
    await expect(box(page, bob.name)).toHaveValue("Half a thought");
  };
  await click(button(smallWindow(page), "Close"));
  await expect(smallWindow(page)).toHaveCount(0);
  await expect(bar(page)).toBeFocused();
  await click(bar(page));
  await stillThere();

  await follow(page, "Events");
  await expect(page).toHaveURL(/\/events/);
  await stillThere();
  await shot(page, testInfo, "messages-window-on-another-page");
  await page.reload();
  await stillThere();

  await click(button(smallWindow(page), "Open in Messages"));
  await expect(page).toHaveURL(
    (url) => url.pathname === `/messages/${chat.id}`,
  );
  await expect(box(page, bob.name)).toHaveValue("Half a thought");
  await expect(smallWindow(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
});

test("Confirm the emoji picker and More emoji work in the window, and Escape closes only the picker", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto("/");
  await click(bar(page));
  await click(chatRow(page, bob.name));
  const open = smallWindow(page, { includeHidden: true });
  const party = async (name: "Emoji" | "React") => {
    const dialog = page.getByRole("dialog", { name, exact: true });
    await dialog.getByLabel("Search emoji", { exact: true }).fill("party");
    const cell = dialog.getByRole("gridcell", {
      name: "Party popper",
      exact: true,
    });
    await expect(cell).toBeVisible();
    const [outer, inner] = [await boundsOf(open), await boundsOf(dialog)];
    expect(inner.x).toBeGreaterThanOrEqual(outer.x - 1);
    expect(inner.x + inner.width).toBeLessThanOrEqual(
      outer.x + outer.width + 1,
    );
    await shot(page, testInfo, `messages-window-${name.toLowerCase()}`);
    await click(cell);
    return dialog;
  };

  await click(button(smallWindow(page), "Emoji"));
  const picker = await party("Emoji");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(box(page, bob.name)).toHaveValue("🎉");

  await box(page, bob.name).fill("See you there.");
  await box(page, bob.name).press("Enter");
  await said(page, "See you there.").hover();
  await click(button(smallWindow(page), /^Options for your message/));
  await click(
    page
      .getByRole("button", { name: "More emoji", exact: true })
      .or(page.getByRole("menuitem", { name: "More emoji", exact: true })),
  );
  await expect(await party("React")).toHaveCount(0);
  await expect(button(log(page), "🎉 1, including you")).toBeVisible();
});

test("Confirm Message on a profile opens the chat in the window and stays on the profile", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const { page } = await browserFor(browser, testInfo, alice);
  const profile = `/members/${bob.id}`;
  await page.goto(profile);
  await expect(bar(page)).toBeVisible();
  const main = page.getByRole("main");
  const message = main
    .getByRole("button", { name: "Message", exact: true })
    .or(main.getByRole("link", { name: "Message", exact: true }));

  // The same each time it's pressed.
  for (let time = 0; time < 2; time++) {
    await click(message);
    await expect(box(page, bob.name)).toBeFocused();
    await expect(smallWindow(page)).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === profile);
    await click(button(smallWindow(page), "Close"));
    await expect(smallWindow(page)).toHaveCount(0);
  }
});

test("Confirm a page's dialog covers the open window", async ({
  browser,
}, testInfo) => {
  const alice = await liveMember();
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto("/");
  await click(bar(page));
  await expect(listHeading(page)).toBeVisible();
  const close = await boundsOf(button(smallWindow(page), "Close"));

  // Every member can customize their Home, and opening it saves nothing.
  await click(button(page.getByRole("main"), "Customize"));
  await expect(
    page.getByRole("dialog", { name: "Customize home" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      smallWindow(page, { includeHidden: true }).evaluate(
        (el, at) => el.contains(document.elementFromPoint(at.x, at.y)),
        { x: close.x + close.width / 2, y: close.y + close.height / 2 },
      ),
    )
    .toBe(false);
  await shot(page, testInfo, "messages-window-under-a-dialog");
});

test("Confirm toasts and every page's last row clear the bar, and turning the bar off removes it and its connection from other pages", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const { context, page } = await browserFor(browser, testInfo, alice);
  // Short enough that the page scrolls.
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/settings/privacy");
  await expect(bar(page)).toBeVisible();
  // The bar is there while the page is still its short loading skeleton, with
  // nothing to scroll, so wait for the page's own last box.
  await expect(
    page
      .getByRole("main")
      .getByRole("region", { name: "Blocked members", exact: true }),
  ).toBeVisible();

  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const lastBottom = await page.getByRole("main").evaluate((main) =>
    Math.max(
      ...[...main.querySelectorAll("*")]
        .filter(
          (el) =>
            el.childElementCount === 0 &&
            el.checkVisibility() &&
            // The empty space that makes room for the bar isn't a row.
            !el.closest('[aria-hidden="true"]'),
        )
        .map((el) => el.getBoundingClientRect().bottom),
    ),
  );
  expect(lastBottom).toBeLessThanOrEqual((await boundsOf(bar(page))).y + 1);

  const settings = page
    .getByRole("main")
    .getByRole("region", { name: "Messages", exact: true });
  await click(settings.getByRole("switch", { name: "Online status" }));
  const toast = page.locator("[data-sonner-toast]").first();
  await expect(toast).toBeVisible();
  await settle(page, toast);
  const toastAt = await boundsOf(toast);
  expect(toastAt.y + toastAt.height).toBeLessThanOrEqual(
    (await boundsOf(bar(page))).y + 1,
  );
  await shot(page, testInfo, "messages-window-toast");

  const theSwitch = settings.getByRole("switch", {
    name: "Show the Messages bar on every page",
  });
  await page.setViewportSize({ width: 1023, height: 800 });
  await expect(theSwitch).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(theSwitch).toBeChecked();
  await click(theSwitch);
  await expect(theSwitch).not.toBeChecked();
  await expect(bar(page)).toHaveCount(0);
  await expect(theSwitch).toBeEnabled();

  // Something unread, for the count a phone shows.
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  await send(b.page, alice.name, "See you there.");

  const other = await context.newPage();
  const { sockets } = watch(other);
  const tokens = tokenRequests(other);
  await other.clock.install();
  const hasNoBar = async (path: string) => {
    await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
    // Past any wait before connecting.
    await other.clock.runFor(10_000);
    await expect(bar(other), path).toHaveCount(0);
  };
  await other.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["/", "/events"]) {
    await other.goto(path);
    await hasNoBar(path);
  }
  expect(sockets).toHaveLength(0);
  expect(tokens).toHaveLength(0);

  // Phones have no bar to turn off: the count stays on the Messages tab. The
  // page is left before narrowing it, so only the phone's pages can connect.
  await other.goto("about:blank");
  await other.setViewportSize({ width: 390, height: 800 });
  await other.goto("/");
  // The count comes over the connection. Moving the clock while the token is
  // still on its way would make the app give up on it and ask again.
  await expectCount(other, 1);
  await hasNoBar("/");
  await expectCount(other, 1);
  // By the tab, so the page isn't loaded again and keeps its connection.
  await follow(other, "Events");
  // Events adds its view to the address a moment after it opens.
  await expect(other).toHaveURL((url) => url.pathname === "/events");
  await hasNoBar("/events");
  await expectCount(other, 1);
  expect(sockets).toHaveLength(1);
  expect(tokens).toHaveLength(1);

  await other.setViewportSize({ width: 1280, height: 800 });
  await other.goto("/messages");
  await expect(
    other.getByRole("link", { name: startsWith(bob.name) }),
  ).toBeVisible();
});
