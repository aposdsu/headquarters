import type { Page, Request } from "@playwright/test";

/**
 * Counts the main frame's loads from here on. A page that sends itself on once
 * it shows loads again under the reader, as much as 1 second later, so
 * `settled` gives another load time to start before answering. A server
 * redirect is a second request within one load: "redirects ignored" leaves it
 * out.
 */
export function watchLoads(
  page: Page,
  redirects: "redirects counted" | "redirects ignored",
) {
  const isLoad = (request: Request) =>
    request.isNavigationRequest() &&
    request.frame() === page.mainFrame() &&
    (redirects === "redirects counted" || !request.redirectedFrom());
  let loads = 0;
  page.on("request", (request) => {
    if (isLoad(request)) loads += 1;
  });
  return {
    restart() {
      loads = 0;
    },
    async settled() {
      await page
        .waitForEvent("request", { predicate: isLoad, timeout: 2_000 })
        .catch(() => null);
      return loads;
    },
  };
}
