// What PostHog is told about Messages, on the test-only page that draws the
// whole Messages page on a stand-in service with made-up people (Alex Kim is
// "me"), with the real PostHog library and the test standing in for PostHog:
// nothing leaves this computer. `?posthog=on` starts the library as on the live
// site, and `?posthog=off` as for a member who turned "Record my visits" off.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Locator, Page } from "@playwright/test";
import {
  CHAT_IDS,
  EVERYONE,
  madeUpChats,
  PEOPLE,
} from "../../app/test/components/messages/chats";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

// A service worker's requests, and its page's, can get past page.route.
test.use({ serviceWorkers: "block" });

const PAGE = "/test/components/messages";
const POSTHOG = /^https:\/\/[\w-]+(\.i)?\.posthog\.com\//;
const VISIT = "messages visit";
const NOT_SENT = "messages not sent";
const LOST = "messages connection lost";
/** Added to every one of the three, and nothing else is. */
const ON_EVERY = [
  "token",
  "distinct_id",
  "$process_person_profile",
  "$geoip_disable",
];
const DELIVERY = ["under 1 s", "1 to 3 s", "3 to 10 s", "over 10 s"];

type Sent = { event: string; properties: Record<string, unknown> };

const log = (page: Page) => page.getByRole("log");
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const item = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
const row = (page: Page, chat: string) =>
  page
    .getByRole("region", { name: "Messages", exact: true })
    .getByRole("link", { name: new RegExp(`^${chat}`) });

const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

async function open(page: Page, query: Record<string, string>) {
  await page.goto(`${PAGE}?${new URLSearchParams(query)}`);
  await expect(page.getByTestId("posthog")).toHaveText("Started");
}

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

