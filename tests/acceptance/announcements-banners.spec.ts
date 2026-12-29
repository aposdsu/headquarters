import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { optionTexts } from "./select-helpers";
import { getDb } from "../../server/db/index.ts";
import { sidewaysScroll } from "./layout-helpers";
import { openNotifications, row, rows } from "./notifications-helpers";
import {
  MAIN,
  TZ,
  makeAudience,
  makeBoardMember,
  makePoster,
  openAs,
  openForm,
  postButton,
  confirmPost,
  choose,
  makeType,
  whoFor,
  rowOf,
  said,
  tag,
  textBox,
  toAccountTypes,
} from "./announcements-helpers";
import {
  TONE_BACKGROUND,
  bannerFor,
  bannerOf,
  bannerText,
  delayWindow,
  dismiss,
  dismissal,
  endWindow,
  idOfText,
  jobKeysFor,
  labelLook,
  limitTo,
  markSeen,
  nextBanner,
  openSection,
  paintedUnder,
  popupFor,
  popupText,
  popupTitle,
  popupWindow,
  preview,
  pressInert,
  previousBanner,
  readIt,
  remove,
  sectionRow,
  seed,
  seedQuiet,
  setUntil,
  settle,
  startEarlierToday,
  stored,
  toneChoice,
  visit,
  windowField,
  popupClose,
} from "./announcements-banners-helpers";

// Banners and the form's optional sections, screens: the two collapsed rows on
// the announcement form and their fields and live previews, posting a banner
// from the form, the banner at the top of every page, closing it, paging
// through several, the executive board's, the labels on Manage announcements,
// and the notification. What the actions accept and when a window is live are
// in announcements-banners-popups.test.ts (Vitest); pop-ups' screens are in
// announcements-popups.spec.ts; with the switch off the pages are in
// announcements.switches-off.spec.ts.
//
// Every test makes its own poster, account type and readers and posts only to
// its own account type. The executive board's banner reaches the seeded board
// and admins too, so that test closes it for everyone it didn't make and deletes
// the announcement when it ends (announcements-banners-helpers.ts).
//
// A window's end can't be waited for, since the server's clock can't be moved
// from a browser test: a test that needs a window to have ended moves its
// columns into the past with SQL.
//
// Manual checks: the strip's look in dark mode, and its fold-away on Events'
// Day and Month views on phones.

needsDatabase();

const textOf = (label: string) => `${label} ${tag()}`;

/** Today's date as the date fields write it ("Thu, Mar 18"), in the chapter's zone. */
const today = () =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date());

test("Confirm the form's Show a banner and Show a pop-up when members open the app rows start collapsed reading Off, opening one shows its fields, and collapsing one turns it off but keeps what was typed until the form closes", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Sections");
  const text = textOf("Sections news");
  await signIn(context, poster.email);
  await openForm(page);

  for (const section of ["banner", "popup"] as const) {
    await expect(sectionRow(page, section)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(sectionRow(page, section)).toContainText("Off");
  }
  await expect(bannerText(page)).toHaveCount(0);
  await expect(popupTitle(page)).toHaveCount(0);
  await expect(page.getByText("What members see")).toHaveCount(0);

  await textBox(page).fill(text);
  await openSection(page, "banner");
  await expect(sectionRow(page, "banner")).not.toContainText("Off");
  await expect(bannerText(page)).toBeVisible();
  await bannerText(page).fill("Typed banner words");
  await click(toneChoice(page, "Urgent"));
  await openSection(page, "popup");
  await expect(popupTitle(page)).toBeVisible();
  await popupTitle(page).fill("Typed pop-up title");
  await shot(page, testInfo, "both-sections-open");

  // Collapsing turns each off and hides its fields.
  for (const section of ["banner", "popup"] as const) {
    await click(sectionRow(page, section));
    await expect(sectionRow(page, section)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(sectionRow(page, section)).toContainText("Off");
  }
  await expect(bannerText(page)).toHaveCount(0);
  await expect(popupTitle(page)).toHaveCount(0);

  // What was typed is kept while the form stays open.
  await openSection(page, "banner");
  await expect(bannerText(page)).toHaveValue("Typed banner words");
  await expect(toneChoice(page, "Urgent")).toBeChecked();
  await openSection(page, "popup");
  await expect(popupTitle(page)).toHaveValue("Typed pop-up title");

  // Collapsed when it's posted, neither is on, whatever was typed.
  await click(sectionRow(page, "banner"));
  await click(sectionRow(page, "popup"));
  await limitTo(page, type);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  const saved = await stored((await idOfText(text))!);
  expect(saved).toMatchObject({
    banner_text: null,
    banner_tone: null,
    popup_title: null,
  });
});

test("Confirm Show a banner has Banner text starting as the announcement's first line with a counter, Tone with Warning to start, Show from starting today and an Until that is required, up to 30 days ahead, each a date and a time", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("BannerFields");
  const start = textOf("Rush");
  const line = start + "!".repeat(62 - start.length);
  const text = `${line}\nA second line that the banner leaves out.`;

  await signIn(context, poster.email);
  await openForm(page);
  await limitTo(page, type);
  await textBox(page).fill(text);
  await openSection(page, "banner");

  await expect(bannerText(page)).toHaveValue(line);
  await expect(page.getByText("62 / 120")).toBeVisible();
  const tones = page.getByRole("radiogroup", { name: "Tone" });
  expect(
    (await tones.getByRole("radio").allInnerTexts()).map((t) => t.trim()),
  ).toEqual(["Urgent", "Warning", "Notice"]);
  await expect(toneChoice(page, "Warning")).toBeChecked();
  await expect(
    windowField(page, "banner", "Show from", "date"),
  ).toHaveAccessibleName(new RegExp(today()));
  await expect(windowField(page, "banner", "Show from", "time")).toBeVisible();
  await expect(
    windowField(page, "banner", "Until", "date"),
  ).toHaveAccessibleName(/^Until date$/);
  await expect(windowField(page, "banner", "Until", "time")).toBeVisible();
  await shot(page, testInfo, "banner-fields");

  // The time lists quarter hours only.
  const listed = await optionTexts(
    windowField(page, "banner", "Until", "time"),
  );
  expect(listed.length).toBeGreaterThan(0);
  for (const o of listed) expect(o).toMatch(/^\d{1,2}:(00|15|30|45) [AP]M$/);

  // Until is required, and a banner can't run for more than 30 days.
  await click(postButton(page));
  await expect(page.getByText("Choose when the banner ends.")).toBeVisible();
  await setUntil(page, "banner", 45);
  await click(postButton(page));
  await expect(
    page.getByText("A banner can show for up to 30 days."),
  ).toBeVisible();

  // Over 120 characters.
  await bannerText(page).fill("y".repeat(121));
  await expect(page.getByText("121 / 120")).toBeVisible();
  await click(postButton(page));
  await expect(
    page.getByText("Keep the banner text to 120 characters or fewer."),
  ).toBeVisible();
  expect(await idOfText(text)).toBeUndefined();

  // Fixed, it posts with the tone it started on.
  await bannerText(page).fill(line);
  await setUntil(page, "banner", 2);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  const saved = await stored((await idOfText(text))!);
  expect(saved).toMatchObject({ banner_text: line, banner_tone: "warning" });
  expect(saved!.popup_title).toBeNull();
});

