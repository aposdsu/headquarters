// Searching inside a chat and its Media tab, on the test-only page that draws
// the whole Messages page on a stand-in service (Alex Kim is "me"). A
// "messages-test" event on the window makes other people do things.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { escapeRegExp } from "./shared-files-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

test.skip(!switchOn("messages"), "Messages is off.");
needsDatabase();

// A service worker's requests, and its page's, can get past page.route.
test.use({ serviceWorkers: "block" });

const PAGE = "/test/components/messages";
const STOP_1 = "Stop 1: coffee, then back on the road before it gets busy";
const ROAD = "Road trip planning";

const log = (page: Page) => page.getByRole("log");
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page, chat: string, hidden = false) =>
  page.getByRole("textbox", {
    name: `Message ${chat}`,
    exact: true,
    includeHidden: hidden,
  });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const about = (page: Page) =>
  page.getByRole("region", { name: "About this chat", exact: true });
const field = (page: Page) =>
  page.getByRole("searchbox", { name: "Search this chat", exact: true });
const results = (page: Page) =>
  page.getByRole("list", { name: "Search results", exact: true });
const found = (page: Page) => results(page).getByRole("button");
const hint = (page: Page) =>
  page.getByText("Finds words in messages, and file names.", { exact: true });
const none = (page: Page, search: string) =>
  page.getByText(`No matches for "${search}".`, { exact: true });
/** What a screen reader is told about how the search went. */
const announced = (page: Page, words: string) =>
  page.getByRole("status").getByText(words, { exact: true });
const backToResults = (page: Page, search: string) =>
  button(page, `Back to results for "${search}"`);
const closeSearch = (page: Page) => button(page, "Close search");
const wentTo = (page: Page) => log(page).locator("[data-row][data-went-to]");
const links = (page: Page) =>
  page.getByRole("list", { name: "Links", exact: true });
const show = (page: Page, name: "Photos" | "Links" | "Files") =>
  button(page.getByRole("group", { name: "Show", exact: true }), name);

async function open(page: Page, query: Record<string, string>) {
  await page.goto(`${PAGE}?${new URLSearchParams(query)}`);
}

/** Makes something happen in the stand-in service. */
const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

async function openSearch(page: Page) {
  await click(button(page, /about this chat/));
  await click(button(about(page), "Search"));
  await expect(field(page)).toBeVisible();
}

async function openMedia(page: Page) {
  await click(button(page, /about this chat/));
  await click(about(page).getByRole("tab", { name: "Media", exact: true }));
  await expect(show(page, "Photos")).toHaveAttribute("aria-pressed", "true");
}

/** Whether the message box can't be reached, by pointer or by keyboard. */
const outOfReach = (page: Page, chat: string) =>
  expect
    .poll(async () => {
      const it = box(page, chat, true);
      if ((await it.count()) === 0) return true;
      return it.evaluate((el) => {
        (el as HTMLElement).focus();
        return document.activeElement !== el;
      });
    })
    .toBe(true);

/** A finger drawn from the screen's left edge to past its middle. */
async function swipeFromLeftEdge(page: Page, on: Locator) {
  // Once it has finished sliding in.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const target = (await on.elementHandle())!;
  const at = (await on.boundingBox())!;
  const width = page.viewportSize()!.width;
  const touch = (type: string, x: number) =>
    target.evaluate(
      (el, it) => {
        el.dispatchEvent(
          new PointerEvent(it.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            button: it.type === "pointermove" ? -1 : 0,
            buttons: it.type === "pointerup" ? 0 : 1,
            clientX: it.x,
            clientY: it.y,
          }),
        );
      },
      { type, x, y: at.y + at.height / 2 },
    );
  await touch("pointerdown", 5);
  for (let step = 1; step <= 5; step++) {
    await touch("pointermove", 5 + (width * 0.6 * step) / 5);
  }
  await touch("pointerup", 5 + width * 0.6);
}

async function expectWentTo(page: Page, words: string) {
  await expect(wentTo(page)).toHaveCount(1);
  await expect(wentTo(page)).toContainText(words);
  await expect(wentTo(page)).toBeInViewport();
}

async function inBothSchemes(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `${name}-${colorScheme}`);
  }
}

