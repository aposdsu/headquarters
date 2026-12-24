// Link cards in messages, on the test-only page that draws the whole Messages
// page on a stand-in service (Alex Kim is "me"). The stand-in knows a few
// made-up readings of pages and answers that any other gives nothing. A message
// that arrives holding one of those pages has its card.
import type { Locator, Page } from "@playwright/test";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { sidewaysScroll } from "./layout-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(async ({ context }) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // No test reads a real site, even if the page tries to.
  await context.route(
    (url) => OTHERS.test(url.hostname),
    (route) => route.abort(),
  );
});

const OTHERS =
  /(^|\.)(sandiego\.gov|instagram\.com|cdninstagram\.com|youtu\.be|youtube\.com|ytimg\.com|sunsetcoffee\.example|docs\.google\.com)$/;

const BAY = "https://sandiego.gov/mission-bay";
const BEACH_DAY = "https://instagram.com/p/beachday";
const VIDEO = "https://youtu.be/missionbay";
const MENU = "https://sunsetcoffee.example/menu";
const CHAT = "Priya Raman";

const list = (page: Page) =>
  page.getByRole("region", { name: "Messages", exact: true });
const log = (page: Page) => page.getByRole("log");
const box = (page: Page) =>
  page.getByRole("textbox", { name: `Message ${CHAT}`, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const keepLink = (page: Page) => button(page, "Remove preview, keep the link");
const cardLink = (page: Page, title: string) =>
  log(page).getByRole("link").filter({ hasText: title });
/** The address itself, as a link in a message's words. */
const plainLink = (page: Page, address: string) =>
  log(page).getByRole("link", { name: address, exact: true });
const menuItem = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });

async function open(page: Page) {
  await page.goto("/test/components/messages?chat=pr");
  await expect(box(page)).toBeVisible();
}

async function paste(page: Page, text: string) {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await box(page).click();
  await box(page).press("ControlOrMeta+V");
}

async function sendBox(page: Page) {
  await click(button(page, "Send"));
  await expect(box(page)).toHaveValue("");
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

/** Pastes, waits for the card above the box, and sends. */
async function sendWithCard(page: Page, text: string, title: string) {
  await paste(page, text);
  await expect(keepLink(page)).toBeVisible();
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  await sendBox(page);
  await expect(cardLink(page, title)).toBeVisible();
}

const receive = (page: Page, text: string) =>
  page.evaluate((words) => {
    window.dispatchEvent(
      new CustomEvent("messages-test", {
        detail: { kind: "receive", chat: "pr", from: "pr", text: words },
      }),
    );
  }, text);

/** A message's options: press and hold on a phone, a right-click on a computer. */
async function options(page: Page, target: Locator) {
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  if (!isPhone(page)) {
    // At the start of the words, so the click isn't on the link inside them.
    await target.click({ button: "right", position: { x: 6, y: 6 } });
    await expect(menuItem(page, "Copy")).toBeVisible();
    return;
  }
  await target.scrollIntoViewIfNeeded();
  const at = (await target.boundingBox())!;
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: at.x + 8, y: at.y + 10 }],
  });
  await expect(menuItem(page, "Copy")).toBeVisible();
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

/** Notes what the page asks any of the other sites for. */
function askedOthers(page: Page) {
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (OTHERS.test(url.hostname)) asked.push(url.href);
  });
  return asked;
}

test("Confirm a pasted link's card shows above the box, and its x leaves a plain link that's sent without one", async ({
  page,
}, testInfo) => {
  await open(page);
  await paste(page, BAY);
  await expect(keepLink(page)).toBeVisible();
  const title = page.getByText("Mission Bay Park", { exact: true });
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.y).toBeLessThan(
    (await box(page).boundingBox())!.y,
  );
  await expect(box(page)).toHaveValue(BAY);
  await shot(page, testInfo, "messages-link-above-box");

  await click(keepLink(page));
  await expect(title).toHaveCount(0);
  await expect(box(page)).toHaveValue(BAY);
  await sendBox(page);
  await expect(plainLink(page, BAY)).toBeVisible();
  await expect(title).toHaveCount(0);
});

