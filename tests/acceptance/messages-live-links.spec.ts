// A link's card between two signed-in members, each with a browser of their
// own, against the messages service running beside HQ. The page is on the
// example web (link-test-pages.ts), which the service reaches by hosts ending
// in ".test".
import type { Page } from "@playwright/test";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  liveMember,
  log,
  openChat,
} from "./messages-live-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(() => {
  test.skip(!switchOn("messages"), "Messages is off.");
  test.setTimeout(120_000);
});
test.afterEach(closeBrowsers);

const ADDRESS = "http://news.test/article";
const TITLE = "Spring Food Drive Wrap-up";

const card = (page: Page) =>
  log(page).getByRole("link").filter({ hasText: TITLE });

function askedTheSite(page: Page) {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "news.test") {
      asked.push(request.url());
    }
  });
  return asked;
}

async function removePreview(page: Page, words: string) {
  const target = log(page).getByText(words, { exact: true });
  const remove = page.getByRole("menuitem", {
    name: "Remove preview",
    exact: true,
  });
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  if (!isPhone(page)) {
    await target.click({ button: "right", position: { x: 6, y: 6 } });
  } else {
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const touches = await page.context().newCDPSession(page);
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: at.x + 8, y: at.y + 10 }],
    });
    await expect(remove).toBeVisible();
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touches.detach();
  }
  await click(remove);
}

test("Confirm a pasted link's card reaches the other member and goes for both when removed, with neither browser asking the other site", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);
  const asked = [askedTheSite(a.page), askedTheSite(b.page)];
  await a.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openChat(a.page, chat.id, bob.name);
  await openChat(b.page, chat.id, alice.name);

  const words = `Have a look: ${ADDRESS}`;
  await a.page.evaluate((t) => navigator.clipboard.writeText(t), words);
  await box(a.page, bob.name).click();
  await box(a.page, bob.name).press("ControlOrMeta+V");
  await expect(
    a.page.getByRole("button", { name: "Remove preview, keep the link" }),
  ).toBeVisible();
  await click(a.page.getByRole("button", { name: "Send", exact: true }));

  for (const page of [a.page, b.page]) {
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("news.test");
  }
  await shot(b.page, testInfo, "messages-live-link");
  await b.page.reload();
  await expect(card(b.page)).toBeVisible();

  await removePreview(a.page, words);
  for (const page of [a.page, b.page]) {
    await expect(card(page)).toHaveCount(0);
    await expect(log(page).getByText(words, { exact: true })).toBeVisible();
  }
  expect(asked.flat()).toEqual([]);
});