test("Confirm searching a chat covers it with a field and Cancel, and lists what holds the words from two letters on, newest first with the words marked", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);

  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("maxlength", "100");
  await expect(button(page, "Cancel")).toBeVisible();
  await expect(hint(page)).toBeVisible();
  await outOfReach(page, ROAD);
  await field(page).fill("c");
  await expect(hint(page)).toBeVisible();
  await expect(results(page)).toHaveCount(0);

  await field(page).fill("COFFEE");
  // Every third of the 128 stops.
  await expect(found(page)).toHaveCount(43);
  await expect(announced(page, "43 results")).toHaveCount(1);
  const newest = found(page).first();
  await expect(newest).toContainText("Stop 127: coffee");
  await expect(newest).toContainText("Noah");
  await expect(newest).toContainText(
    /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s?\d{1,2}|Today|Yesterday|\d{1,2}[:/]\d{2}/,
  );
  await expect(newest.locator("mark")).toHaveText("coffee");
  await expect(found(page).last()).toContainText("Stop 1: coffee");
  await inBothSchemes(page, testInfo, "messages-search-results");

  // The newest 50 of the 85.
  await field(page).fill("sounds good");
  await expect(found(page)).toHaveCount(50);
  await expect(announced(page, "50 results")).toHaveCount(1);
  await expect(found(page).first()).toContainText("Stop 128: sounds good");

  await field(page).fill("Stop 1:");
  await expect(announced(page, "1 result")).toHaveCount(1);

  await field(page).fill("zzqx");
  await expect(none(page, "zzqx")).toBeVisible();
  await expect(
    page.getByText(
      "Search looks through the newest 20,000 messages in this chat.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(found(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-search-nothing");

  await click(button(page, "Cancel"));
  await expect(field(page)).toHaveCount(0);
  await expect(box(page, ROAD)).toBeVisible();
});

test("Confirm choosing a result goes to the message, with a way back to the same results until the search is closed", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);
  await field(page).fill("coffee");
  await expect(found(page)).toHaveCount(43);

  await click(found(page).filter({ hasText: "Stop 1: coffee" }));

  await expect(field(page)).toHaveCount(0);
  await expectWentTo(page, STOP_1);
  await expect(backToResults(page, "coffee")).toBeVisible();
  await shot(page, testInfo, "messages-search-went-to");

  await click(backToResults(page, "coffee"));
  await expect(field(page)).toHaveValue("coffee");
  await expect(found(page)).toHaveCount(43);

  await click(found(page).filter({ hasText: "Stop 1: coffee" }));
  await click(closeSearch(page));
  await expect(backToResults(page, "coffee")).toHaveCount(0);
  await expect(closeSearch(page)).toHaveCount(0);
  await expect(box(page, ROAD)).toBeVisible();
});

test("Confirm browser Back, Escape and on a phone a swipe from the left edge each close the search and stay in the chat", async ({
  page,
}) => {
  await open(page, { chat: "long" });
  await expect(box(page, ROAD)).toBeVisible();

  for (const leave of [
    () => page.goBack(),
    () => page.keyboard.press("Escape"),
    ...(isPhone(page)
      ? [() => swipeFromLeftEdge(page, button(page, "Cancel"))]
      : []),
  ]) {
    await openSearch(page);
    await field(page).fill("coffee");
    await expect(found(page)).toHaveCount(43);

    await leave();

    await expect(field(page)).toHaveCount(0);
    await expect(results(page)).toHaveCount(0);
    await expect(box(page, ROAD)).toBeVisible();
    await expect(page).toHaveURL(/[?&]chat=/);
  }
});

