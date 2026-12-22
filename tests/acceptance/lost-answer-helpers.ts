// A save that reaches the server while the page never hears back, as on a phone
// whose signal drops at the wrong moment.
import type { Page } from "@playwright/test";

/**
 * Forwards the next server action whose body holds `words` and then fails it in
 * the browser. Only that one: every later request goes through untouched.
 * Returns how many answers have been lost, so a test can tell it really happened.
 */
export async function loseAnswer(page: Page, words: string) {
  const seen = { lost: 0 };
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      seen.lost === 0 &&
      request.method() === "POST" &&
      request.headers()["next-action"] &&
      request.postData()?.includes(words)
    ) {
      seen.lost += 1;
      await route.fetch();
      await route.abort("failed");
    } else {
      await route.fallback();
    }
  });
  return seen;
}
