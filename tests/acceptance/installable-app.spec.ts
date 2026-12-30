import type { APIRequestContext, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// Installable app. The e2e server is built with CHAPTER_NAME=APO
// (playwright.config.ts), so the app name is "APO App" (no app name saved: the chapter name and " App") or "APO SDSU App". Icon file names are the
// engineer's choice, so every icon is
// found through the manifest and the page's <link> tags, never by path.

type Icon = { src: string; sizes?: string; type?: string; purpose?: string };
type Manifest = {
  name: string;
  short_name: string;
  display: string;
  start_url: string;
  background_color: string;
  theme_color: string;
  icons: Icon[];
};

// shell-appearance.alone.spec.ts names the app "APO SDSU App" for a moment, and
// the server keeps the first name it reads, so either name may show.
function expectAppName(m: Manifest) {
  expect(m.name).toMatch(/^(APO|APO SDSU) App$/);
  expect(m.short_name).toBe(m.name.length <= 12 ? m.name : "App");
}

const HEX = /^#[0-9a-fA-F]{6}$/;

async function manifestOf(page: Page): Promise<Manifest> {
  const href = await page
    .locator('link[rel="manifest"]')
    .getAttribute("href", { timeout: 5_000 });
  expect(href, "the page links to a web app manifest").toBeTruthy();
  const res = await page.request.get(new URL(href!, page.url()).href);
  expect(res.ok()).toBe(true);
  return (await res.json()) as Manifest;
}

/** Width and height read from a PNG's header; fails if it isn't a PNG. */
async function pngSize(request: APIRequestContext, url: string) {
  const res = await request.get(url);
  expect(res.ok(), `${url} loads`).toBe(true);
  expect(res.headers()["content-type"]).toContain("image/png");
  const b = await res.body();
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

const purposes = (i: Icon) => (i.purpose ?? "any").split(/\s+/);

async function expectIcon(
  page: Page,
  m: Manifest,
  purpose: string,
  size: number,
) {
  const icon = m.icons.find(
    (i) => purposes(i).includes(purpose) && i.sizes === `${size}x${size}`,
  );
  expect(icon, `manifest has a ${size}px ${purpose} icon`).toBeTruthy();
  const url = new URL(icon!.src, page.url()).href;
  expect(await pngSize(page.request, url)).toEqual({ w: size, h: size });
}

async function expectLinkedIcon(page: Page, selector: string, size: number) {
  const href = await page
    .locator(selector)
    .first()
    .getAttribute("href", { timeout: 5_000 });
  expect(href, `page has ${selector}`).toBeTruthy();
  const url = new URL(href!, page.url()).href;
  expect(await pngSize(page.request, url)).toEqual({ w: size, h: size });
}

test("Confirm the sign-in page offers an install manifest with the chapter's name, colors and standalone display", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  const m = await manifestOf(page);
  expectAppName(m);
  expect(m.display).toBe("standalone");
  expect(m.background_color).toMatch(HEX);
  expect(m.theme_color).toMatch(HEX);
  await expect(
    page.locator('meta[name="theme-color"]').first(),
  ).toHaveAttribute("content", HEX);
  await page.screenshot({ path: testInfo.outputPath("manifest.png") });
});

test.describe("signed in", () => {
  needsDatabase();

  test("Confirm a signed-in page links to the same manifest", async ({
    context,
    page,
  }) => {
    await page.goto("/");
    const signedOut = await page
      .locator('link[rel="manifest"]')
      .getAttribute("href");
    const signedOutManifest = await manifestOf(page);
    await signIn(context, SEEDED.exec);
    await page.goto("/");
    const m = await manifestOf(page);
    expectAppName(m);
    expect(m).toEqual(signedOutManifest);
    expect(
      await page.locator('link[rel="manifest"]').getAttribute("href"),
    ).toBe(signedOut);
  });
});

test("Confirm the manifest lists 512 and 192 icons for any and maskable, a 512 monochrome icon, and every file is a PNG of that size", async ({
  page,
}) => {
  await page.goto("/");
  const m = await manifestOf(page);
  for (const purpose of ["any", "maskable"]) {
    for (const size of [512, 192]) await expectIcon(page, m, purpose, size);
  }
  await expectIcon(page, m, "monochrome", 512);
});

test("Confirm the page links a 180 Apple touch icon and 32 and 16 favicons", async ({
  page,
}) => {
  await page.goto("/");
  await expectLinkedIcon(page, 'link[rel="apple-touch-icon"]', 180);
  await expectLinkedIcon(page, 'link[rel~="icon"][sizes="32x32"]', 32);
  await expectLinkedIcon(page, 'link[rel~="icon"][sizes="16x16"]', 16);
});

test("Confirm opening the installed app starts full screen at the home page", async ({
  page,
}) => {
  await page.goto("/");
  const m = await manifestOf(page);
  expect(m.display).toBe("standalone");
  expect(new URL(m.start_url, page.url()).pathname).toBe("/");
  const res = await page.request.get(new URL(m.start_url, page.url()).href);
  expect(res.ok()).toBe(true);
});

/** Registers the service worker (the app must do it on load) and returns its script URL. */
async function workerScript(page: Page): Promise<string> {
  await page.goto("/");
  return page.evaluate(async () => {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, no) =>
        setTimeout(() => no(new Error("No service worker registered")), 8_000),
      ),
    ]);
    return (reg.active ?? reg.waiting ?? reg.installing)!.scriptURL;
  });
}

test("Confirm the service worker script has no timers or periodic sync", async ({
  page,
}) => {
  const url = await workerScript(page);
  const res = await page.request.get(url);
  expect(res.ok()).toBe(true);
  const code = await res.text();
  expect(code.length).toBeGreaterThan(0);
  expect(code).not.toMatch(
    /setInterval|setTimeout|periodicSync|PeriodicSync|periodicsync/,
  );
});

test("Confirm the app and its service worker send no repeated requests while a page sits open", async ({
  page,
}) => {
  // A clock the test can move, so a check on a timer fires without waiting for
  // it. The worker's own timers are ruled out by the test above.
  await page.clock.install();
  await workerScript(page);
  await page.reload();
  await page.waitForLoadState("networkidle");
  const origin = new URL(page.url()).origin;
  const seen: string[] = [];
  page.context().on("request", (r) => {
    if (r.url().startsWith(origin)) seen.push(r.url());
  });
  // Requests are reported in the order they start, so once one of the test's
  // own shows up, any a timer started is already listed. The clock moves twice:
  // a timer that waits on something before asking is caught by the second.
  const markers: string[] = [];
  for (const round of [1, 2]) {
    await page.clock.fastForward("10:00");
    const marker = `${origin}/?after-idle-${round}`;
    markers.push(marker);
    await page.evaluate((url) => fetch(url), marker);
    await expect.poll(() => seen).toContain(marker);
  }
  expect(seen, "no request to HQ while the page sits idle").toEqual(markers);
});

test("Confirm the installed app shows HQ's offline page instead of the browser's error when there's no connection", async ({
  context,
  page,
}, testInfo) => {
  await workerScript(page);
  await page.reload(); // now controlled by the service worker
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.goto("/about");
  await expect(
    page.getByRole("heading", { name: "You're offline" }),
  ).toBeVisible();
  await expect(
    page.getByText("The app needs a connection to load this page."),
  ).toBeVisible();
  const tryAgain = page.getByRole("button", { name: "Try again" });
  await expect(tryAgain).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("offline.png") });

  await context.setOffline(false);
  await tryAgain.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  await tryAgain.click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /^About (APO|APO SDSU) App$/ }),
  ).toBeVisible();
});
