// Tries that fail when the test says so, to see what's on screen while the next
// one is under way.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

/**
 * Holds every server action whose body has `words`, and fails each one in the
 * browser when told to. It never reaches the server.
 */
export async function holdAndFail(page: Page, words: string) {
  const held: (() => void)[] = [];
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      request.headers()["next-action"] &&
      request.postData()?.includes(words)
    ) {
      await new Promise<void>((release) => held.push(release));
      await route.abort("failed");
    } else {
      await route.fallback();
    }
  });
  return {
    underWay: () => expect.poll(() => held.length).toBe(1),
    fail: () => held.shift()!(),
  };
}

/**
 * Fails two tries in a row. The first one's message goes as the second starts,
 * and the second raises a new one, so there's something to see and to read out.
 */
export async function expectNewMessageEachFailure(
  page: Page,
  words: string,
  message: Locator,
  tryIt: () => Promise<void>,
) {
  const tries = await holdAndFail(page, words);
  await tryIt();
  await tries.underWay();
  tries.fail();
  await expect(message).toHaveCount(1);
  await message.evaluate((el) => el.setAttribute("data-first-failure", ""));

  await tryIt();
  await tries.underWay();
  await expect(message).toHaveCount(0);
  tries.fail();
  await expect(message).toHaveCount(1);
  await expect(page.locator("[data-first-failure]")).toHaveCount(0);
}
