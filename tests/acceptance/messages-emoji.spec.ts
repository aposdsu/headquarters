// The emoji picker, any emoji as a reaction, and messages that are only emoji,
// on the test-only page that draws the whole Messages page on a stand-in
// service (Alex Kim is "me").
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { signOut } from "./sign-out-helpers";

test.skip(!switchOn("messages"), "Messages is off.");
needsDatabase();

const PAGE = "/test/components/messages?chat=jl";
const CHAT = "Jordan Lee";
const NOT_LOADED = "Couldn't load the emoji.";

const log = (page: Page) => page.getByRole("log");
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page) =>
  page.getByRole("textbox", { name: `Message ${CHAT}`, exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const copy = (page: Page) =>
  page.getByRole("menuitem", { name: "Copy", exact: true });
/** "More emoji", after the six reactions among a message's options. */
const more = (page: Page) =>
  button(page, "More emoji").or(
    page.getByRole("menuitem", { name: "More emoji", exact: true }),
  );
const pill = (page: Page, emoji: string) =>
  button(log(page), `${emoji} 1, including you`);
/** The button at the end of the message field, on computers. */
const emojiButton = (page: Page) => button(page, "Emoji");
/** The picker: "Emoji" from the box, "React" from a message's options. */
const picker = (page: Page, name: "Emoji" | "React") =>
  page.getByRole("dialog", { name, exact: true });
const search = (dialog: Locator) =>
  dialog.getByLabel("Search emoji", { exact: true });
const cell = (dialog: Locator, name: string) =>
  dialog.getByRole("gridcell", { name, exact: true });
const skinTone = (dialog: Locator) => button(dialog, /skin tone/i);

/** Only the rows on screen are drawn, so search before looking for one. */
async function find(dialog: Locator, words: string, name: string) {
  await search(dialog).fill(words);
  await expect(cell(dialog, name)).toBeVisible();
  return cell(dialog, name);
}

async function openPicker(page: Page) {
  await click(emojiButton(page));
  await expect(picker(page, "Emoji")).toBeVisible();
  return picker(page, "Emoji");
}

const outline = (target: Locator) =>
  target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });

/** A real finger held on a message until its options are there. */
async function hold(page: Page, target: Locator) {
  await outline(target);
  await target.scrollIntoViewIfNeeded();
  const at = (await target.boundingBox())!;
  const point = { x: at.x + 12, y: at.y + at.height / 2 };
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [point],
  });
  await expect(copy(page)).toBeVisible();
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

/** A message's options: press and hold on a phone, a right-click on a computer. */
async function options(page: Page, words: string) {
  const target = said(page, words);
  if (isPhone(page)) await hold(page, target);
  else {
    await outline(target);
    await target.click({ button: "right" });
  }
  await expect(copy(page)).toBeVisible();
}

async function moreEmoji(page: Page, words: string) {
  await options(page, words);
  await click(more(page));
  await expect(picker(page, "React")).toBeVisible();
  return picker(page, "React");
}

async function receive(page: Page, text: string) {
  await page.evaluate((words) => {
    window.dispatchEvent(
      new CustomEvent("messages-test", {
        detail: { kind: "receive", chat: "jl", from: "jl", text: words },
      }),
    );
  }, text);
  await expect(said(page, text)).toBeVisible();
}

/** Sends what's in the box and waits for the service to take it. */
async function sendBox(page: Page, text: string) {
  await click(button(page, "Send"));
  await expect(said(page, text)).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await sendBox(page, text);
}

