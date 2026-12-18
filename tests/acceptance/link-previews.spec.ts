import { randomUUID } from "node:crypto";
import { request as playwrightRequest, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { baseURL } from "../support/ports";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getEvent } from "../../server/events.ts";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";

// Link previews, screens: pasting a lone link into the event description's
// Rich-text editor (/events/new and /events/{id}/edit) and reading it on the
// event page. Reading a page safely (internal addresses, redirects, size) is in
// link-reading.test.ts; the cache and rate limit in link-previews.test.ts.
//
// The pages come from the fake web (fake-link-server.ts): the app servers get
// LINK_TEST_ADDRESS=127.0.0.1:<LINK_PORT> in playwright.config.ts, so every
// host ending in .test (news.test, publish.x.test) is read from it. Each test
// uses its own member, because HQ limits fetches per member, and its own
// address (a ?t= tag), because results are cached by address.
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the description editor is the textbox named "Description";
// - the editor's card holds the site name, title and description as text and a
//   button "Remove preview"; a card still loading has that button too;
// - a card's image and icon are <img> elements whose src is
//   /api/link-preview/image?url=...&part=image|icon, never the other site;
// - for readers the card is one link named "{title}, {site}, opens in a new tab"
//   with target _blank, and has no "Remove preview" button;
// - a link that keeps a card is saved as <a href="..." data-preview="">;
// - an X post's card has the site "X", the author's name, "@handle" and the text.

needsDatabase();

const tag = () => randomUUID().slice(0, 8);
const MAIN = (page: Page) => page.getByRole("main");
const TITLE = "Spring Food Drive Wrap-up";
const SITE = "The Daily Chronicle";
const DESCRIPTION =
  "Chapters collected 4,000 pounds of food across the county this spring.";

