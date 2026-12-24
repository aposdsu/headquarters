import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test, expect } from "../support/test";
import { switchOn } from "../support/switches";

// The About page and the privacy notice.
// The e2e server is built with CHAPTER_NAME=APO and
// CHAPTER_CONTACT_EMAIL=contact@example.org (playwright.config.ts).
const CONTACT = "contact@example.org";
const CALENDAR_ANCHOR = "your-google-calendar-if-you-connect-it";

async function bodyText(page: import("@playwright/test").Page) {
  return page.locator("body").innerText();
}

test("Confirm /about shows the approved About text with the app's name", async ({
  page,
}, testInfo) => {
  await page.goto("/about");
  await expect(
    page.getByRole("heading", { level: 1, name: "About APO App" }),
  ).toBeVisible();
  for (const h of [
    "What you can do in the app",
    "Who it's for",
    "How the app uses your Google account",
    "Getting help",
  ]) {
    await expect(
      page.getByRole("heading", { level: 2, name: h }),
    ).toBeVisible();
  }
  const text = await bodyText(page);
  expect(text).toContain(
    "Alpha Phi Omega chapter at San Diego State University",
  );
  expect(text).toContain("The app can't change your calendar");
  expect(text).toContain(CONTACT);
  await page.screenshot({ path: testInfo.outputPath("about.png") });
});

test("Confirm /about links to sign in and to the privacy notice", async ({
  page,
}) => {
  await page.goto("/about");
  await expect(
    page.getByRole("main").getByRole("link", { name: "Sign in" }).first(),
  ).toHaveAttribute("href", "/");
  await expect(
    page.getByRole("link", { name: "privacy notice" }).first(),
  ).toHaveAttribute("href", `/privacy#${CALENDAR_ANCHOR}`);
  const link = page.getByRole("link", { name: "privacy notice" }).first();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/privacy#${CALENDAR_ANCHOR}$`));
  await expect(
    page.getByRole("heading", {
      name: "Your Google Calendar, if you connect it",
    }),
  ).toBeVisible();
});

test("Confirm both pages have a header linking home with a Sign in link, and a footer linking About and Privacy notice", async ({
  page,
}) => {
  for (const url of ["/about", "/privacy"]) {
    await page.goto(url);
    const header = page.getByRole("banner");
    await expect(
      header.getByRole("link", { name: /APO App/ }).first(),
    ).toHaveAttribute("href", "/");
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/",
    );
    const footer = page.getByRole("contentinfo");
    await expect(footer.getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "/about",
    );
    await expect(
      footer.getByRole("link", { name: "Privacy notice" }),
    ).toHaveAttribute("href", "/privacy");
  }
});

test("Confirm /privacy covers members, guests, uploaded files, Google Calendar and recordings", async ({
  page,
}, testInfo) => {
  await page.goto("/privacy");
  await expect(
    page.getByRole("heading", { level: 1, name: "Privacy notice" }),
  ).toBeVisible();
  for (const h of [
    "What the app keeps about members",
    "Files and photos you upload",
    "Your Google Calendar, if you connect it",
    "Guests",
    "Recordings of visits and error reports",
  ]) {
    await expect(
      page.getByRole("heading", { name: h, exact: true }),
    ).toBeVisible();
  }
  const text = await bodyText(page);
  // Members' details and guests' names and emails.
  expect(text).toContain("email address and phone number");
  expect(text).toContain("name only, or by name and email address");
  // Task files and when they're deleted.
  expect(text).toContain(
    "as soon as the exec member responsible for the task approves",
  );
  expect(text).toContain("when the task closes");
  // Calendar: read-only, limited uses, removed on disconnect.
  expect(text).toContain("never adds, changes or deletes anything");
  expect(text).toContain("The free-time heat map");
  expect(text).toContain(
    "You can disconnect your calendar in the app at any time",
  );
  expect(text).toContain("deletes the busy times it saved");
  // Recordings: who can watch, how long, how to turn off.
  expect(text).toContain(
    "Only people the chapter's advisor gives a PostHog login",
  );
  expect(text).toContain("PostHog keeps recordings for up to 30 days");
  expect(text).toContain("You can turn recording off in your settings");
  // The anchor the About page links to exists.
  await expect(page.locator(`#${CALENDAR_ANCHOR}`)).toHaveCount(1);
  await page.goto(`/privacy#${CALENDAR_ANCHOR}`);
  await page.screenshot({ path: testInfo.outputPath("privacy.png") });
});

test("Confirm the chapter's name and contact address replace every placeholder on both pages", async ({
  page,
}) => {
  for (const url of ["/about", "/privacy"]) {
    await page.goto(url);
    const text = await bodyText(page);
    expect(text, `${url} shows the contact address`).toContain(CONTACT);
    expect(text, `${url} has no [placeholder] left`).not.toMatch(
      /\[[^\]\n]+\]/,
    );
    expect(text).not.toContain("Chapter name");
  }
  await page.goto("/about");
  await expect(page).toHaveTitle(/APO App/);
});

// "Static, no database connection": checked in the build output. Both routes
// must be fully prerendered, so a request runs no code and opens no connection.
test("Confirm /about and /privacy are served as static pages", async ({
  request,
}) => {
  const file = path.join(process.cwd(), ".next", "prerender-manifest.json");
  expect(existsSync(file), "run the build first").toBe(true);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {
    routes: Record<string, unknown>;
  };
  expect(Object.keys(manifest.routes)).toEqual(
    expect.arrayContaining(["/about", "/privacy"]),
  );
  for (const url of ["/about", "/privacy"]) {
    const res = await request.get(url);
    expect(res.status()).toBe(200);
    // Prerendered pages are served from the build's cache, not rendered per request.
    expect(res.headers()["x-nextjs-cache"] ?? "HIT").not.toBe("MISS");
    expect(res.headers()["cache-control"] ?? "").not.toContain("no-store");
  }
});

test("Confirm /privacy covers private messages only while they're switched on", async ({
  page,
}) => {
  await page.goto("/privacy");
  if (!switchOn("messages")) {
    await expect(
      page.getByRole("heading", { level: 1, name: "Privacy notice" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Private messages", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("cell", { name: "Cloudflare", exact: true }),
    ).toHaveCount(0);
    const text = await bodyText(page);
    expect(text).not.toContain("how Messages is used");
    expect(text).not.toContain("your private messages in every chat");
    expect(text).not.toContain("Messages of yours that are in a report");
    expect(text).not.toContain("Cloudflare's recovery history");
    return;
  }
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Private messages",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Cloudflare", exact: true }),
  ).toBeVisible();
  // The text from the deletion heading up to the next section.
  const deleted = await page
    .getByRole("heading", { name: "When your account is deleted", exact: true })
    .evaluate((heading) => {
      let text = "";
      for (
        let el = heading.nextElementSibling;
        el && el.tagName !== "H2";
        el = el.nextElementSibling
      )
        text += `${el.textContent}\n`;
      return text;
    });
  expect(deleted).toContain("your private messages in every chat");
});

test("Confirm the copies of /privacy and /help that include messages have no address of their own", async ({
  request,
}) => {
  for (const url of ["/privacy/with-messages", "/help/with-messages"])
    expect((await request.get(url)).status(), url).toBe(404);
});