/** Presses a key until the target has the focus, as someone without a mouse. */
async function keyTo(page: Page, target: Locator, key: string) {
  for (let i = 0; i < 25; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

test("Confirm emoji chosen on a computer go in at the cursor, with the picker open and your words above them until Escape", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones use their own keyboard's emoji");
  await page.goto(PAGE);
  await box(page).fill("Cake at five");
  await box(page).press("Home");
  for (let i = 0; i < "Cake ".length; i++) await box(page).press("ArrowRight");

  const dialog = await openPicker(page);
  await expect(dialog.getByText("Cake at five", { exact: true })).toBeVisible();
  await click(await find(dialog, "party", "Party popper"));
  await expect(
    dialog.getByText("Cake 🎉at five", { exact: true }),
  ).toBeVisible();
  await click(await find(dialog, "party", "Partying face"));
  const words = dialog.getByText("Cake 🎉🥳at five", { exact: true });
  await expect(words).toBeVisible();
  const above = (await words.boundingBox())!;
  const grid = (await cell(dialog, "Partying face").boundingBox())!;
  expect(above.y, "the words are above the emoji").toBeLessThan(grid.y);
  await shot(page, testInfo, "messages-emoji-picker");

  // One Escape closes it, even from a search field with something in it.
  await search(dialog).fill("party");
  await search(dialog).press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(box(page)).toHaveValue("Cake 🎉🥳at five");
  await sendBox(page, "Cake 🎉🥳at five");
});

test("Confirm More emoji in a message's options reacts with any emoji, in a chosen skin tone too", async ({
  page,
}, testInfo) => {
  await page.goto(PAGE);
  await receive(page, "Bring sunscreen");
  await expect(emojiButton(page)).toHaveCount(isPhone(page) ? 0 : 1);

  await options(page, "Bring sunscreen");
  const last = page
    .getByRole("button", { name: "React 😢", exact: true })
    .or(
      page
        .getByRole("menuitem", { name: "React 😢", exact: true })
        .or(page.getByRole("menuitemradio", { name: "React 😢", exact: true })),
    );
  const sad = (await last.boundingBox())!;
  const plus = (await more(page).boundingBox())!;
  expect(
    plus.x > sad.x || plus.y > sad.y,
    "More emoji comes after the six reactions",
  ).toBe(true);
  await click(more(page));
  let dialog = picker(page, "React");
  await click(await find(dialog, "party", "Partying face"));
  await expect(dialog).toHaveCount(0);
  await expect(pill(page, "🥳")).toBeVisible();
  await shot(page, testInfo, "messages-emoji-reaction");

  dialog = await moreEmoji(page, "Bring sunscreen");
  const thumb = await find(dialog, "thumbs up", "Thumbs up");
  for (let i = 0; i < 3; i++) await click(skinTone(dialog));
  await expect(thumb).toHaveText("👍🏽");
  await click(thumb);
  await expect(dialog).toHaveCount(0);
  await expect(pill(page, "👍🏽")).toBeVisible();
  await expect(pill(page, "🥳")).toHaveCount(0);
});

test("Confirm the skin tone is kept on the device after a reload and forgotten when you sign out", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "What's stored doesn't change with the width");
  // Signing in, a reload and signing out are slow on a busy computer.
  test.slow();
  await signIn(context, SEEDED.plain);
  await page.goto(PAGE);
  const thumb = async () =>
    find(await openPicker(page), "thumbs up", "Thumbs up");

  const first = await thumb();
  await expect(first).toHaveText("👍");
  for (const toned of ["👍🏻", "👍🏼", "👍🏽", "👍🏾", "👍🏿"]) {
    await click(skinTone(picker(page, "Emoji")));
    await expect(first).toHaveText(toned);
  }
  await page.reload();
  await expect(await thumb()).toHaveText("👍🏿");
  await shot(page, testInfo, "messages-emoji-skin-tone");

  await page.goto("/");
  await signOut(page, "the account menu", "Brooks");
  await page.goto(PAGE);
  await expect(await thumb()).toHaveText("👍");
});