/** A member who may create events, with a sign-in, of their own. */
async function makeCreator() {
  const member = await makeMember({
    lastName: `Linker${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Events ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "edit-all-calendars" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

async function openEditor(page: Page, context: Parameters<typeof signIn>[0]) {
  const member = await makeCreator();
  await signIn(context, member.email);
  await page.goto("/events/new");
  const box = page.getByRole("textbox", { name: "Description" });
  await click(box);
  return box;
}

/** What an editor sees on Ctrl+V (or Ctrl+Shift+V, with `shift`) of copied text. */
async function paste(page: Page, text: string, shift = false) {
  const box = page.getByRole("textbox", { name: "Description" });
  if (shift) await page.keyboard.down("Shift");
  await box.evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
  if (shift) await page.keyboard.up("Shift");
}

const article = () => `http://news.test/article?t=${tag()}`;
const removeButtons = (page: Page) =>
  MAIN(page).getByRole("button", { name: "Remove preview" });
const nextLine = async (page: Page) => {
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
};

/** Pastes a good link on its own line and waits for its card: proof that
 *  everything pasted before it has been decided. */
async function sentinel(page: Page, before: number) {
  await nextLine(page);
  await paste(page, `http://news.test/fallback?t=${tag()}`);
  await expect(removeButtons(page)).toHaveCount(before + 1);
  await expect(MAIN(page).getByText("Plain Title")).toBeVisible();
}

test("Confirm a link pasted on its own into the description shows a card with the site, icon, title, description and image, and the link stays in the text", async ({
  context,
  page,
}, testInfo) => {
  const box = await openEditor(page, context);
  const url = article();
  await paste(page, url);

  const main = MAIN(page);
  await expect(main.getByText(SITE, { exact: true })).toBeVisible();
  await expect(main.getByText(TITLE, { exact: true })).toBeVisible();
  await expect(main.getByText(DESCRIPTION, { exact: true })).toBeVisible();
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(box.getByRole("link", { name: url })).toHaveAttribute(
    "href",
    url,
  );

  // The image and icon come through HQ, never straight from the other site.
  const image = main.locator('img[src*="/api/link-preview/image"]').first();
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  for (const img of await main.locator("img").all()) {
    const src = (await img.getAttribute("src")) ?? "";
    expect(new URL(src, baseURL).origin, src).toBe(new URL(baseURL).origin);
  }
  await shot(page, testInfo, "link-preview-card-in-editor");
});

test("Confirm Backspace right after the card appears removes it and leaves the plain link, and Ctrl+Z brings it back", async ({
  context,
  page,
}) => {
  const box = await openEditor(page, context);
  const url = article();
  await paste(page, url);
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();

  await page.keyboard.press("Backspace");
  await expect(removeButtons(page)).toHaveCount(0);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toHaveCount(0);
  await expect(box.getByRole("link", { name: url })).toBeVisible();

  await page.keyboard.press("Control+z");
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();
});

test("Confirm the x removes the card and leaves the plain link, and the card doesn't come back when the text is edited", async ({
  context,
  page,
}) => {
  const box = await openEditor(page, context);
  const url = article();
  await paste(page, url);
  await click(removeButtons(page));
  await expect(removeButtons(page)).toHaveCount(0);
  await expect(box.getByRole("link", { name: url })).toBeVisible();

  await page.keyboard.press("Control+End");
  await page.keyboard.type(" and more words");
  await sentinel(page, 0);
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toHaveCount(0);
});

test("Confirm a link inside a sentence stays a plain link with no card", async ({
  context,
  page,
}) => {
  const box = await openEditor(page, context);
  const url = article();
  await page.keyboard.type("Read the recap at ");
  await paste(page, url);
  await sentinel(page, 0);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toHaveCount(0);
  await expect(box.getByText("Read the recap at")).toBeVisible();
  await expect(box.getByRole("link", { name: url })).toHaveAttribute(
    "href",
    url,
  );
});

test("Confirm a link pasted with Shift held stays a plain link with no card", async ({
  context,
  page,
}) => {
  const box = await openEditor(page, context);
  const url = article();
  await paste(page, url, true);
  await sentinel(page, 0);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toHaveCount(0);
  await expect(box.getByText(url)).toBeVisible();
});

test("Confirm the fourth link in a text stays plain with the note under the field, and removing a card makes room again", async ({
  context,
  page,
}) => {
  const box = await openEditor(page, context);
  const urls = [1, 2, 3, 4].map(() => article());
  for (const [i, url] of urls.entries()) {
    if (i > 0) await nextLine(page);
    await paste(page, url);
    if (i < 3) await expect(removeButtons(page)).toHaveCount(i + 1);
  }
  const note = MAIN(page).getByText("Only the first 3 links get a preview.");
  await expect(note).toBeVisible();
  await expect(removeButtons(page)).toHaveCount(3);
  await expect(box.getByRole("link", { name: urls[3]! })).toBeVisible();

  // Taking one away makes room for the next link pasted.
  await click(removeButtons(page).first());
  await expect(removeButtons(page)).toHaveCount(2);
  await nextLine(page);
  await paste(page, article());
  await expect(removeButtons(page)).toHaveCount(3);
  // The final axe scan counts a field half under the sticky app bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm a link to a page with no title, an internal address or a slow page stays plain with no error shown", async ({
  context,
  page,
}) => {
  test.setTimeout(45_000);
  const box = await openEditor(page, context);
  const untitled = `http://news.test/notitle?t=${tag()}`;
  const slow = `http://news.test/slow?t=${tag()}`;
  await paste(page, untitled);
  await nextLine(page);
  await paste(page, "http://169.254.169.254/latest/meta-data/");
  await nextLine(page);
  await paste(page, "http://127.0.0.1/");
  await nextLine(page);
  await paste(page, slow);

  // The slow page's card shows loading first, then gives up on its own.
  await expect.poll(() => removeButtons(page).count()).toBeGreaterThan(0);
  await expect(removeButtons(page)).toHaveCount(0, { timeout: 15_000 });
  await sentinel(page, 0);
  for (const url of [untitled, slow]) {
    await expect(box.getByRole("link", { name: url })).toBeVisible();
  }
  await expect(MAIN(page).getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/couldn't|error|failed/i)).toHaveCount(0);
  // The final axe scan counts a field half under the sticky app bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm an X post link becomes a card with the author, handle and the post's text, from X's oEmbed", async ({
  context,
  page,
}, testInfo) => {
  await openEditor(page, context);
  await paste(page, "https://x.com/jack/status/1001");
  const main = MAIN(page);
  await expect(main.getByText("Jack Dorsey")).toBeVisible();
  await expect(main.getByText("@jack")).toBeVisible();
  await expect(main.getByText(/just setting up my chapter &/)).toBeVisible();
  await expect(main.getByText("X", { exact: true }).first()).toBeVisible();
  await expect(removeButtons(page)).toHaveCount(1);
  await shot(page, testInfo, "link-preview-x-post");
});

// ---- saving and reading --------------------------------------------------------

async function makeRequirementNamed(name: string) {
  const db = getDb();
  const [exec] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  await createRequirement(db, { memberId: exec!.id }, { name, kind: "hours" });
}

async function saveEvent(page: Page, title: string, requirement: string) {
  await page.getByLabel("Title").fill(title);
  const field = page
    .getByRole("group", { name: "Credit for attending", exact: true })
    .getByLabel("Requirement")
    .first();
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: requirement });
  } else {
    await click(field);
    await page.getByRole("option", { name: requirement }).first().click();
  }
  await page
    .getByRole("group", { name: "Credit for attending", exact: true })
    .getByLabel("Credit", { exact: true })
    .first()
    .fill("1h");
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