test("Confirm a link sent alone shows only its card, which opens in a new tab, and the list says its title", async ({
  page,
}, testInfo) => {
  await open(page);
  await sendWithCard(page, BAY, "Mission Bay Park");
  const card = cardLink(page, "Mission Bay Park");
  await expect(card).toHaveAccessibleName(/Mission Bay Park/);
  await expect(card).toHaveAccessibleName(/sandiego\.gov/);
  await expect(card).toHaveAttribute("href", BAY);
  await expect(card).toHaveAttribute("target", "_blank");
  await expect(log(page).getByText(BAY, { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "messages-link-alone");

  if (isPhone(page)) await click(page.getByRole("button", { name: /^Back/ }));
  const row = list(page).getByRole("link", { name: new RegExp(`^${CHAT}`) });
  await expect(row).toContainText("Mission Bay Park");
  await expect(row).not.toContainText("https://");
});

test("Confirm words around a link keep their bubble, with the card too", async ({
  page,
}, testInfo) => {
  await open(page);
  const text = `Meet here first: ${MENU} then walk over`;
  await sendWithCard(page, text, "Menu | Sunset Coffee");
  await expect(log(page).getByText(text, { exact: true })).toBeVisible();
  await expect(plainLink(page, MENU)).toBeVisible();
  await shot(page, testInfo, "messages-link-with-words");
});

test("Confirm wide, square, video and small cards show as designed, and no request goes to those sites", async ({
  page,
}, testInfo) => {
  const asked = askedOthers(page);
  await open(page);
  const shapes = [
    [BAY, "Mission Bay Park", "sandiego.gov", 1.91],
    [BEACH_DAY, "Beach cleanup photos", "instagram.com", 1],
    [VIDEO, "Mission Bay from above", "youtu.be", 1.91],
    [MENU, "Menu | Sunset Coffee", "sunsetcoffee.example", null],
  ] as const;
  for (const [address, title, site, shape] of shapes) {
    await sendWithCard(page, address, title);
    const card = cardLink(page, title);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toContainText(site);
    expect((await card.boundingBox())!.width).toBeLessThanOrEqual(302);
    const picture = card.locator("img");
    if (shape === null) {
      await expect(picture).toHaveCount(0);
      expect((await card.boundingBox())!.height).toBeLessThan(100);
    } else {
      await expect
        .poll(() =>
          picture.evaluate((el) => (el as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      const size = (await picture.boundingBox())!;
      expect(size.width / size.height, title).toBeCloseTo(shape, 1);
    }
    await shot(page, testInfo, `messages-link-${site}`);
  }
  expect(asked).toEqual([]);
});

test("Confirm a page that gives nothing stays a plain link", async ({
  page,
}) => {
  await open(page);
  const address = "https://sunsetcoffee.example/nothing-here";
  await paste(page, address);
  await sendBox(page);
  await expect(plainLink(page, address)).toBeVisible();
  await expect(keepLink(page)).toHaveCount(0);
  await expect(log(page).getByText(address, { exact: true })).toBeVisible();
});

test("Confirm Remove preview in the sender's options takes the card away, and Undo brings it back", async ({
  page,
}, testInfo) => {
  await open(page);
  const text = `Meet here first: ${BAY}`;
  await sendWithCard(page, text, "Mission Bay Park");
  const words = log(page).getByText(text, { exact: true });
  await options(page, words);
  await click(menuItem(page, "Remove preview"));
  await expect(cardLink(page, "Mission Bay Park")).toHaveCount(0);
  await expect(words).toBeVisible();
  await expect(
    page.getByText("Preview removed for everyone.", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "messages-link-removed");

  await click(button(page, "Undo"));
  await expect(cardLink(page, "Mission Bay Park")).toBeVisible();
});

test("Confirm Remove preview isn't offered on someone else's message", async ({
  page,
}) => {
  await open(page);
  const text = `Look at this: ${BAY}`;
  await receive(page, text);
  await expect(cardLink(page, "Mission Bay Park")).toBeVisible();
  await options(page, log(page).getByText(text, { exact: true }));
  await expect(menuItem(page, "Remove preview")).toHaveCount(0);
});

test("Confirm the sender is told above the box that a Google file is private, and it's sent as a plain link", async ({
  page,
}, testInfo) => {
  const doc = (id: string) => `https://docs.google.com/document/d/${id}/edit`;
  const shared = doc("1madeUpSharedDocument000");
  const address = doc("1madeUpPrivateDocument00");
  const asked: unknown[] = [];
  await page.route("**/api/messages/google-file", (route) => {
    const sent = route.request().postDataJSON() as { address: string };
    asked.push(sent);
    return route.fulfill({ json: { private: sent.address === address } });
  });
  await open(page);
  const note = page.getByText(
    "Only people given access can open this. Share it so anyone with the link can view.",
    { exact: true },
  );
  const answered = page.waitForResponse("**/api/messages/google-file");
  await paste(page, shared);
  await answered;
  await expect(note).toHaveCount(0);

  await box(page).fill("");
  await paste(page, address);
  await expect(note).toBeVisible();
  expect((await note.boundingBox())!.y).toBeLessThan(
    (await box(page).boundingBox())!.y,
  );
  expect(asked).toContainEqual({ address });
  await shot(page, testInfo, "messages-link-private-file");

  await sendBox(page);
  await expect(plainLink(page, address)).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("Confirm link cards pass the accessibility check and don't scroll sideways, in light and dark", async ({
  page,
}, testInfo) => {
  await open(page);
  await sendWithCard(page, BAY, "Mission Bay Park");
  await sendWithCard(page, `Coffee after: ${MENU}`, "Menu | Sunset Coffee");
  await paste(page, VIDEO);
  await expect(keepLink(page)).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    expect(await sidewaysScroll(page), colorScheme).toBeLessThanOrEqual(0);
    await shot(page, testInfo, `messages-links-${colorScheme}`);
  }
});