test("Confirm both emoji pickers work from the keyboard, give focus back and have no accessibility problems", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "For a keyboard, on a computer");
  await page.goto(PAGE);
  await box(page).focus();
  await keyTo(page, emojiButton(page), "Tab");
  await page.keyboard.press("Enter");
  const dialog = picker(page, "Emoji");
  // The open dialog hides the box from role queries.
  const behind = page.getByRole("textbox", {
    name: `Message ${CHAT}`,
    exact: true,
    includeHidden: true,
  });
  await expect(dialog).toBeVisible();
  await keyTo(page, search(dialog), "Tab");
  await page.keyboard.type("party");
  await expect(cell(dialog, "Party popper")).toBeVisible();
  await checkAccessibility(page);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(behind).toHaveValue(/^\p{Extended_Pictographic}/u);
  const one = await behind.inputValue();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await behind.inputValue()).length)
    .toBeGreaterThan(one.length);
  const two = await behind.inputValue();
  expect(two.startsWith(one), "the second goes after the first").toBe(true);
  expect(two.slice(one.length), "the arrow moved to another one").not.toBe(one);
  await shot(page, testInfo, "messages-emoji-keyboard");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(emojiButton(page)).toBeFocused();

  await send(page, "Meet at five");
  const trigger = button(log(page), /^Options for your message/).last();
  await box(page).focus();
  await keyTo(page, trigger, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(copy(page)).toBeVisible();
  await keyTo(page, more(page), "ArrowDown");
  await page.keyboard.press("Enter");
  const react = picker(page, "React");
  await expect(react).toBeVisible();
  await keyTo(page, search(react), "Tab");
  await page.keyboard.type("party");
  await expect(cell(react, "Party popper")).toBeVisible();
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await expect(react).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Confirm one to three emoji on their own are large with no bubble, and four or emoji with words are not", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Counted the same at every width");
  await page.goto(PAGE);
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
  const keycap = "1\uFE0F\u20E3";
  const england =
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
  /** The words' size, and whether anything as narrow as a bubble is filled. */
  const drawn = (words: string) =>
    said(page, words).evaluate((el) => {
      const chat = el.closest('[role="log"]')!;
      let bubble = false;
      for (
        let at: Element | null = el;
        at &&
        at !== chat &&
        at.getBoundingClientRect().width <= chat.clientWidth * 0.8;
        at = at.parentElement
      ) {
        const fill = getComputedStyle(at).backgroundColor;
        if (fill !== "rgba(0, 0, 0, 0)" && fill !== "transparent")
          bubble = true;
      }
      return { large: getComputedStyle(el).fontSize === "40px", bubble };
    });

  for (const words of [
    "🎉",
    `👍🏽${family}🇵🇭`,
    `${keycap}${england}`,
    keycap,
    england,
  ]) {
    await send(page, words);
    expect(await drawn(words), words).toEqual({ large: true, bubble: false });
  }
  await receive(page, "❤️");
  expect(await drawn("❤️"), "theirs").toEqual({ large: true, bubble: false });
  await shot(page, testInfo, "messages-emoji-only");

  for (const words of ["🎉🎉🎉🎉", "Party 🎉"]) {
    await send(page, words);
    expect(await drawn(words), words).toEqual({ large: false, bubble: true });
  }
});

test("Confirm the emoji list and the picker's code load only when the picker opens, and only from HQ", async ({
  page,
  baseURL,
}) => {
  test.skip(isPhone(page), "What's loaded doesn't change with the width");
  const asked: URL[] = [];
  const scripts: Promise<string>[] = [];
  page.on("request", (request) => asked.push(new URL(request.url())));
  page.on("response", (response) => {
    if (response.request().resourceType() === "script")
      scripts.push(response.text().catch(() => ""));
  });
  const list = () => asked.filter((url) => url.pathname.startsWith("/emoji/"));
  const code = async () =>
    (await Promise.all(scripts)).some((body) => body.includes("frimousse"));

  await page.goto(PAGE);
  await send(page, "Meet at five");
  expect(list(), "no list before the picker opens").toEqual([]);
  expect(await code(), "no picker code before it opens").toBe(false);

  await find(await openPicker(page), "party", "Party popper");
  expect(list().length).toBeGreaterThan(0);
  await expect.poll(code).toBe(true);
  const own = new URL(baseURL!).origin;
  expect(
    asked
      .filter((url) => url.protocol.startsWith("http") && url.origin !== own)
      .map(String),
    "nothing is asked of another host",
  ).toEqual([]);
});

test("Confirm the picker says when the emoji can't be loaded, loads them on Try again, and says when none match", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The same words at every width");
  await page.route("**/emoji/**", (route) => route.abort());
  await page.goto(PAGE);
  const dialog = await openPicker(page);
  await expect(dialog.getByText(NOT_LOADED, { exact: true })).toBeVisible();
  await shot(page, testInfo, "messages-emoji-not-loaded");

  await page.unroute("**/emoji/**");
  await click(button(dialog, "Try again"));
  await find(dialog, "party", "Party popper");
  await expect(dialog.getByText(NOT_LOADED)).toHaveCount(0);

  await search(dialog).fill("zq");
  await expect(
    dialog.getByText('No emoji match "zq".', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("gridcell")).toHaveCount(0);
  await shot(page, testInfo, "messages-emoji-no-match");
});