test("Confirm a saved event shows the card to readers as one link that opens in a new tab, with its image loaded through HQ, and the description marks the link as previewed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await makeRequirementNamed(`Service ${t}`);
  await openEditor(page, context);
  const url = article();
  await paste(page, url);
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();
  const id = await saveEvent(page, `Food drive ${t}`, `Service ${t}`);

  const saved = await getEvent(getDb(), id);
  expect(saved!.descriptionHtml).toMatch(/data-preview=""/);
  expect(saved!.descriptionHtml).toContain(url);

  const main = MAIN(page);
  const card = main.getByRole("link", {
    name: `${TITLE}, ${SITE}, opens in a new tab`,
  });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("href", url);
  await expect(card).toHaveAttribute("target", "_blank");
  await expect(card).toContainText(DESCRIPTION);
  await expect(removeButtons(page)).toHaveCount(0);
  const image = card.locator('img[src*="/api/link-preview/image"]').first();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  // The link itself stays in the text above the card.
  await expect(
    main.getByRole("link", { name: url, exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "link-preview-card-for-readers");

  // Pressing the card opens the page in a new tab. The browser can't resolve
  // news.test (only the app server maps it), so answer it here.
  await context.route("http://news.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>ok</title>" }),
  );
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    card.click(),
  ]);
  expect(popup.url()).toContain("news.test/article");
  await popup.close();
});

test("Confirm a card removed before saving isn't saved, and the event page shows only the plain link", async ({
  context,
  page,
}) => {
  const t = tag();
  await makeRequirementNamed(`Service ${t}`);
  await openEditor(page, context);
  const url = article();
  await paste(page, url);
  await click(removeButtons(page));
  const id = await saveEvent(page, `Plain link ${t}`, `Service ${t}`);

  const saved = await getEvent(getDb(), id);
  expect(saved!.descriptionHtml).not.toMatch(/data-preview/);
  expect(saved!.descriptionHtml).toContain(url);
  await expect(
    MAIN(page).getByRole("link", { name: url, exact: true }),
  ).toBeVisible();
  await expect(
    MAIN(page).getByRole("link", { name: /opens in a new tab/ }),
  ).toHaveCount(0);
});

test("Confirm the event's edit page shows a saved preview as a card with its x", async ({
  context,
  page,
}) => {
  const t = tag();
  await makeRequirementNamed(`Service ${t}`);
  await openEditor(page, context);
  await paste(page, article());
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();
  const id = await saveEvent(page, `Edit me ${t}`, `Service ${t}`);
  await page.goto(`/events/${id}/edit`);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();
  await expect(removeButtons(page)).toHaveCount(1);
});

// ---- the image route ---------------------------------------------------------------

test("Confirm the image route serves a cached preview's image and icon safely to a signed-in member, and is not an open proxy", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "The route is the same at both widths.");
  await openEditor(page, context);
  const url = article();
  await paste(page, url);
  await expect(removeButtons(page)).toHaveCount(1);
  await expect(MAIN(page).getByText(TITLE, { exact: true })).toBeVisible();

  const route = (target: string, part: string) =>
    `/api/link-preview/image?url=${encodeURIComponent(target)}&part=${part}`;
  for (const part of ["image", "icon"]) {
    const res = await page.request.get(route(url, part));
    expect(res.status(), part).toBe(200);
    expect(res.headers()["content-type"], part).toBe("image/png");
    expect(res.headers()["x-content-type-options"], part).toBe("nosniff");
    expect(res.headers()["content-security-policy"], part).toContain(
      "default-src 'none'",
    );
    expect((await res.body()).length, part).toBeGreaterThan(0);
  }

  // Not a cached preview's page: never fetched on a stranger's say-so.
  for (const target of [
    `http://news.test/article?t=${tag()}`,
    "http://news.test/img/card.png",
    "http://169.254.169.254/",
    "http://127.0.0.1/",
  ]) {
    const res = await page.request.get(route(target, "image"));
    expect(res.status(), target).toBe(404);
  }

  // Signed out, it serves nothing.
  const anonymous = await playwrightRequest.newContext({ baseURL });
  const res = await anonymous.get(route(url, "image"), { maxRedirects: 0 });
  expect(res.status()).not.toBe(200);
  expect(res.headers()["content-type"] ?? "").not.toContain("image/");
  await anonymous.dispose();
});