test("Confirm Show a pop-up when members open the app has a required Title, Text starting as the announcement's text, and Show from and Until as the banner's", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("PopupFields");
  const text = `${textOf("Rush week")}\nThe second line of the announcement.`;

  await signIn(context, poster.email);
  await openForm(page);
  await limitTo(page, type);
  await textBox(page).fill(text);
  await openSection(page, "popup");

  await expect(popupTitle(page)).toHaveValue("");
  await expect(page.getByRole("textbox", { name: /^Text/ })).toHaveCount(2);
  await expect(popupText(page)).toHaveValue(text);
  await expect(
    windowField(page, "popup", "Show from", "date"),
  ).toHaveAccessibleName(new RegExp(today()));
  await expect(
    windowField(page, "popup", "Until", "date"),
  ).toHaveAccessibleName(/^Until date$/);
  await shot(page, testInfo, "popup-fields");

  await click(postButton(page));
  await expect(page.getByText("Give the pop-up a title.")).toBeVisible();
  await expect(page.getByText("Choose when the pop-up ends.")).toBeVisible();
  await popupTitle(page).fill("Rush week");
  await setUntil(page, "popup", 45);
  await click(postButton(page));
  await expect(
    page.getByText("A pop-up can show for up to 30 days."),
  ).toBeVisible();
  expect(await idOfText(text)).toBeUndefined();

  await setUntil(page, "popup", 2);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  const saved = await stored((await idOfText(text))!);
  expect(saved).toMatchObject({ popup_title: "Rush week", popup_text: text });
  expect(saved!.banner_text).toBeNull();
});

/** A quarter-hour time as the lists write it, never the empty field's "Time". */
const QUARTER_HOUR = /^\d{1,2}:(00|15|30|45) [AP]M$/;

test("Confirm Show from time opens on a quarter hour rather than empty in the banner section and in the pop-up section of a new announcement", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  await signIn(context, poster.email);
  await openForm(page);
  await openSection(page, "banner");
  await openSection(page, "popup");
  for (const section of ["banner", "popup"] as const) {
    await expect(windowField(page, section, "Show from", "time")).toHaveText(
      QUARTER_HOUR,
    );
  }
});