test("Confirm a message deleted while results are on screen leaves them", async ({
  page,
}) => {
  await open(page, { chat: "long" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);
  await field(page).fill("coffee");
  await expect(found(page)).toHaveCount(43);

  await happen(page, {
    kind: "delete",
    chat: "long",
    // The writer of the first stop.
    from: "jl",
    message: STOP_1,
  });

  await expect(found(page)).toHaveCount(42);
  await expect(found(page).filter({ hasText: "Stop 1: coffee" })).toHaveCount(
    0,
  );
});

test("Confirm at the day's limit the search says when you can search again", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long", moment: "search-limit" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);
  await field(page).fill("coffee");

  await expect(
    page.getByText(
      /^You.ve reached today.s limit for searching\. You can search again after \d{1,2}:\d{2}\s[AP]M\.$/,
    ),
  ).toBeVisible();
  await expect(found(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-search-limit");
});

test("Confirm a search that fails says so and offers to try again", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long", moment: "search-failed" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);
  await field(page).fill("coffee");

  await expect(page.getByText(/Couldn.t search\./)).toBeVisible();
  await expect(found(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-search-failed");
  await click(button(page, "Try again"));
  await expect(page.getByText(/Couldn.t search\./)).toBeVisible();
});

test("Confirm a slow search says it's searching rather than claiming results or nothing, and keeps old results until new ones come", async ({
  page,
}) => {
  await open(page, { chat: "long", moment: "search-slow" });
  await expect(box(page, ROAD)).toBeVisible();
  await openSearch(page);
  await field(page).fill("coffee");
  await expect(announced(page, "Searching…")).toHaveCount(1);
  await expect(found(page)).toHaveCount(0);
  await expect(none(page, "coffee")).toHaveCount(0);

  await expect(async () => {
    await happen(page, { kind: "answer" });
    await expect(found(page)).toHaveCount(43, { timeout: 1_000 });
  }).toPass();

  // The clock is moved past the pause after typing, so the next search has been
  // asked, and is waiting, when the old results are looked at.
  await page.clock.install();
  await field(page).fill("sounds good");
  await page.clock.runFor(500);
  await expect(found(page)).toHaveCount(43);
  await expect(found(page).first()).toContainText("Stop 127: coffee");

  await expect(async () => {
    await happen(page, { kind: "answer" });
    await expect(found(page)).toHaveCount(50, { timeout: 1_000 });
  }).toPass();
});

test("Confirm Media starts on Photos and lists a chat's links with the site, who sent each, the date and Show in chat", async ({
  page,
}, testInfo) => {
  const chat = "Spring formal";
  await open(page, { chat: "formal" });
  await expect(box(page, chat)).toBeVisible();
  await openMedia(page);
  await expect(show(page, "Links")).toHaveAttribute("aria-pressed", "false");
  await expect(show(page, "Files")).toHaveAttribute("aria-pressed", "false");
  await click(show(page, "Links"));
  await expect(show(page, "Links")).toHaveAttribute("aria-pressed", "true");
  await expect(show(page, "Photos")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("No links yet.", { exact: true })).toBeVisible();
  await shot(page, testInfo, "messages-media-no-links");

  await open(page, { chat: "formal" });
  await expect(box(page, chat)).toBeVisible();
  for (const [from, site] of [
    ["hp", "tickets.made-up.org"],
    ["mc", "menu.made-up.org"],
  ] as const) {
    await happen(page, {
      kind: "receive",
      chat: "formal",
      from,
      text: `Look at https://${site}/formal`,
    });
    await expect(
      log(page).getByRole("link", { name: new RegExp(escapeRegExp(site)) }),
    ).toBeVisible();
  }
  await openMedia(page);
  await click(show(page, "Links"));

  const items = links(page).getByRole("listitem");
  await expect(items).toHaveCount(2);
  // Newest first. Nobody has read these pages, so the address names them.
  for (const [i, from, site] of [
    [0, "Maya", "menu.made-up.org"],
    [1, "Hannah", "tickets.made-up.org"],
  ] as const) {
    const one = items.nth(i);
    await expect(
      one.getByRole("link", {
        name: new RegExp(escapeRegExp(`${site}/formal`)),
      }),
    ).toBeVisible();
    // The site has a line of its own under the address, which drops "https://".
    await expect(one).toContainText(
      new RegExp(
        `${escapeRegExp(site)}/formal[\\s\\S]*${escapeRegExp(site)}(?!/)`,
      ),
    );
    await expect(one).not.toContainText("https://");
    await expect(one).toContainText(from);
    await expect(one).toContainText(
      /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s?\d{1,2}|Today|\d{1,2}[:/]\d{2}/,
    );
    await expect(button(one, "Show in chat")).toBeVisible();
  }
  await inBothSchemes(page, testInfo, "messages-media-links");
});

test("Confirm Show in chat goes to a link's message, however old", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(box(page, ROAD)).toBeVisible();
  await openMedia(page);
  await click(show(page, "Links"));
  // The email address in the same message isn't a link.
  const items = links(page).getByRole("listitem");
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("sandiego.gov");
  await expect(items).toContainText("Noah");

  await click(button(items, "Show in chat"));

  await expectWentTo(page, "questions to trips@example.edu");
  await shot(page, testInfo, "messages-media-show-in-chat");
});

// ---- What PostHog and the address are told ----

const POSTHOG = /^https:\/\/[\w-]+(\.i)?\.posthog\.com\//;

/** Every string in what was sent, with the parts the library packs unpacked. */
function strings(value: unknown): string[] {
  if (typeof value === "string") {
    if (!value.startsWith("\x1f\x8b")) return [value];
    return strings(
      JSON.parse(gunzipSync(Buffer.from(value, "latin1")).toString()),
    );
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => [
    key,
    ...strings(item),
  ]);
}

function parsed(body: Buffer): unknown {
  const text = (
    body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body
  ).toString();
  const form = text.startsWith("data=")
    ? new URLSearchParams(text).get("data")!
    : null;
  return JSON.parse(form ? Buffer.from(form, "base64").toString() : text);
}

/** Answers in PostHog's place, and keeps what it was sent. */
async function standInForPostHog(page: Page) {
  const sent: string[] = [];
  /** Where something that couldn't be read went, so it wasn't searched. */
  const unread: string[] = [];
  const headers = { "access-control-allow-origin": "*" };
  await page.route(POSTHOG, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    sent.push(url.href);
    const script = join("node_modules/posthog-js/dist", basename(url.pathname));
    if (url.pathname.endsWith(".js") && existsSync(script))
      return route.fulfill({ path: script, headers });
    try {
      const body = request.postDataBuffer();
      if (body) sent.push(...strings(parsed(body)));
      else if (request.method() === "POST") unread.push(url.pathname);
    } catch {
      unread.push(url.pathname);
    }
    return route.fulfill({
      headers,
      json: url.pathname.endsWith("/config")
        ? {
            supportedCompression: ["gzip-js"],
            hasFeatureFlags: false,
            autocapture_opt_out: false,
            elementsChainAsString: true,
            autocaptureExceptions: true,
            logs: { captureConsoleLogs: true },
            heatmaps: true,
            capturePerformance: { network_timing: true, web_vitals: false },
            sessionRecording: {
              endpoint: "/s/",
              consoleLogRecordingEnabled: true,
            },
          }
        : {},
    });
  });
  return { sent, unread };
}

test("Confirm what's searched for is never sent to PostHog or put in the page's address", async ({
  page,
}) => {
  // PostHog sends in batches, a few seconds apart.
  test.setTimeout(90_000);
  const posthog = await standInForPostHog(page);
  const addresses: string[] = [];
  page.on("framenavigated", (frame) => addresses.push(frame.url()));
  page.on("request", (request) => {
    if (!POSTHOG.test(request.url())) addresses.push(request.url());
  });
  await open(page, { chat: "long", posthog: "on" });
  await expect(page.getByTestId("posthog")).toHaveText("Started");
  await expect(box(page, ROAD)).toBeVisible();
  // Nothing of a recording is sent until the page is used.
  await expect(async () => {
    await said(page, "Stop 128: sounds good").click();
    expect(posthog.sent).toContain("$snapshot");
  }).toPass({ timeout: 20_000 });

  await openSearch(page);
  await field(page).fill("quokkaquest");
  await expect(none(page, "quokkaquest")).toBeVisible();
  addresses.push(page.url());
  // A later error arriving means what came before it has been sent too.
  await expect(async () => {
    await happen(page, { kind: "throw", text: "after the searching" });
    await expect
      .poll(() => posthog.sent.filter((s) => s === "$exception").length, {
        timeout: 6_000,
      })
      .toBeGreaterThan(0);
  }).toPass({ timeout: 30_000 });
  const before = posthog.sent.filter((s) => s === "$snapshot").length;
  await click(button(page, "Cancel"));
  await said(page, "Stop 128: sounds good").click();
  await expect
    .poll(() => posthog.sent.filter((s) => s === "$snapshot").length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(before);

  expect(posthog.unread).toEqual([]);
  expect(posthog.sent.filter((s) => /quokkaquest/i.test(s))).toEqual([]);
  expect(addresses.filter((s) => /quokkaquest/i.test(s))).toEqual([]);
});
