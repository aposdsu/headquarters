import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { Browser, BrowserContext } from "@playwright/test";

/**
 * Writes down every page of the app a test opens, by address or by clicking,
 * into the folder OPENED_PAGES names: a line for each spec, address and size
 * (the project's, "phone" or "desktop"). Does
 * nothing when it isn't set. Call what it returns when the test ends.
 */
export function recordPages(
  browser: Browser,
  spec: string,
  size: string,
): () => void {
  const folder = process.env.OPENED_PAGES;
  if (!folder) return () => {};
  const opened = new Set<string>();
  const watch = (context: BrowserContext) => {
    context.on("page", (page) =>
      // Also when the app changes the address without loading a page.
      page.on("framenavigated", (frame) => {
        if (frame !== page.mainFrame()) return;
        // A tab opened for a download has no address.
        const url = URL.parse(frame.url());
        if (url?.hostname === "localhost") opened.add(url.pathname);
      }),
    );
    return context;
  };
  browser.contexts().forEach(watch);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => watch(await newContext(options));
  return () => {
    browser.newContext = newContext;
    if (opened.size === 0) return;
    mkdirSync(folder, { recursive: true });
    appendFileSync(
      join(folder, `${process.pid}.txt`),
      [...opened]
        .map((path) => `${basename(spec)}\t${path}\t${size}\n`)
        .join(""),
    );
  };
}