/**
 * Where the emoji list is scrolled to, and where the active emoji sits in it.
 * "In view" is inside the scrolling list's own box, not just the page's.
 */
const listState = (dialog: Locator) =>
  dialog.evaluate((el) => {
    const grid = el.querySelector('[role="grid"]')!;
    let list: Element = grid.querySelector('[role="gridcell"]') ?? grid;
    while (
      list.parentElement &&
      !(
        list.scrollHeight > list.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(list).overflowY)
      )
    )
      list = list.parentElement;
    const shown = list.getBoundingClientRect();
    const active = grid.querySelector("[data-active]");
    const at = active?.getBoundingClientRect();
    return {
      scrolled: list.scrollTop,
      row: Number(
        active?.closest("[aria-rowindex]")?.getAttribute("aria-rowindex") ?? 0,
      ),
      rows: Number(grid.getAttribute("aria-rowcount") ?? 0),
      inView: !!at && at.top >= shown.top - 1 && at.bottom <= shown.bottom + 1,
      nearTop: !!at && at.top - shown.top < shown.height / 2,
    };
  });

/** Waits for scrolling to stop: the same place for several frames. */
async function scrollRest(dialog: Locator) {
  let last = -1;
  await expect
    .poll(async () => {
      const before = last;
      await dialog.evaluate(
        () =>
          new Promise<void>((done) => {
            let frames = 8;
            const tick = () =>
              --frames ? requestAnimationFrame(tick) : done();
            requestAnimationFrame(tick);
          }),
      );
      last = (await listState(dialog)).scrolled;
      return last === before;
    })
    .toBe(true);
  return last;
}

/** Turns the wheel where the mouse is, and waits for the list to move. */
async function wheel(page: Page, dialog: Locator, by: number) {
  const before = (await listState(dialog)).scrolled;
  await page.mouse.wheel(0, by);
  await expect
    .poll(async () => ((await listState(dialog)).scrolled - before) * by)
    .toBeGreaterThan(0);
  return scrollRest(dialog);
}

const rowCell = (dialog: Locator, row: number) =>
  dialog
    .locator(`[role="grid"] [aria-rowindex="${row}"]`)
    .getByRole("gridcell")
    .first();

/** Puts the mouse on an emoji and leaves it there, making it the active one. */
async function point(dialog: Locator, row: number) {
  await rowCell(dialog, row).hover();
  await expect
    .poll(async () => (await listState(dialog)).row, "the one hovered")
    .toBe(row);
  return (await rowCell(dialog, row).getAttribute("aria-label"))!;
}

test("Confirm an arrow key after scrolling away with the wheel moves on from the emoji under the mouse, in view", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "For a mouse and arrow keys, on a computer");

  await page.goto(PAGE);
  let dialog = await openPicker(page);
  await search(dialog).click();
  const high = await point(dialog, 3);
  const start = (await listState(dialog)).scrolled;
  for (let i = 0; i < 20; i++) {
    const at = await wheel(page, dialog, 300);
    if (at - start >= 800 && !(await cell(dialog, high).count())) break;
  }
  await expect(cell(dialog, high), "scrolled far past it").toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => listState(dialog), "the row after, in view")
    .toMatchObject({ row: 4, inView: true });
  await shot(page, testInfo, "messages-emoji-arrow-after-wheel-down");

  await page.goto(PAGE);
  dialog = await openPicker(page);
  await search(dialog).click();
  await point(dialog, 3);
  const deep = 40;
  for (let i = 0; i < 40; i++) {
    if (await rowCell(dialog, deep).count()) break;
    await wheel(page, dialog, 200);
  }
  const low = await point(dialog, deep);
  for (let i = 0; i < 40 && (await listState(dialog)).scrolled > 0; i++)
    await wheel(page, dialog, -300);
  await expect(cell(dialog, low), "scrolled far past it").toHaveCount(0);
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(() => listState(dialog), "the row before, in view")
    .toMatchObject({ row: deep - 1, inView: true });
  await shot(page, testInfo, "messages-emoji-arrow-after-wheel-up");
});