/** The events in a request's body, however they're batched. */
function eventsIn(value: unknown): Sent[] {
  if (Array.isArray(value)) return value.flatMap(eventsIn);
  if (typeof value !== "object" || value === null) return [];
  if ("event" in value) return [value as Sent];
  return "batch" in value ? eventsIn(value.batch) : [];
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

/**
 * What the stand-in was sent and couldn't read, so nothing searched it: where
 * it went and why, never the body. Every test fails if there's any.
 */
let unread: string[] = [];
test.beforeEach(() => {
  unread = [];
});
test.afterEach(() => {
  expect(unread, "PostHog was sent bodies the test couldn't read").toEqual([]);
});

/** Answers in PostHog's place, and keeps what it was sent. */
async function standInForPostHog(page: Page) {
  const sent: string[] = [];
  const events: Sent[] = [];
  const headers = { "access-control-allow-origin": "*" };
  await page.route(POSTHOG, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    sent.push(url.href);
    const script = join("node_modules/posthog-js/dist", basename(url.pathname));
    if (url.pathname.endsWith(".js") && existsSync(script))
      return route.fulfill({ path: script, headers });
    // A throw here would be lost, or leave the request hanging.
    const missed = (why: string) =>
      unread.push(`${url.origin}${url.pathname}: ${why}`);
    try {
      const body = request.postDataBuffer();
      if (body) {
        const value = parsed(body);
        sent.push(...strings(value));
        events.push(...eventsIn(value));
      } else if (request.method() === "POST") missed("no body to read");
    } catch (error) {
      // Only its name: a parser's message quotes the body.
      missed((error as Error).name);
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
  const named = (name: string) => events.filter((e) => e.event === name);
  const arrives = (name: string, after = 0) =>
    expect
      .poll(() => named(name).length, { message: name, timeout: 20_000 })
      .toBeGreaterThan(after);
  return { sent, events, named, arrives };
}
type PostHog = Awaited<ReturnType<typeof standInForPostHog>>;

/**
 * Throws an error in the page until PostHog has one: the part of the library
 * that catches them arrives a moment after it starts.
 */
async function throwAndWait(page: Page, posthog: PostHog, text: string) {
  const before = posthog.named("$exception").length;
  await expect(async () => {
    await happen(page, { kind: "throw", text });
    await expect
      .poll(() => posthog.named("$exception").length, { timeout: 6_000 })
      .toBeGreaterThan(before);
  }).toPass({ timeout: 30_000 });
}

/** As when the tab is hidden or left, which ends a visit. */
const hideTab = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });

/** One of the three, carrying its own properties and nothing about the page. */
function expectOnly(event: Sent, own: Record<string, unknown>) {
  expect(Object.keys(event.properties).sort()).toEqual(
    [...Object.keys(own), ...ON_EVERY].sort(),
  );
  expect(event.properties).toMatchObject({
    ...own,
    $process_person_profile: false,
    $geoip_disable: true,
  });
}

async function outline(target: Locator) {
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
}

/** A message's options: press and hold on a phone, a right-click on a computer. */
async function choose(page: Page, words: string, what: Locator) {
  const target = said(page, words).first();
  await outline(target);
  if (isPhone(page)) {
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const point = { x: at.x + 12, y: at.y + at.height / 2 };
    const touches = await page.context().newCDPSession(page);
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    await expect(item(page, "Copy")).toBeVisible();
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touches.detach();
  } else await target.click({ button: "right" });
  await click(what);
  await expect(item(page, "Copy")).toHaveCount(0);
}

async function send(page: Page, chat: string, text: string) {
  await box(page, chat).fill(text);
  await click(button(page, "Send"));
  await expect(box(page, chat)).toHaveValue("");
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

/** A phone shows a chat in the list's place. */
async function toList(page: Page) {
  if (isPhone(page)) await click(button(page, /^Back/));
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What was sent, with addresses' escapes read. */
const readable = (text: string) => {
  const spaced = text.replace(/\+/g, " ");
  return spaced.replace(/(%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
};

test("Confirm a visit to Messages sends one summary of what was done, and nothing anyone wrote, searched for or is called", async ({
  page,
}, info) => {
  // PostHog sends in batches, a few seconds apart, and this waits for several.
  test.setTimeout(120_000);
  const posthog = await standInForPostHog(page);
  await open(page, { posthog: "on" });
  // Nothing of a recording is sent, nor any tap noted, until the page is used
  // and PostHog has its settings.
  await expect(async () => {
    await page.getByRole("heading", { name: "Messages" }).first().click();
    expect(posthog.sent).toContain("$snapshot");
  }).toPass({ timeout: 20_000 });

  const search = page.getByRole("searchbox", {
    name: "Search chats and people",
  });
  await search.fill("quokkaquest");
  await expect(row(page, "Spring formal")).toHaveCount(0);
  await search.fill("");
  await click(row(page, "Spring formal"));
  await expect(box(page, "Spring formal")).toBeVisible();
  await toList(page);
  await click(row(page, "Jordan Lee"));
  await expect(box(page, "Jordan Lee")).toBeVisible();
  // The address holds the chat's id, so the search for ids covers addresses.
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${CHAT_IDS.jl}(&|$)`));

  await send(
    page,
    "Jordan Lee",
    "Persimmon lantern https://zyzzyva-orchard.example/wombat-page kumquat-budget.pdf",
  );
  const link = log(page).getByRole("link", { name: /zyzzyva-orchard/ });
  await expect(link).toBeVisible();
  // The page is kept, so the tap on the link is all that happens.
  await page.evaluate(() =>
    window.addEventListener(
      "click",
      (e) => {
        if ((e.target as Element).closest("a[href*='zyzzyva']"))
          e.preventDefault();
      },
      true,
    ),
  );
  await click(link);

  await happen(page, {
    kind: "receive",
    chat: "jl",
    from: "jl",
    text: "Marmalade glacier incoming",
  });
  await expect(said(page, "Marmalade glacier incoming")).toBeVisible();
  await choose(
    page,
    "Marmalade glacier incoming",
    page
      .getByRole("menuitem", { name: "React ❤️", exact: true })
      .or(button(page, "React ❤️")),
  );
  await choose(page, "Marmalade glacier incoming", item(page, "Reply"));
  await send(page, "Jordan Lee", "Tangerine otter reply");

  const messageIds = (
    await page
      .locator("[data-row]")
      .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-row")!))
  ).filter((id) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id));
  expect(messageIds.length).toBeGreaterThan(0);

  const jordan = "00000000-0000-4000-9000-000000000002";
  await throwAndWait(
    page,
    posthog,
    `Marmot failed for Jordan Lee ${jordan} saying velvet pangolin`,
  );
  await posthog.arrives("$autocapture");
  // A visit that isn't over has no summary yet.
  expect(posthog.named(VISIT)).toEqual([]);
  await shot(page, info, "messages-measure-visit");

  await hideTab(page);
  await posthog.arrives(VISIT);
  // Something sent later has arrived, so a second summary would have too.
  await throwAndWait(page, posthog, "A later velvet pangolin");

  expect(posthog.named(VISIT)).toHaveLength(1);
  const [visit] = posthog.named(VISIT);
  const { features, chat_sizes, usual_delivery, slowest_delivery } = visit!
    .properties as Record<string, string[] & string>;
  expectOnly(visit!, {
    opened_chat: true,
    started_writing: true,
    sent: true,
    features,
    chat_sizes,
    usual_delivery,
    slowest_delivery,
  });
  for (const used of ["search", "reactions", "replies"])
    expect(features).toContain(used);
  expect([...new Set(chat_sizes)].sort()).toEqual(["2", "3 to 20"]);
  expect(DELIVERY).toContain(usual_delivery);
  expect(DELIVERY).toContain(slowest_delivery);
  expect(visit!.properties.distinct_id).not.toBe(
    posthog.named("$pageview")[0]!.properties.distinct_id,
  );
  // Nothing else is sent about Messages besides PostHog's own.
  expect(posthog.events.filter((e) => !e.event.startsWith("$"))).toEqual([
    visit,
  ]);

  // An error still says what kind it was and where.
  const [error] = posthog.named("$exception");
  const [first] = error!.properties.$exception_list as {
    type: string;
    stacktrace: { frames: unknown[] };
  }[];
  expect(first!.type).toBe("Error");
  expect(first!.stacktrace.frames.length).toBeGreaterThan(0);

  // The search below reads what was tapped and what was recorded.
  expect(posthog.sent).toContain("$elements_chain");
  expect(posthog.sent).toContain("tagName");

  const chatNames = madeUpChats(
    Date.now(),
    "America/Los_Angeles",
  ).chats.flatMap((chat) => chat.state.name ?? []);
  expect(chatNames).toContain("Spring formal");
  const secrets = [
    "persimmon lantern",
    "zyzzyva",
    "wombat-page",
    "kumquat",
    "quokkaquest",
    "marmalade glacier",
    "tangerine otter",
    "velvet pangolin",
    "marmot failed",
    ...EVERYONE.map((person) => person.name),
    ...new Set(
      Object.values(PEOPLE).map((person) => person.name.split(" ")[0]!),
    ),
    ...chatNames,
    ...messageIds,
    CHAT_IDS.jl,
  ].map((secret) => new RegExp(`\\b${escaped(secret)}\\b`, "i"));
  // Every made-up member and chat has an id of this shape.
  secrets.push(/00000000-0000-4000-9000-\d{12}/);
  const everything = posthog.sent.map(readable);
  for (const secret of secrets)
    expect(
      everything.filter((s) => secret.test(s)),
      String(secret),
    ).toEqual([]);
});

test("Confirm with Record my visits off no visit summary is sent, but a message not sent, a lost connection and an error still are", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const posthog = await standInForPostHog(page);
  await open(page, { posthog: "off", chat: "jl", moment: "too-fast" });

  await box(page, "Jordan Lee").fill("Persimmon lantern");
  await click(button(page, "Send"));
  await posthog.arrives(NOT_SENT);
  await happen(page, { kind: "offline" });
  await posthog.arrives(LOST);
  await throwAndWait(page, posthog, "Velvet pangolin");

  await hideTab(page);
  // Sent after the visit ended, so a summary would have arrived by now.
  await throwAndWait(page, posthog, "A later velvet pangolin");
  expect(posthog.named(VISIT)).toEqual([]);

  const [notSent] = posthog.named(NOT_SENT);
  const [lost] = posthog.named(LOST);
  expectOnly(notSent!, { reason: "too-fast" });
  expectOnly(lost!, { reason: "offline" });
  expect(notSent!.properties.distinct_id).not.toBe(
    lost!.properties.distinct_id,
  );
  expect(posthog.sent.filter((s) => /persimmon|pangolin/i.test(s))).toEqual([]);
});

test("Confirm a message still sends and shows as sent when PostHog never answers", async ({
  page,
}) => {
  let asked = 0;
  await page.route(POSTHOG, () => {
    // Left hanging: never fulfilled, continued or aborted.
    asked += 1;
  });
  await open(page, { posthog: "on", chat: "jl" });
  await expect.poll(() => asked).toBeGreaterThan(0);

  await send(page, "Jordan Lee", "Persimmon lantern");
  await expect(said(page, "Persimmon lantern")).toBeVisible();
  await expect(page.getByText("Not sent.")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