test("Confirm Show from time still shows a quarter hour when editing an announcement whose banner and pop-up began earlier today", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("FromTime");
  const text = textOf("From time news");
  const id = await seed(poster, {
    text,
    audience: toAccountTypes(type),
    ...bannerFor(textOf("From time banner"), "notice"),
    ...popupFor(textOf("From time pop-up"), "The pop-up's text."),
  });
  // Posted just now, a start isn't on a quarter hour; move each a few minutes
  // back so the stored time is one the lists don't hold, whatever minute it is.
  await startEarlierToday(id, "banner");
  await startEarlierToday(id, "popup");

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  await click(
    rowOf(page, text).getByRole("button", {
      name: /^More for .*announcement$/,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Edit…" }));
  for (const section of ["banner", "popup"] as const) {
    await expect(sectionRow(page, section)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(windowField(page, section, "Show from", "time")).toHaveText(
      QUARTER_HOUR,
    );
  }
});

test("Confirm each open section shows What members see with a preview that changes as its fields change, the banner in its tone's colors and the pop-up as a small window, and the preview's controls do nothing", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(textOf("Preview news"));

  // The banner as it sits at the top of a page.
  await openSection(page, "banner");
  await bannerText(page).fill("Preview banner words");
  const banner = preview(page, "banner");
  await expect(banner).toContainText("Preview banner words");
  await expect(banner).toContainText("Read it");
  for (const [name, tone] of [
    ["Urgent", "urgent"],
    ["Warning", "warning"],
    ["Notice", "notice"],
  ] as const) {
    await click(toneChoice(page, name));
    await expect
      .poll(() => paintedUnder(banner.getByText("Read it")))
      .toBe(TONE_BACKGROUND[tone]);
  }
  await bannerText(page).fill("Changed banner words");
  await expect(banner).toContainText("Changed banner words");
  await expect(banner).not.toContainText("Preview banner words");
  await shot(page, testInfo, "banner-preview");

  // Its controls do nothing: it stays, and the page stays where it is.
  await expect(banner.getByRole("button", { name: "Dismiss" })).toBeVisible();
  await pressInert(banner.getByRole("button", { name: "Dismiss" }));
  await pressInert(banner.getByText("Read it"));
  await expect(banner).toContainText("Changed banner words");
  // A click that did navigate would have started by now; let it finish first.
  await settle(page);
  await expect(page).toHaveURL(/\/announcements\/manage/);
  await expect(bannerText(page)).toHaveValue("Changed banner words");

  // The pop-up as a small rendition of its window.
  await click(sectionRow(page, "banner"));
  await openSection(page, "popup");
  await popupTitle(page).fill("Preview pop-up title");
  await popupText(page).fill("Preview pop-up words");
  const window = preview(page, "popup");
  await expect(window).toContainText("News from the chapter");
  await expect(window).toContainText("Preview pop-up title");
  await expect(window).toContainText("Preview pop-up words");
  await expect(
    window.getByRole("button", { name: "Close" }).last(),
  ).toBeVisible();
  await popupTitle(page).fill("Changed pop-up title");
  await expect(window).toContainText("Changed pop-up title");
  await expect(window).not.toContainText("Preview pop-up title");
  await pressInert(window.getByRole("button", { name: "Close" }).last());
  await expect(window).toContainText("Changed pop-up title");
  await settle(page);
  await expect(page).toHaveURL(/\/announcements\/manage/);
  await shot(page, testInfo, "popup-preview");
});

test("Confirm the pop-up preview's audience line names the members chosen by name", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { readers } = await makeAudience("Named", 2);
  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(textOf("Named audience"));
  await openSection(page, "popup");
  await popupTitle(page).fill("Named pop-up title");
  await choose(whoFor(page), "Something else\u2026");
  const window = preview(page, "popup");
  await expect(window).toContainText("Chosen people");
  for (const reader of readers) {
    // The first pick can leave its picker open, so a second search box shows;
    // the newest one is the one to type in.
    await click(
      page
        .getByPlaceholder("Search people, groups and positions")
        .filter({ visible: true })
        .last(),
    );
    await page.keyboard.type(reader.lastName);
    await click(
      page.getByRole("option", { name: new RegExp(reader.lastName) }).first(),
    );
    const done = page.getByRole("button", { name: "Done" });
    if (isPhone(page) && (await done.isVisible())) await click(done);
    else await page.keyboard.press("Escape");
  }
  for (const reader of readers) {
    await expect(window).toContainText(`Rae ${reader.lastName}`);
  }
  await expect(window).not.toContainText("Chosen people");
});

test("Confirm editing an announcement whose audience holds an account type that has since been deleted opens the form and shows the pop-up preview", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Kept");
  const gone = await makeType(`Gone${tag()}`, 9100);
  const text = textOf("Deleted type news");
  await seed(poster, {
    text,
    audience: toAccountTypes(type, gone),
    ...popupFor(textOf("Deleted type pop-up"), "The pop-up's text."),
  });
  await getDb().$client.query("delete from account_types where id = $1", [
    gone.id,
  ]);

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  await click(
    rowOf(page, text).getByRole("button", {
      name: /^More for .*announcement$/,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Edit…" }));
  await expect(textBox(page)).toHaveValue(text);
  await expect(preview(page, "popup")).toBeVisible();
});

test("Confirm a poster posts a banner and a pop-up from the form, readers in the audience get both and the notification says it is urgent, and editing the announcement with the banner collapsed ends the banner early", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("FromForm");
  const text = textOf("Form news");
  const words = textOf("Form banner words");
  const title = textOf("Form pop-up title");

  await signIn(context, poster.email);
  await openForm(page);
  await limitTo(page, type);
  await textBox(page).fill(text);
  await openSection(page, "banner");
  await bannerText(page).fill(words);
  await click(toneChoice(page, "Urgent"));
  await setUntil(page, "banner", 2);
  await openSection(page, "popup");
  await popupTitle(page).fill(title);
  await popupText(page).fill("The pop-up's own text.");
  await setUntil(page, "popup", 2);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();

  const reader = await visit(browser, readers[0]!.email, "/announcements");
  try {
    // The pop-up opens first; the banner sits behind it until it's closed.
    await expect(popupWindow(reader.page)).toContainText(title);
    await click(popupClose(reader.page));
    await expect(popupWindow(reader.page)).toBeHidden();
    await expect(bannerOf(reader.page, words)).toContainText(
      `Pat ${poster.lastName}: ${words}`,
    );
    expect(await paintedUnder(readIt(reader.page))).toBe(
      TONE_BACKGROUND.urgent,
    );
    await openNotifications(reader.page);
    await expect(
      row(reader.page, new RegExp(`posted an urgent announcement: ${text}`)),
    ).toBeVisible();

    // Edit it, collapse the banner, save: the banner ends, the pop-up is left.
    await page.goto("/announcements/manage");
    await expect(rowOf(page, text)).toContainText("Banner");
    await click(
      rowOf(page, text).getByRole("button", {
        name: /^More for .*announcement$/,
      }),
    );
    await click(page.getByRole("menuitem", { name: "Edit…" }));
    await expect(sectionRow(page, "banner")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(bannerText(page)).toHaveValue(words);
    await expect(sectionRow(page, "popup")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await click(sectionRow(page, "banner"));
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(said(page, "Saved. Nobody is notified again.")).toBeVisible();
    await expect(rowOf(page, text)).not.toContainText("Banner");
    await expect(rowOf(page, text)).toContainText("Pop-up");
    await shot(page, testInfo, "banner-ended-early");

    await reader.page.goto("/");
    await settle(reader.page);
    await expect(readIt(reader.page)).toHaveCount(0);
  } finally {
    await reader.context.close();
  }
});

test("Confirm a banner shows at the very top of every page for members in its audience, above the page's own header and under the app bar on phones, in its tone's colors, reading the poster's name, the text and Read it, which opens Announcements at that announcement, and nobody else sees it", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Top");
  const outsider = (await makeAudience("Away")).readers[0]!;
  const words = textOf("Top banner words");
  const text = textOf("Top news");
  const id = await seed(poster, {
    text,
    audience: toAccountTypes(type),
    ...bannerFor(words, "urgent"),
  });

  await signIn(context, readers[0]!.email);
  for (const path of [
    "/",
    "/announcements",
    "/events",
    "/notifications",
    "/settings",
  ]) {
    await page.goto(path);
    const strip = bannerOf(page, words);
    await expect(strip, path).toContainText(`Pat ${poster.lastName}: ${words}`);
    await expect(readIt(page), path).toBeVisible();
    expect(await paintedUnder(readIt(page)), path).toBe(TONE_BACKGROUND.urgent);
    const box = (await strip.boundingBox())!;
    const header = page.getByRole("heading", { level: 1 }).first();
    if (await header.count()) {
      expect(box.y, `${path}: above the page's header`).toBeLessThanOrEqual(
        (await header.boundingBox())!.y,
      );
    }
    if (isPhone(page)) {
      const bar = (await page
        .getByRole("button", { name: "Open menu" })
        .boundingBox())!;
      expect(box.y, `${path}: under the app bar`).toBeGreaterThanOrEqual(
        bar.y + bar.height - 1,
      );
    } else {
      // The main column, after the 280px sidebar.
      expect(box.x, `${path}: in the main column`).toBeGreaterThanOrEqual(279);
    }
  }
  await page.goto("/");
  await shot(page, testInfo, "banner-on-home");

  // Read it opens Announcements at that announcement.
  await click(readIt(page));
  await expect(page).toHaveURL(
    new RegExp(`/announcements#announcement-${id}$`),
  );
  await expect(rowOf(page, text)).toBeVisible();

  // Someone outside the audience, and the poster, see no banner on any page.
  for (const email of [outsider.email, poster.email]) {
    const away = await openAs(browser, email, "/");
    try {
      await settle(away.page);
      await expect(readIt(away.page)).toHaveCount(0);
      await expect(away.page.getByText(words)).toHaveCount(0);
      await away.page.goto("/announcements");
      await settle(away.page);
      await expect(readIt(away.page)).toHaveCount(0);
    } finally {
      await away.context.close();
    }
  }
});

test("Confirm pressing a banner's x closes it for that member on every page and every device and it never comes back, while other members still see it", async ({
  browser,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Closers", 2);
  const a = readers[0]!;
  const b = readers[1]!;
  const words = textOf("Closable banner words");
  const id = await seed(poster, {
    text: textOf("Closable news"),
    audience: toAccountTypes(type),
    ...bannerFor(words, "warning"),
  });

  const first = await visit(browser, a.email, "/");
  try {
    await expect(bannerOf(first.page, words)).toBeVisible();
    await click(dismiss(first.page));
    await expect(readIt(first.page)).toHaveCount(0);
    await expect
      .poll(() => dismissal(id, a.id))
      .toEqual({ bannerClosed: true, popupSeen: false });
    for (const path of ["/events", "/announcements", "/"]) {
      await first.page.goto(path);
      await settle(first.page);
      await expect(readIt(first.page), path).toHaveCount(0);
    }
  } finally {
    await first.context.close();
  }

  // Another device (a browser with nothing in common): still closed.
  const second = await visit(browser, a.email, "/");
  try {
    await settle(second.page);
    await expect(readIt(second.page)).toHaveCount(0);
  } finally {
    await second.context.close();
  }

  // Someone else in the audience still has it.
  const other = await visit(browser, b.email, "/");
  try {
    await expect(bannerOf(other.page, words)).toBeVisible();
  } finally {
    await other.context.close();
  }
});

test("Confirm several live banners share one area that pages through them latest first with Previous, 1 of 3 and Next, ends disabled, takes the tone of the one showing, and closing one shows the next", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Pagers");
  const first = textOf("First banner words");
  const second = textOf("Second banner words");
  const third = textOf("Third banner words");
  const audience = toAccountTypes(type);
  await seed(poster, {
    text: textOf("A"),
    audience,
    ...bannerFor(first, "notice"),
  });
  await seed(poster, {
    text: textOf("B"),
    audience,
    ...bannerFor(second, "warning"),
  });
  await seed(poster, {
    text: textOf("C"),
    audience,
    ...bannerFor(third, "urgent"),
  });

  await signIn(context, readers[0]!.email);
  await page.goto("/");
  const count = (n: number) => page.getByText(`${n} of 3`, { exact: true });

  // The latest first, in its tone, with Previous disabled at the start.
  await expect(bannerOf(page, third)).toBeVisible();
  await expect(count(1)).toBeVisible();
  await expect(previousBanner(page)).toBeDisabled();
  await expect(nextBanner(page)).toBeEnabled();
  expect(await paintedUnder(readIt(page))).toBe(TONE_BACKGROUND.urgent);
  await shot(page, testInfo, "banners-paging");

  await click(nextBanner(page));
  await expect(count(2)).toBeVisible();
  await expect(bannerOf(page, second)).toBeVisible();
  await expect(page.getByText(third)).toHaveCount(0);
  expect(await paintedUnder(readIt(page))).toBe(TONE_BACKGROUND.warning);

  await click(nextBanner(page));
  await expect(count(3)).toBeVisible();
  await expect(bannerOf(page, first)).toBeVisible();
  expect(await paintedUnder(readIt(page))).toBe(TONE_BACKGROUND.notice);
  await expect(nextBanner(page)).toBeDisabled();
  await click(previousBanner(page));
  await expect(count(2)).toBeVisible();

  // Closing the one showing shows the next, and the count follows.
  await click(dismiss(page));
  await expect(page.getByText("2 of 2", { exact: true })).toBeVisible();
  await expect(bannerOf(page, first)).toBeVisible();
  await expect(page.getByText(second)).toHaveCount(0);
  expect(await paintedUnder(readIt(page))).toBe(TONE_BACKGROUND.notice);
  await expect(nextBanner(page)).toBeDisabled();
  await click(dismiss(page));
  await expect(bannerOf(page, third)).toBeVisible();
  await expect(page.getByText(first)).toHaveCount(0);
});

test("Confirm a banner on an executive board announcement shows to the board with its lead reading the poster's name, Exec board and a colon, and to nobody outside it", async ({
  browser,
}) => {
  const poster = await makePoster();
  const board = await makeBoardMember();
  const outsider = (await makeAudience("Outside")).readers[0]!;
  const words = textOf("Board banner words");
  const id = await seedQuiet(
    poster,
    {
      text: textOf("Board news"),
      audience: { kind: "executive-board" },
      ...bannerFor(words, "notice"),
    },
    [board.id],
  );
  try {
    const seen = await visit(browser, board.email, "/");
    try {
      await expect(bannerOf(seen.page, words)).toContainText(
        `Pat ${poster.lastName} · Exec board: ${words}`,
      );
    } finally {
      await seen.context.close();
    }
    for (const email of [outsider.email, SEEDED.plain]) {
      const away = await visit(browser, email, "/");
      try {
        await settle(away.page);
        await expect(readIt(away.page)).toHaveCount(0);
        await expect(away.page.getByText(words)).toHaveCount(0);
      } finally {
        await away.context.close();
      }
    }
  } finally {
    await remove(poster, id);
  }
});

test("Confirm a banner shows only while its window includes now: not before its Show from, and gone once its Until has passed, with nothing for the member to do", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Windows");
  const audience = toAccountTypes(type);
  const live = textOf("Live banner words");
  const early = textOf("Early banner words");
  const late = textOf("Late banner words");
  const liveId = await seed(poster, {
    text: textOf("Live"),
    audience,
    ...bannerFor(live, "warning", 3),
  });
  const earlyId = await seed(poster, {
    text: textOf("Early"),
    audience,
    ...bannerFor(early, "warning", 3),
  });
  const lateId = await seed(poster, {
    text: textOf("Late"),
    audience,
    ...bannerFor(late, "warning", 3),
  });
  await delayWindow(earlyId, "banner");
  await endWindow(lateId, "banner");

  await signIn(context, readers[0]!.email);
  await page.goto("/");
  await expect(bannerOf(page, live)).toBeVisible();
  await settle(page);
  await expect(page.getByText(early)).toHaveCount(0);
  await expect(page.getByText(late)).toHaveCount(0);
  // One live banner, so there is no paging.
  await expect(page.getByText(/^\d+ of \d+$/)).toHaveCount(0);

  // Its time runs out: the next page load doesn't show it.
  await endWindow(liveId, "banner");
  await page.goto("/events");
  await settle(page);
  await expect(readIt(page)).toHaveCount(0);
});

test("Confirm a page sitting open with a banner makes no request on a timer, and no job exists for the banner's window", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Idle");
  const words = textOf("Idle banner words");
  const id = await seed(poster, {
    text: textOf("Idle news"),
    audience: toAccountTypes(type),
    ...bannerFor(words, "notice", 1),
  });
  await signIn(context, readers[0]!.email);
  // A clock the test can move, so a check on a timer fires without waiting for it.
  await page.clock.install();
  await page.goto("/");
  await expect(bannerOf(page, words)).toBeVisible();
  await settle(page);

  const origin = new URL(page.url()).origin;
  const seen: string[] = [];
  page.context().on("request", (r) => {
    if (r.url().startsWith(origin)) seen.push(r.url());
  });
  // Requests are listed in the order they start, so once one of the test's own
  // shows up, any that a timer started is already in the list.
  const markers: string[] = [];
  for (const round of [1, 2]) {
    await page.clock.fastForward("10:00");
    const marker = `${origin}/?after-idle-${round}`;
    markers.push(marker);
    await page.evaluate((url) => fetch(url), marker);
    await expect.poll(() => seen).toContain(marker);
  }
  expect(seen, "no request to HQ while the page sits open").toEqual(markers);
  expect(await jobKeysFor(id)).toEqual([]);
});

test("Confirm Manage announcements labels an announcement Banner in its tone's colors and Pop-up while each is live, the labels go when its window ends, and members never see them in Announcements, on home or in notifications", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Labels");
  const reader = readers[0]!;
  const audience = toAccountTypes(type);
  const urgent = textOf("Urgent label news");
  const warning = textOf("Warning label news");
  const notice = textOf("Notice label news");
  const popupOnly = textOf("Pop-up label news");
  const important = textOf("Important label news");
  const plain = textOf("Plain label news");

  const urgentId = await seed(poster, {
    text: urgent,
    audience,
    ...bannerFor(textOf("u"), "urgent"),
  });
  await seed(poster, {
    text: warning,
    audience,
    ...bannerFor(textOf("w"), "warning"),
    ...popupFor("Both", "Both text"),
  });
  await seed(poster, {
    text: notice,
    audience,
    ...bannerFor(textOf("n"), "notice"),
  });
  const popupId = await seed(poster, {
    text: popupOnly,
    audience,
    ...popupFor("Only", "Only text"),
  });
  await seed(poster, { text: important, audience, priority: "important" });
  await seed(poster, { text: plain, audience });
  await markSeen((await idOfText(warning))!, reader.id);
  await markSeen(popupId, reader.id);

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  const label = (text: string, name: string) =>
    rowOf(page, text).getByText(name, { exact: true });
  for (const text of [urgent, warning, notice]) {
    await expect(label(text, "Banner")).toBeVisible();
  }
  await expect(label(warning, "Pop-up")).toBeVisible();
  await expect(label(popupOnly, "Pop-up")).toBeVisible();
  for (const [text, name] of [
    [urgent, "Pop-up"],
    [notice, "Pop-up"],
    [popupOnly, "Banner"],
    [important, "Banner"],
    [important, "Pop-up"],
    [plain, "Banner"],
    [plain, "Pop-up"],
  ] as const) {
    await expect(label(text, name), `${text}: ${name}`).toHaveCount(0);
  }
  await shot(page, testInfo, "manage-labels");

  // The tone sets the variant: three different looks, Warning the same as the
  // attention-colored Important label.
  const looks = {
    urgent: await labelLook(label(urgent, "Banner")),
    warning: await labelLook(label(warning, "Banner")),
    notice: await labelLook(label(notice, "Banner")),
  };
  expect(new Set(Object.values(looks)).size).toBe(3);
  expect(looks.warning).toBe(await labelLook(label(important, "Important")));

  // Each goes when its window ends.
  await endWindow(urgentId, "banner");
  await endWindow(popupId, "popup");
  await page.goto("/announcements/manage");
  await expect(rowOf(page, urgent)).toBeVisible();
  await expect(label(urgent, "Banner")).toHaveCount(0);
  await expect(label(popupOnly, "Pop-up")).toHaveCount(0);
  await expect(label(warning, "Banner")).toBeVisible();

  // Members see the announcements, and their notifications, without the labels.
  const seen = await openAs(browser, reader.email, "/announcements");
  try {
    for (const path of ["/announcements", "/"]) {
      await seen.page.goto(path);
      // Home lists only the newest three announcements, the last three made.
      const shown =
        path === "/"
          ? [popupOnly, important, plain]
          : [urgent, warning, notice, popupOnly, important, plain];
      for (const text of shown) {
        await expect(
          MAIN(seen.page).getByText(text).first(),
          path,
        ).toBeVisible();
      }
      await expect(
        MAIN(seen.page).getByText("Banner", { exact: true }),
        path,
      ).toHaveCount(0);
      await expect(
        MAIN(seen.page).getByText("Pop-up", { exact: true }),
        path,
      ).toHaveCount(0);
    }
    await openNotifications(seen.page);
    await expect(row(seen.page, /posted an announcement\./)).toBeVisible();
    for (const each of await rows(seen.page).all()) {
      await expect(each).not.toContainText(/Banner|Pop-up/);
    }
  } finally {
    await seen.context.close();
  }
});