test("Confirm an arrow key after Page Down chooses an emoji you can see", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "For a keyboard, on a computer");
  await page.goto(PAGE);
  const dialog = await openPicker(page);
  await expect(dialog.getByRole("gridcell").first()).toBeVisible();
  const onList = () =>
    page.evaluate(() => {
      const el = document.activeElement!;
      if (el.matches('[role="dialog"], [role="gridcell"]')) return false;
      return !!(
        el.matches('[role="grid"]') ||
        el.querySelector('[role="grid"]') ||
        el.closest('[role="grid"]')
      );
    });
  for (let i = 0; i < 25 && !(await onList()); i++)
    await page.keyboard.press("Tab");
  expect(await onList(), "Tab reaches the list").toBe(true);

  for (let i = 0; i < 3; i++) {
    const before = (await listState(dialog)).scrolled;
    await page.keyboard.press("PageDown");
    await expect
      .poll(async () => (await listState(dialog)).scrolled)
      .toBeGreaterThan(before);
    await scrollRest(dialog);
  }
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => listState(dialog), "in view, near the top")
    .toMatchObject({ inView: true, nearTop: true });
  await scrollRest(dialog);
  const after = await listState(dialog);
  expect(after).toMatchObject({ inView: true, nearTop: true });
  expect(after.row, "not at the list's far end").toBeLessThan(after.rows - 10);
  await shot(page, testInfo, "messages-emoji-arrow-after-page-down");
});

test("Confirm an emoji added to a long message can be seen in the words above the list", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones use their own keyboard's emoji");
  /**
   * Whether the emoji among the words is on screen: a line cut off still counts
   * as visible, so measure it against every box that hides what overflows.
   */
  const emojiSeen = (dialog: Locator, words: string) =>
    dialog.evaluate((root, text) => {
      const holder = [...root.querySelectorAll("*")].find(
        (el) =>
          el.textContent!.includes(text) &&
          ![...el.children].some((child) => child.textContent!.includes(text)),
      );
      if (!holder) return "the words aren't shown";
      let skip = holder.textContent!.indexOf(text) + text.indexOf("🎉");
      const nodes = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
      let node = nodes.nextNode() as Text;
      while (skip >= node.length) {
        skip -= node.length;
        node = nodes.nextNode() as Text;
      }
      const range = document.createRange();
      range.setStart(node, skip);
      range.setEnd(node, skip + "🎉".length);
      const emoji = range.getBoundingClientRect();
      if (!emoji.height) return "the emoji isn't drawn";
      const within = (box: DOMRect) =>
        emoji.top >= box.top - 3 &&
        emoji.bottom <= box.bottom + 3 &&
        emoji.left >= box.left - 3 &&
        emoji.right <= box.right + 3;
      for (let el: Element | null = holder; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        const hides = /hidden|auto|scroll|clip/.test(
          style.overflowX + style.overflowY,
        );
        if ((el === holder || hides) && !within(el.getBoundingClientRect()))
          return "the emoji is cut off";
        if (el === root) break;
      }
      return within(new DOMRect(0, 0, innerWidth, innerHeight))
        ? "seen"
        : "the emoji is off the screen";
    }, words);

  /** Writes the message, puts the cursor after `before` and adds an emoji. */
  async function add(before: string, after: string) {
    await page.goto(PAGE);
    await box(page).fill(before + after);
    await box(page).evaluate((el, at) => {
      (el as HTMLTextAreaElement).setSelectionRange(at + 1, at + 1);
    }, before.length);
    // A real key press, so the box's own record of the cursor is up to date.
    await box(page).press("ArrowLeft");
    const dialog = await openPicker(page);
    await click(await find(dialog, "party", "Party popper"));
    const words = `${before}🎉${after}`;
    await expect(
      page.getByRole("textbox", {
        name: `Message ${CHAT}`,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveValue(words);
    await expect.poll(() => emojiSeen(dialog, words)).toBe("seen");
  }

  const long =
    "Reminder for Saturday: bring sunscreen, water and closed shoes.\n" +
    "We meet at the pier at five and carpool from the library lot. ";
  // ArrowLeft needs a character after the cursor to step back over.
  await add(long, " ");
  await shot(page, testInfo, "messages-emoji-long-message");

  const lines = Array.from(
    { length: 20 },
    (_, i) => `Line ${i + 1}: bring sunscreen, water and closed shoes.`,
  );
  await add(
    `${lines.slice(0, 10).join("\n")}\nThe middle `,
    `of it.\n${lines.slice(10).join("\n")}`,
  );
  await shot(page, testInfo, "messages-emoji-longer-message");
});