test("Confirm an announcement with an Urgent banner notifies readers 'posted an urgent announcement' with its first line, and one with a Warning or Notice banner reads as an ordinary announcement", async ({
  browser,
}) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Urgent");
  const audience = toAccountTypes(type);
  const loud = textOf("Rush week moves to Monday");
  const calm = textOf("Spring social is Friday");
  await seed(poster, {
    text: `${loud}\nBring a friend.`,
    audience,
    ...bannerFor(textOf("u"), "urgent"),
  });
  await seed(poster, {
    text: calm,
    audience,
    ...bannerFor(textOf("w"), "warning"),
  });

  const seen = await openAs(browser, readers[0]!.email, "/notifications");
  try {
    await expect(
      row(seen.page, `posted an urgent announcement: ${loud}`),
    ).toBeVisible();
    await expect(row(seen.page, /posted an announcement\./)).toBeVisible();
    // Only an Important or an Urgent announcement carries its first line.
    await expect(row(seen.page, calm)).toHaveCount(0);
  } finally {
    await seen.context.close();
  }
});

/** The window's width without any scrollbar. */
const windowWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.clientWidth);

test("Confirm a banner runs from the menu's edge to the window's edge on a phone, a tablet and a desktop", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Edge");
  const words = textOf("Edge banner words");
  await seed(poster, {
    text: textOf("Edge news"),
    audience: toAccountTypes(type),
    ...bannerFor(words),
  });
  await signIn(context, readers[0]!.email);

  for (const { width, beside } of [
    { width: 390, beside: null },
    { width: 768, beside: "Main pages" },
    { width: 1024, beside: "Menu" },
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const strip = MAIN(page).getByRole("status").filter({ hasText: words });
    await expect(strip).toBeVisible();
    // A phone has no menu beside the page.
    let from = 0;
    if (beside) {
      const menu = page.getByRole("navigation", { name: beside, exact: true });
      const box = (await menu.boundingBox())!;
      from = box.x + box.width;
    }
    const box = (await strip.boundingBox())!;
    expect
      .soft(
        { left: box.x, right: box.x + box.width },
        `the banner's edges at ${width}px`,
      )
      .toEqual({ left: from, right: await windowWidth(page) });
    await shot(page, testInfo, `banner-edges-${width}`);
  }
});

test("Confirm the banner preview stays inside its box on a tablet, with no margin of its own", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const poster = await makePoster();
  await signIn(context, poster.email);
  await page.setViewportSize({ width: 768, height: 900 });
  await openForm(page);
  await textBox(page).fill(textOf("Preview news"));
  await openSection(page, "banner");
  await bannerText(page).fill("Preview edge words");
  const strip = preview(page, "banner")
    .getByRole("status")
    .filter({ hasText: "Preview edge words" });
  await expect(strip).toBeVisible();
  const found = await strip.evaluate((el) => {
    const own = el.getBoundingClientRect();
    const around = el.parentElement!.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      margins: [style.marginLeft, style.marginRight],
      outside: Math.max(around.left - own.left, own.right - around.right, 0),
    };
  });
  expect(found).toEqual({ margins: ["0px", "0px"], outside: 0 });
  await shot(page, testInfo, "banner-preview-tablet");
});

/** A banner text of ordinary words, as long as one may be. */
const LONG_BANNER =
  "Chapter meeting moved to Tuesday this week so please bring " +
  "your pledge forms and sign up for the beach cleanup by Friday";

/**
 * Where an element's words are drawn: the box around all of them, how many
 * lines they take, and how far right anything lets them show (the window, and
 * each box around them that cuts off what overflows).
 */
const wordsOf = (target: Locator) =>
  target.evaluate((el) => {
    const rects: DOMRect[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
    let shown = document.documentElement.clientWidth;
    for (let at: Element | null = el; at; at = at.parentElement) {
      if (getComputedStyle(at).overflowX !== "visible") {
        shown = Math.min(shown, at.getBoundingClientRect().right);
      }
    }
    const tops: number[] = [];
    for (const r of rects) {
      if (!tops.some((top) => Math.abs(top - r.top) < 8)) tops.push(r.top);
    }
    return {
      left: Math.min(...rects.map((r) => r.left)),
      right: Math.max(...rects.map((r) => r.right)),
      top: Math.min(...rects.map((r) => r.top)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
      lines: tops.length,
      shown,
    };
  });

test("Confirm a banner as long as one may be wraps inside itself, with its link and close button in view, on a phone, a tablet and a desktop", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  expect(LONG_BANNER).toHaveLength(120);
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Long");
  await seed(poster, {
    text: textOf("Long news"),
    audience: toAccountTypes(type),
    ...bannerFor(LONG_BANNER),
  });
  await signIn(context, readers[0]!.email);

  for (const width of [390, 768, 1024]) {
    const at = `at ${width}px`;
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const strip = MAIN(page)
      .getByRole("status")
      .filter({ hasText: LONG_BANNER });
    await expect(strip).toBeVisible();
    await shot(page, testInfo, `long-banner-${width}`);
    expect
      .soft(await sidewaysScroll(page), `the page scrolls sideways ${at}`)
      .toBeLessThanOrEqual(0);

    const window = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    const words = await wordsOf(strip.getByText(LONG_BANNER));
    const box = (await strip.boundingBox())!;
    expect.soft(words.lines, `lines of text ${at}`).toBeGreaterThan(1);
    expect
      .soft(words.right, `the text ends inside the banner ${at}`)
      .toBeLessThanOrEqual(Math.min(box.x + box.width, words.shown));

    const controls = {
      "Read it": strip.getByRole("link", { name: "Read it" }),
      Dismiss: strip.getByRole("button", { name: "Dismiss" }),
    };
    for (const [name, control] of Object.entries(controls)) {
      const own = (await control.boundingBox())!;
      expect
        .soft(own.x, `${name} starts in view ${at}`)
        .toBeGreaterThanOrEqual(0);
      expect
        .soft(own.x + own.width, `${name} ends in view ${at}`)
        .toBeLessThanOrEqual(window);
      // From a tablet up, both sit on the text's row, after it.
      if (width >= 768) {
        const middle = own.y + own.height / 2;
        expect
          .soft(own.x, `${name} is right of the text ${at}`)
          .toBeGreaterThanOrEqual(words.right - 1);
        expect
          .soft(
            middle > words.top && middle < words.bottom,
            `${name} is beside the text, not above or below it, ${at}`,
          )
          .toBe(true);
      }
    }
    if (width >= 768) {
      // The banner's icon, which is for the eye only and has no name.
      const icon = (await strip.locator("svg").first().boundingBox())!;
      const middle = icon.y + icon.height / 2;
      expect
        .soft(icon.x + icon.width, `the icon is left of the text ${at}`)
        .toBeLessThanOrEqual(words.left + 1);
      expect
        .soft(
          middle > words.top && middle < words.bottom,
          `the icon is beside the text, not on a line above it, ${at}`,
        )
        .toBe(true);
    }
  }
});

test("Confirm the banner preview shows a banner as long as one may be, whole, on a tablet", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const poster = await makePoster();
  await signIn(context, poster.email);
  await page.setViewportSize({ width: 768, height: 900 });
  await openForm(page);
  await textBox(page).fill(textOf("Long preview news"));
  await openSection(page, "banner");
  await bannerText(page).fill(LONG_BANNER);
  const strip = preview(page, "banner")
    .getByRole("status")
    .filter({ hasText: LONG_BANNER });
  await expect(strip).toBeVisible();
  await shot(page, testInfo, "long-banner-preview");

  const words = await wordsOf(strip.getByText(LONG_BANNER));
  const around = await strip.evaluate(
    (el) => el.parentElement!.getBoundingClientRect().right,
  );
  expect
    .soft(words.right, "the text's right edge is inside the preview's box")
    .toBeLessThanOrEqual(Math.min(around, words.shown));
  expect
    .soft(await sidewaysScroll(page), "the page scrolls sideways")
    .toBeLessThanOrEqual(0);
});
