import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { storedFiles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  openMenu,
  seenText,
  shot,
} from "./shell-helpers";
import { optionTexts } from "./select-helpers";
import { choice, openSearch, result } from "./search-helpers";
import { openNotifications, row } from "./notifications-helpers";
import { makeMember } from "./roster-helpers";
import { r2Keys } from "./stored-files-helpers";
import { loseAnswer } from "./lost-answer-helpers";
import { addDevice } from "./push-notifications-helpers";
import { query } from "./officer-table-helpers";
import {
  MAIN,
  choose,
  chooseImage,
  confirmDialog,
  confirmPost,
  countOf,
  daysAhead,
  dayName,
  dimensions,
  fillAndPost,
  makeAudience,
  makeBoardMember,
  makePhoto,
  makePoster,
  makeType,
  newButton,
  openAs,
  openForm,
  paste,
  pickAudience,
  postButton,
  priority,
  rowOf,
  said,
  schedule,
  seedAnnouncement,
  tab,
  tag,
  textBox,
  toAccountTypes,
  uploads,
  when,
  whoFor,
  TZ,
} from "./announcements-helpers";
import {
  bannerText,
  openSection,
  popupText,
  popupTitle,
  setUntil,
  toneChoice,
} from "./announcements-banners-helpers";
import {
  expectNewMessageEachFailure,
  holdAndFail,
} from "./failed-tries-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Announcements, screens: reading them (Announcements, home, notifications,
// search) and writing them (Manage announcements and its form). What the actions
// do (permissions, audiences, scheduling through one scheduled job, editing) is
// in announcements.test.ts (Vitest); with the switch off the pages are in
// announcements.switches-off.spec.ts. Banners and pop-ups are in announcements-banners.spec.ts and announcements-popups.spec.ts.
//
// Reading and managing are two pages. Announcements (/announcements) is the
// same for everyone, officers included: no "New announcement", no Posted or
// Scheduled tabs. Manage announcements (/announcements/manage) is where people
// with "Post announcements" write, schedule, edit and delete them.
//
// Every test makes its own poster, account type and readers and posts to its own
// audience, so tests never see each other's announcements.
//
// Manual checks: the green split button's look, the "Important" and "Exec board"
// label colours, the image's 320px height limit and the 720px row width on
// desktop, light and dark mode.

needsDatabase();

const textOf = (label: string) => `${label} ${tag()}`;

test("Confirm Manage announcements and its New announcement button are for people with Post announcements, and Announcements itself has no New announcement or tabs for anyone", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Reach");
  await seedAnnouncement(poster, {
    text: textOf("Open house"),
    audience: toAccountTypes(type),
  });

  // The poster: Manage announcements in the menu, with the button and the tabs.
  await signIn(context, poster.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Manage announcements" }),
  ).toBeVisible();
  await page.goto("/announcements/manage");
  await expect(
    page.getByRole("heading", { name: "Manage announcements" }),
  ).toBeVisible();
  await expect(newButton(page).first()).toBeVisible();
  await expect(tab(page, "Posted")).toBeVisible();
  await expect(tab(page, /^Scheduled/)).toBeVisible();
  await shot(page, testInfo, "manage-announcements");

  // The reading page has neither, even for the poster.
  await page.goto("/announcements");
  await expect(
    page.getByRole("heading", { name: "Announcements" }),
  ).toBeVisible();
  await expect(newButton(page)).toHaveCount(0);
  await expect(tab(page, "Posted")).toHaveCount(0);
  await expect(tab(page, /^Scheduled/)).toHaveCount(0);

  // A reader without the permission: no menu entry, no button, and the
  // management address refuses.
  const other = await openAs(
    page.context().browser()!,
    readers[0]!.email,
    "/announcements",
  );
  try {
    await expect(
      other.page.getByRole("heading", { name: "Announcements" }),
    ).toBeVisible();
    await expect(newButton(other.page)).toHaveCount(0);
    await expect(tab(other.page, "Posted")).toHaveCount(0);
    const readerMenu = await openMenu(other.page);
    await expect(
      readerMenu.getByRole("link", { name: "Manage announcements" }),
    ).toHaveCount(0);
    await other.page.goto("/announcements/manage");
    await expect(newButton(other.page)).toHaveCount(0);
    await expect(
      other.page.getByRole("heading", { name: "Manage announcements" }),
    ).toHaveCount(0);
  } finally {
    await other.context.close();
  }
});

test("Confirm a poster writes an announcement with text and an image to an account type, readers in it see it in Announcements and on home (text only there) and are notified, and nobody else sees it", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Rush");
  const outsider = (await makeAudience("Elsewhere")).readers[0]!;
  const text = textOf("Rush week starts Monday");
  const photo = await makePhoto(browser, 1200, 800);

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(text);
  await chooseImage(page, photo);
  await expect(page.getByText(photo.name).first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Remove ${photo.name}` }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace" })).toBeVisible();
  await page.getByLabel("Image description").fill("A flyer for rush week");
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: new RegExp(`^Actives`) }).uncheck();
  await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
  await expect(postButton(page)).toBeEnabled();
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  await expect(rowOf(page, text)).toBeVisible();
  await shot(page, testInfo, "posted-with-image");

  // A reader in the audience: the row with its image and its alt text.
  const reader = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    const mine = rowOf(reader.page, text);
    await expect(mine).toBeVisible();
    await expect(mine).toContainText(`Pat ${poster.lastName}`);
    await expect(
      mine.getByRole("img", { name: "A flyer for rush week" }),
    ).toBeVisible();
    await shot(reader.page, testInfo, "announcement-for-a-reader");

    // Home shows the text, without the image.
    await reader.page.goto("/");
    await expect(MAIN(reader.page).getByText(text)).toBeVisible();
    await expect(
      MAIN(reader.page).getByRole("img", { name: "A flyer for rush week" }),
    ).toHaveCount(0);
    const seeAll = MAIN(reader.page).getByRole("link", {
      name: "See all announcements",
    });
    await expect(seeAll).toBeVisible();
    await expect.poll(() => seenText(seeAll)).toBe("See all");

    // And a notification.
    await openNotifications(reader.page);
    await expect(row(reader.page, /posted an announcement/)).toBeVisible();
    await expect(row(reader.page, /posted an announcement/)).not.toContainText(
      "Important",
    );
  } finally {
    await reader.context.close();
  }

  // Someone outside the audience finds it nowhere.
  const away = await openAs(browser, outsider.email, "/announcements");
  try {
    await expect(MAIN(away.page).getByText(text)).toHaveCount(0);
    await away.page.goto("/");
    await expect(MAIN(away.page).getByText(text)).toHaveCount(0);
    await openNotifications(away.page);
    await expect(row(away.page, /posted an announcement/)).toHaveCount(0);
    await away.page.goto(
      `/search?q=${encodeURIComponent(text)}&types=announcements`,
    );
    await expect(MAIN(away.page).getByRole("link", { name: text })).toHaveCount(
      0,
    );
  } finally {
    await away.context.close();
  }
});

test("Confirm an image chosen on the form is made small as a graphic before it leaves the browser: its longest side is 2048 pixels and the stored file is smaller than the original", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const photo = await makePhoto(browser, 3200, 2400);
  await signIn(context, poster.email);
  await openForm(page);
  const sent = uploads(page);
  await chooseImage(page, photo);
  await expect(
    page.getByRole("button", { name: `Remove ${photo.name}` }),
  ).toBeVisible();
  await expect(postButton(page)).toBeEnabled();
  await expect.poll(() => sent.keys.length).toBeGreaterThan(0);

  const stored = await sent.read();
  expect(stored).toHaveLength(1);
  expect(stored[0]!.key).toMatch(/^announcement-image\//);
  expect(["image/webp", "image/jpeg"]).toContain(stored[0]!.type);
  expect(stored[0]!.bytes.length).toBeLessThan(photo.buffer.length);
  const size = await dimensions(browser, stored[0]!.bytes, stored[0]!.type);
  // The graphic level, not the photo level: text in the image stays crisp.
  expect(Math.max(size.width, size.height)).toBe(2048);
  expect(size.width / size.height).toBeCloseTo(3200 / 2400, 1);
  await shot(page, testInfo, "image-attached");
});

test("Confirm Audience starts on Everyone with its line, offers Executive board, Some account types and Something else in that order, and each shows its own line", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, (await makePoster()).email);
  await openForm(page);
  const field = whoFor(page);
  await expect(field).toContainText("Everyone");
  await expect(page.getByText(/^Covers all [\d,]+ members\.$/)).toBeVisible();

  expect(await optionTexts(field)).toEqual([
    "Everyone",
    "Executive board",
    "Some account types",
    "Something else…",
  ]);

  await choose(field, "Executive board");
  await expect(
    page.getByText(
      /Only this term's executive board and the admins see it\. Covers [\d,]+ members\./,
    ),
  ).toBeVisible();
  await choose(field, "Some account types");
  await expect(page.getByText("Choose which account types.")).toBeVisible();
  await choose(field, "Something else…");
  await expect(
    page.getByText("Groups, positions or single members."),
  ).toBeVisible();
  await shot(page, testInfo, "who-its-for");
});

test("Confirm Some account types lists a checkbox per type in Chapter settings' order with its count, ticks Actives to start, counts the audience, and posting with none ticked shows 'Choose at least one account type.'", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const first = await makeType(`Alpha${t}`, 9001);
  const second = await makeType(`Beta${t}`, 9002);
  const poster = await makePoster();
  for (let i = 0; i < 3; i++) {
    await makeMember({ lastName: `Alpha${tag()}`, typeId: first.id });
  }
  expect(await countOf(first.id)).toBe(3);

  await signIn(context, poster.email);
  await openForm(page);
  await choose(whoFor(page), "Some account types");

  const boxes = page.getByRole("checkbox");
  await expect(page.getByRole("checkbox", { name: /^Actives/ })).toBeChecked();
  const a = page.getByRole("checkbox", { name: new RegExp(first.plural) });
  const b = page.getByRole("checkbox", { name: new RegExp(second.plural) });
  await expect(a).not.toBeChecked();
  await expect(page.getByText(`${first.plural}`).first()).toBeVisible();
  await expect(
    page.getByText("3 members", { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByText("No members").first()).toBeVisible();

  // Chapter settings' order: Alpha above Beta, and both after the seeded types.
  const names = await boxes.evaluateAll((els) =>
    els.map((el) => (el.closest("label, div")?.textContent ?? "").trim()),
  );
  const at = (plural: string) => names.findIndex((n) => n.includes(plural));
  expect(at(first.plural)).toBeGreaterThan(at("Actives"));
  expect(at(second.plural)).toBeGreaterThan(at(first.plural));

  // The count follows the ticks, each person once.
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
  await a.check();
  await expect(page.getByText("Covers 3 members")).toBeVisible();
  await b.check();
  await expect(page.getByText("Covers 3 members")).toBeVisible();

  // Nothing ticked: the error replaces the count, and Post shows it.
  await a.uncheck();
  await b.uncheck();
  await expect(
    page.getByText("Choose at least one account type."),
  ).toBeVisible();
  await textBox(page).fill(textOf("No audience"));
  await click(postButton(page));
  await expect(
    page.getByText("Choose at least one account type.").first(),
  ).toBeVisible();
  await expect(said(page, "Posted.")).toHaveCount(0);
  await shot(page, testInfo, "choose-at-least-one-account-type");
});

test("Confirm Something else shows the audience picker and its chosen list, asks 'Choose who it's for.' when empty, keeps what each option had when switching, and only the option showing when it's posted counts", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Picked", 2);
  const board = await makeBoardMember();
  const text = textOf("Picker only");

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(text);
  await choose(whoFor(page), "Something else…");
  await expect(
    page.getByPlaceholder("Search people, groups and positions"),
  ).toBeVisible();
  await click(postButton(page));
  await expect(page.getByText("Choose who it's for.").first()).toBeVisible();

  // Choose the account type: the chosen list shows it and the count is the type's members.
  await pickAudience(page, new RegExp(type.name));
  await expect(page.getByText(type.name).first()).toBeVisible();
  await expect(page.getByText("Covers 2 members")).toBeVisible();

  // Each option keeps its own choices.
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
  await choose(whoFor(page), "Something else…");
  await expect(page.getByText(type.name).first()).toBeVisible();
  await choose(whoFor(page), "Some account types");
  await expect(
    page.getByRole("checkbox", { name: new RegExp(type.plural) }),
  ).toBeChecked();

  // Only the option showing when it's posted counts: Executive board here.
  await choose(whoFor(page), "Executive board");
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();

  const insider = await openAs(browser, board.email, "/announcements");
  try {
    await expect(rowOf(insider.page, text)).toBeVisible();
  } finally {
    await insider.context.close();
  }
  const reader = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    await expect(
      MAIN(reader.page).getByRole("heading", { name: "Announcements" }),
    ).toBeVisible();
    await expect(MAIN(reader.page).getByText(text)).toHaveCount(0);
  } finally {
    await reader.context.close();
  }
  await shot(page, testInfo, "audience-picker-kept-choices");
});

test("Confirm an Executive board announcement is read, notified and searched only by this term's board and the admins, each with the Exec board label, and nobody else sees it, a count of it or a line about it", async ({
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const board = await makeBoardMember();
  const outsider = (await makeAudience("Outside")).readers[0]!;
  const word = `budget${tag()}`;
  const text = `The ${word} draft is ready`;
  await seedAnnouncement(poster, {
    text,
    audience: { kind: "executive-board" },
  });

  // Board member and admin: the row with its label, the notification, and search.
  for (const email of [board.email, SEEDED.admin]) {
    const seen = await openAs(browser, email, "/announcements");
    try {
      const mine = rowOf(seen.page, text);
      await expect(mine).toBeVisible();
      await expect(mine).toContainText("Exec board");
      await expect(mine).toContainText("Executive board");
      await openNotifications(seen.page);
      await expect(
        row(seen.page, /posted an announcement/).first(),
      ).toBeVisible();
      await expect(row(seen.page, /Exec board/).first()).toBeVisible();
      await seen.page.goto(`/search?q=${word}&types=announcements`);
      await expect(MAIN(seen.page).getByText(text).first()).toBeVisible();
    } finally {
      await seen.context.close();
    }
  }

  // Everyone else, the poster included: the page, its own search, Search and the
  // Search page show nothing, no count and no "match" line.
  for (const email of [outsider.email, SEEDED.plain]) {
    const away = await openAs(browser, email, "/announcements");
    try {
      const p = away.page;
      await expect(MAIN(p).getByText(text)).toHaveCount(0);
      await p
        .getByRole("searchbox", { name: "Search announcements" })
        .or(p.getByRole("textbox", { name: "Search announcements" }))
        .first()
        .fill(word);
      await expect(
        p.getByText(`No announcements match "${word}".`),
      ).toBeVisible();
      await expect(p.getByText(text)).toHaveCount(0);

      await p.goto("/");
      await openSearch(p);
      await p.getByRole("combobox").first().fill(word);
      await expect(p.getByText(/announcements? match/)).toHaveCount(0);
      await click(choice(p, "Announcements"));
      await expect(p.getByText(text)).toHaveCount(0);
      await expect(result(p, /budget/)).toHaveCount(0);

      await p.goto(
        `/search?q=${word}&types=members,groups,events,pages,announcements`,
      );
      await expect(p.getByText(text)).toHaveCount(0);
      await expect(choice(p, "Announcements 0")).toBeVisible();
      await expect(p.getByText(/announcements? match/)).toHaveCount(0);
      await shot(p, testInfo, "exec-board-announcement-hidden");
    } finally {
      await away.context.close();
    }
  }
});

test("Confirm a row says who it's for after the time, by short plural names, and after three names ends 'and 1 more'; an Executive board row says Executive board", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const t = tag();
  const types = [
    await makeType(`One${t}`, 9101),
    await makeType(`Two${t}`, 9102),
    await makeType(`Three${t}`, 9103),
    await makeType(`Four${t}`, 9104),
  ];
  const reader = await makeAudience("Line", 1);
  // The reader belongs to none of the four, so give the first type a member.
  const inFirst = await makeMember({
    lastName: `Line${tag()}`,
    signIn: true,
    typeId: types[0]!.id,
  });
  const text = textOf("Who it is for");
  await seedAnnouncement(poster, { text, audience: toAccountTypes(...types) });
  const few = textOf("Two names");
  await seedAnnouncement(poster, {
    text: few,
    audience: toAccountTypes(types[0]!, types[1]!),
  });
  expect(reader.readers).toHaveLength(1);

  await signIn(context, inFirst.email);
  await page.goto("/announcements");
  await expect(rowOf(page, text)).toContainText(
    `${types[0]!.plural}, ${types[1]!.plural}, ${types[2]!.plural} and 1 more`,
  );
  await expect(rowOf(page, few)).toContainText(
    ` · ${types[0]!.plural}, ${types[1]!.plural}`,
  );
  await expect(rowOf(page, few)).not.toContainText("more");
});

test("Confirm Priority offers Standard to start and Important with a description under the choice, an Important announcement carries an Important label in Announcements and in notifications, and a Standard one has none", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Prio");

  await signIn(context, poster.email);
  await openForm(page);
  const field = priority(page);
  await expect(field).toContainText("Standard");
  await expect(
    page.getByText("Members are notified according to their settings."),
  ).toBeVisible();
  expect(await optionTexts(field)).toEqual(["Standard", "Important"]);
  await choose(field, "Important");
  await expect(
    page.getByText(
      "Marked Important in Announcements and in members' notifications.",
    ),
  ).toBeVisible();

  const loud = textOf("Loud news");
  const calm = textOf("Calm news");
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
  await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
  await fillAndPost(page, loud);
  await seedAnnouncement(poster, {
    text: calm,
    audience: toAccountTypes(type),
  });

  const reader = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    await expect(rowOf(reader.page, loud)).toContainText("Important");
    await expect(rowOf(reader.page, calm)).not.toContainText("Important");
    await shot(reader.page, testInfo, "important-label");
    await openNotifications(reader.page);
    await expect(row(reader.page, /important announcement/)).toContainText(
      "Important",
    );
    await expect(row(reader.page, /posted an announcement/)).not.toContainText(
      "Important",
    );
  } finally {
    await reader.context.close();
  }
});

test("Confirm a link pasted on a line of its own shows its card under the text box, a link inside a sentence stays plain, deleting the link removes the card, and readers see the card under the text opening in a new tab, with no card on home", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Cards");
  const url = `http://news.test/article?t=${tag()}`;
  const text = textOf("Read the recap");

  await signIn(context, poster.email);
  await openForm(page);
  const main = MAIN(page);
  const cards = main.getByRole("button", { name: "Remove preview" });
  // The form's own cards: the list it was opened from can stay in the page,
  // hidden, with the same article on an announcement someone already posted.
  const preview = main.getByTestId("link-preview-card");

  await textBox(page).fill(`${text}\n`);
  await paste(page, url);
  await expect(cards).toHaveCount(1);
  await expect(
    preview.getByText("Spring Food Drive Wrap-up", { exact: true }),
  ).toBeVisible();
  expect(await textBox(page).inputValue()).toContain(url);
  await shot(page, testInfo, "card-under-the-text-box");

  // Deleting the link's text takes its card away.
  await textBox(page).fill(text);
  await expect(cards).toHaveCount(0);

  // Inside a sentence, a link stays plain: pasted after words on the same line,
  // it gets no card. A good link on its own line after it does, which proves the
  // first was decided.
  const other = `http://news.test/fallback?t=${tag()}`;
  await textBox(page).fill(`${text}, see `);
  await paste(page, url);
  await textBox(page).press("Control+End");
  await textBox(page).press("Enter");
  await paste(page, other);
  await expect(cards).toHaveCount(1);
  await expect(preview.getByText("Plain Title")).toBeVisible();
  await expect(
    preview.getByText("Spring Food Drive Wrap-up", { exact: true }),
  ).toHaveCount(0);

  // Post it: readers see the card (the lone link) under the text.
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
  await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();

  const reader = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    const mine = rowOf(reader.page, text);
    const card = mine.getByRole("link", {
      name: /Plain Title.*opens in a new tab/,
    });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("target", "_blank");
    await expect(card).toHaveAttribute("href", other);
    await reader.page.goto("/");
    await expect(MAIN(reader.page).getByText(text)).toBeVisible();
    await expect(
      MAIN(reader.page).getByRole("link", { name: /opens in a new tab/ }),
    ).toHaveCount(0);
  } finally {
    await reader.context.close();
  }
});

/** The chapter's date ("2026-03-19") and minutes past midnight, now. */
function chapterNow() {
  const at = new Date();
  const [hour, minute] = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(at)
    .split(":")
    .map(Number);
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at),
    minutes: hour! * 60 + minute!,
  };
}

test("Confirm Schedule… asks for a date and a quarter-hour time without past times, the button then reads 'Schedule for ...', and Post now in its menu undoes it", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  await signIn(context, poster.email);
  // The dialog counts from when the form loaded, which is between these two
  // readings. Loaded again if the chapter's day turns in between.
  let before = chapterNow();
  await openForm(page);
  let after = chapterNow();
  while (before.date !== after.date) {
    before = chapterNow();
    await openForm(page);
    after = chapterNow();
  }
  await textBox(page).fill(textOf("Later"));

  await click(page.getByRole("button", { name: "More ways to post" }));
  await click(
    page
      .getByRole("menuitem", { name: "Schedule…" })
      .or(page.getByRole("option", { name: "Schedule…" }))
      .first(),
  );
  const dialog = page.getByRole("dialog", {
    name: "Schedule the announcement",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Posts at the time you pick.")).toBeVisible();

  // It opens on today, or on tomorrow once no quarter hour is left today:
  // from 11:45 PM.
  const today = new Date(`${before.date}T12:00:00Z`);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const lastQuarter = 23 * 60 + 45;
  // The field adds the year to a day outside this one, as tomorrow can be.
  const written = (d: Date) =>
    d.getUTCFullYear() === today.getUTCFullYear()
      ? dayName(d)
      : `${dayName(d)}, ${d.getUTCFullYear()}`;
  const openings = [
    ...(before.minutes < lastQuarter ? [written(today)] : []),
    ...(after.minutes >= lastQuarter ? [written(tomorrow)] : []),
  ];
  const dateField = dialog.getByLabel(/^Date\b/);
  await expect(dateField).toHaveAccessibleName(
    new RegExp(`^Date, (${openings.join("|")})$`),
  );
  const onTomorrow = (await dateField.innerText()).trim() === written(tomorrow);

  // Quarter hours only: :00, :15, :30 and :45, on today nothing past, and on
  // tomorrow every one of the day's.
  const time = dialog.getByLabel("Time", { exact: true });
  const listed = await optionTexts(time);
  expect(listed.length).toBeGreaterThan(0);
  for (const o of listed) expect(o).toMatch(/^\d{1,2}:(00|15|30|45) [AP]M$/);
  const minutes = (s: string) => {
    const [, h, m, ap] = /^(\d+):(\d+) ([AP]M)$/.exec(s)!;
    return (Number(h) % 12) * 60 + Number(m) + (ap === "PM" ? 720 : 0);
  };
  if (onTomorrow) {
    expect(listed).toHaveLength(96);
    expect(new Set(listed.map(minutes)).size).toBe(96);
  } else {
    expect(Math.min(...listed.map(minutes))).toBeGreaterThan(before.minutes);
  }
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();

  const day = daysAhead(3);
  await schedule(page, day, "9:00 AM");
  const label = `Schedule for ${dayName(day)}, 9:00 AM`;
  await expect(page.getByRole("button", { name: label })).toBeVisible();
  await shot(page, testInfo, "schedule-button");

  await click(page.getByRole("button", { name: "More ways to post" }));
  await click(
    page
      .getByRole("menuitem", { name: "Post now" })
      .or(page.getByRole("menuitemradio", { name: "Post now" }))
      .or(page.getByRole("option", { name: "Post now" }))
      .first(),
  );
  await expect(postButton(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Schedule for/ })).toHaveCount(
    0,
  );
});

/** The Scheduled tab with a counter of one or more. */
const SCHEDULED_WITH_COUNT = /^Scheduled\s*[1-9]\d*$/;

/**
 * Deletes what a poster left waiting. Every poster's Manage announcements lists
 * it, so one left behind shows up in other tests.
 */
const unschedule = (posterId: string) =>
  query(
    "delete from announcements where posted_by = $1 and posted_at is null",
    [posterId],
  );

test("Confirm a scheduled announcement shows on the Scheduled tab with a counter, 'Posts ...', Edit and Post now, nobody else sees it until it posts, and Post now posts it at once with 'Posted.'", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Later");
  const text = textOf("Spring social");
  const day = daysAhead(2);

  try {
    await signIn(context, poster.email);
    await openForm(page);
    await textBox(page).fill(text);
    await choose(whoFor(page), "Some account types");
    await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
    await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
    await schedule(page, day, "9:00 AM");
    await click(page.getByRole("button", { name: /^Schedule for/ }));
    await confirmPost(page);
    await expect(
      said(page, `Scheduled for ${dayName(day)}, 9:00 AM.`),
    ).toBeVisible();

    // Others' waiting announcements are counted too, so only that there's a count.
    await expect(tab(page, SCHEDULED_WITH_COUNT)).toBeVisible();
    await click(tab(page, /^Scheduled/));
    const scheduled = rowOf(page, text);
    await expect(scheduled).toContainText(`Posts ${dayName(day)}, 9:00 AM`);
    await expect(scheduled.getByRole("button", { name: "Edit" })).toBeVisible();
    await expect(
      scheduled.getByRole("button", { name: "Post now" }),
    ).toBeVisible();
    await shot(page, testInfo, "scheduled-tab");

    // Not seen, and nobody told, before it posts.
    const reader = await openAs(browser, readers[0]!.email, "/announcements");
    try {
      await expect(
        MAIN(reader.page).getByRole("heading", { name: "Announcements" }),
      ).toBeVisible();
      await expect(MAIN(reader.page).getByText(text)).toHaveCount(0);
      await openNotifications(reader.page);
      await expect(row(reader.page, /posted an announcement/)).toHaveCount(0);

      await click(scheduled.getByRole("button", { name: "Post now" }));
      await confirmPost(page);
      await expect(said(page, "Posted.")).toBeVisible();
      await expect(scheduled).toHaveCount(0);
      await reader.page.goto("/announcements");
      await expect(rowOf(reader.page, text)).toBeVisible();
      await openNotifications(reader.page);
      await expect(row(reader.page, /posted an announcement/)).toBeVisible();
    } finally {
      await reader.context.close();
    }
  } finally {
    await unschedule(poster.id);
  }
});

test("Confirm editing a scheduled announcement from its row keeps it scheduled with the new text", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Edits");
  await signIn(context, poster.email);
  try {
    const text = textOf("Old plan");
    const later = new Date(Date.now() + 3 * 86_400_000);
    const wall = `${later.toISOString().slice(0, 10)}T09:00`;
    await seedAnnouncement(poster, {
      text,
      audience: toAccountTypes(type),
      postAt: wall,
    });
    await page.goto("/announcements/manage");
    await click(tab(page, /^Scheduled/));
    await click(rowOf(page, text).getByRole("button", { name: "Edit" }));
    await expect(textBox(page)).toHaveValue(text);
    await textBox(page).fill(`${text} changed`);
    const send = page.getByRole("button", {
      name: /^(Schedule for|Save changes)/,
    });
    // "Schedule for ..." shows the preview first; a plain save doesn't.
    const previews = (await send.innerText()).startsWith("Schedule for");
    await click(send);
    if (previews) await confirmPost(page);
    await expect(said(page, /^Scheduled for /)).toBeVisible();
    await page.goto("/announcements/manage");
    await click(tab(page, SCHEDULED_WITH_COUNT));
    await expect(rowOf(page, `${text} changed`)).toBeVisible();
    await expect(rowOf(page, `${text} changed`)).toContainText("Posts");
  } finally {
    await unschedule(poster.id);
  }
});

test("Confirm editing a posted announcement changes it for everyone with 'Saved. Nobody is notified again.' and an Edited mark, and deleting asks first, then removes it for everyone with 'Deleted.'", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Change");
  const text = textOf("Meeting at six");
  await seedAnnouncement(poster, { text, audience: toAccountTypes(type) });

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  const mine = rowOf(page, text);
  await click(mine.getByRole("button", { name: /^More for .*announcement$/ }));
  await click(page.getByRole("menuitem", { name: "Edit…" }));
  await expect(
    page.getByRole("heading", { name: "Edit announcement" }),
  ).toBeVisible();
  await expect(textBox(page)).toHaveValue(text);
  await textBox(page).fill(`${text} (now at seven)`);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(said(page, "Saved. Nobody is notified again.")).toBeVisible();
  await expect(rowOf(page, `${text} (now at seven)`)).toContainText("Edited");

  const reader = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    await expect(rowOf(reader.page, `${text} (now at seven)`)).toBeVisible();
    await openNotifications(reader.page);
    await expect(row(reader.page, /posted an announcement/)).toHaveCount(1);
  } finally {
    await reader.context.close();
  }

  const changed = rowOf(page, `${text} (now at seven)`);
  await click(
    changed.getByRole("button", { name: /^More for .*announcement$/ }),
  );
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  await expect(page.getByText("Delete this announcement?")).toBeVisible();
  await shot(page, testInfo, "delete-announcement");
  await click(page.getByRole("button", { name: "Delete announcement" }));
  await expect(said(page, "Deleted.")).toBeVisible();
  await expect(rowOf(page, text)).toHaveCount(0);

  const after = await openAs(browser, readers[0]!.email, "/announcements");
  try {
    await expect(MAIN(after.page).getByText(text)).toHaveCount(0);
  } finally {
    await after.context.close();
  }
});

test("Confirm the Announcements page's own search narrows to text, poster or audience, counts only what the member may read, and shows 'No announcements match' with Clear search when nothing does", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster("Searchable");
  const { type, readers } = await makeAudience("Finders");
  const car = textOf("Car wash Saturday");
  const bake = textOf("Bake sale Friday");
  await seedAnnouncement(poster, { text: car, audience: toAccountTypes(type) });
  await seedAnnouncement(poster, {
    text: bake,
    audience: toAccountTypes(type),
  });
  await seedAnnouncement(poster, {
    text: `${textOf("Hidden budget")}`,
    audience: { kind: "executive-board" },
  });

  await signIn(context, readers[0]!.email);
  await page.goto("/announcements");
  const field = page
    .getByRole("searchbox", { name: "Search announcements" })
    .or(page.getByRole("textbox", { name: "Search announcements" }))
    .first();
  await expect(field).toBeVisible();

  await field.fill(car);
  await expect(rowOf(page, car)).toBeVisible();
  await expect(rowOf(page, bake)).toHaveCount(0);

  // The poster's name matches both.
  await field.fill(poster.lastName);
  await expect(rowOf(page, car)).toBeVisible();
  await expect(rowOf(page, bake)).toBeVisible();

  // So does the audience's name.
  await field.fill(type.plural);
  await expect(rowOf(page, car)).toBeVisible();
  await expect(rowOf(page, bake)).toBeVisible();

  // The board's announcement is never found by a reader outside the board.
  await field.fill("Hidden budget");
  await expect(
    page.getByText(`No announcements match "Hidden budget".`),
  ).toBeVisible();
  await shot(page, testInfo, "no-announcements-match");
  await click(page.getByRole("button", { name: "Clear search" }));
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(rowOf(page, car)).toBeVisible();
});

test("Confirm Search has an Announcements choice that starts off and adds its group after Pages with only readable results, and the include line offers it when it would match", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Overlay");
  const word = `quokka${tag()}`;
  const text = `A ${word} visit is planned`;
  await seedAnnouncement(poster, { text, audience: toAccountTypes(type) });

  await signIn(context, readers[0]!.email);
  await page.goto("/");
  await openSearch(page);
  await expect(choice(page, "Announcements")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const box = page.getByRole("combobox").first();
  await box.fill(word);
  await expect(page.getByText(`No results for "${word}".`)).toBeVisible();
  await expect(page.getByText("1 announcement matches.")).toBeVisible();

  await click(
    page
      .getByRole("button", { name: "Include announcements" })
      .or(page.getByRole("link", { name: "Include announcements" }))
      .first(),
  );
  await expect(choice(page, "Announcements")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const found = result(page, new RegExp(`^A ${word}`));
  await expect(found).toBeVisible();
  await expect(found).toContainText(`Pat ${poster.lastName}`);
  await shot(page, testInfo, "search-announcements-group");

  // Turning it off takes the group away again.
  await click(choice(page, "Announcements"));
  await expect(found).toHaveCount(0);
  await click(choice(page, "Announcements"));
  await click(found);
  await expect(page).toHaveURL(/\/announcements/);

  // The Search page lists them as results once the type is on.
  await page.goto(
    `/search?q=${word}&types=members,groups,events,pages,announcements`,
  );
  await expect(choice(page, "Announcements 1")).toBeVisible();
  await expect(MAIN(page).getByText(word).first()).toBeVisible();
});

const textsPostedBy = async (memberId: string) =>
  (
    await query<{ text: string }>(
      "select text from announcements where posted_by = $1 order by created_at",
      [memberId],
    )
  ).map((r) => r.text);

/** Ticks one account type in "Some account types", and none of the usual one. */
async function onlyType(page: Page, plural: string) {
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
  await page.getByRole("checkbox", { name: new RegExp(`^${plural}`) }).check();
}

test("Confirm New announcement pressed again in the same visit, right after posting one, opens an empty form, and a second announcement posts", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Twice");
  const first = textOf("First of two");
  const second = textOf("Second of two");

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(first);
  await onlyType(page, type.plural);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  await expect(rowOf(page, first)).toBeVisible();

  // The app's own button, with no reload in between.
  await click(newButton(page).first());
  await expect(textBox(page)).toHaveValue("");
  await expect(whoFor(page)).toContainText("Everyone");
  await shot(page, testInfo, "new-announcement-again");
  await textBox(page).fill(second);
  await onlyType(page, type.plural);
  await click(postButton(page));
  await confirmPost(page);
  await expect(rowOf(page, second)).toBeVisible();

  await expect.poll(() => textsPostedBy(poster.id)).toEqual([first, second]);
});

/** Posts once with the answer lost, leaving the filled form and its error. */
async function postWithAnswerLost(
  page: Page,
  posterId: string,
  typePlural: string,
  text: string,
) {
  await openForm(page);
  await textBox(page).fill(text);
  await onlyType(page, typePlural);
  await click(postButton(page));
  await expect(confirmDialog(page)).toBeVisible();
  const seen = await loseAnswer(page, text);
  await confirmPost(page);
  await expect(
    confirmDialog(page).getByText(
      "Couldn't post the announcement. Check your connection and try again.",
    ),
  ).toBeVisible();
  expect(seen.lost, "the answer to the post was lost").toBe(1);
  await click(
    confirmDialog(page).getByRole("button", { name: "Back to editing" }),
  );
  await expect(textBox(page)).toHaveValue(text);
  await expect.poll(() => textsPostedBy(posterId)).toEqual([text]);
}

test("Confirm a changed second try at an announcement that had already posted says the changes weren't saved, with a toast that stays and whose Edit opens it, and posts nothing twice", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Retry");
  const text = textOf("The version that went out");

  await signIn(context, poster.email);
  // A clock the test can move, to prove the toast doesn't time out.
  await page.clock.install();
  await postWithAnswerLost(page, poster.id, type.plural, text);

  await textBox(page).fill(`${text} with a correction`);
  await click(postButton(page));
  await confirmPost(page);
  const toast = said(
    page,
    "Your first try did go through. What you changed after it wasn't saved.",
  );
  await expect(toast).toBeVisible();
  await expect(
    page.getByText(
      "Couldn't post the announcement. Check your connection and try again.",
    ),
  ).toHaveCount(0);
  await expect(page).toHaveURL(/\/announcements\/manage/);
  await expect(
    page.getByRole("heading", { name: "Manage announcements" }),
  ).toBeVisible();
  await page.clock.runFor("01:00");
  await expect(toast).toBeVisible();
  await shot(page, testInfo, "already-posted");
  expect(await textsPostedBy(poster.id)).toEqual([text]);

  await click(
    page
      .getByRole("button", { name: "Edit", exact: true })
      .or(page.getByRole("link", { name: "Edit", exact: true })),
  );
  await expect(
    page.getByRole("heading", { name: "Edit announcement" }),
  ).toBeVisible();
  await expect(textBox(page)).toHaveValue(text);
});

test("Confirm a changed second try at an announcement that had already been scheduled says the same, and Edit opens what was scheduled", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "the same at both widths");
  const poster = await makePoster();
  const { type } = await makeAudience("Sched");
  const text = textOf("The version that was scheduled");

  try {
    await signIn(context, poster.email);
    await openForm(page);
    await textBox(page).fill(text);
    await onlyType(page, type.plural);
    await schedule(page, daysAhead(3), "9:00 AM");
    const send = page.getByRole("button", { name: /^Schedule for/ });
    await click(send);
    await expect(confirmDialog(page)).toBeVisible();
    const lost = await loseAnswer(page, text);
    await confirmPost(page);
    await expect(
      said(
        page,
        "Couldn't schedule the announcement. Check your connection and try again.",
      ),
    ).toBeVisible();
    expect(lost.lost, "the answer to the schedule was lost").toBe(1);
    await click(
      confirmDialog(page).getByRole("button", { name: "Back to editing" }),
    );

    await textBox(page).fill(`${text} with a correction`);
    await click(send);
    await confirmPost(page);
    await expect(
      said(
        page,
        "Your first try did go through. What you changed after it wasn't saved.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "already-scheduled");
    await click(
      page
        .getByRole("button", { name: "Edit", exact: true })
        .or(page.getByRole("link", { name: "Edit", exact: true })),
    );
    await expect(textBox(page)).toHaveValue(text);
  } finally {
    await unschedule(poster.id);
  }
});

test("Confirm a second try with the same words at an announcement that had already posted says 'Posted.' and posts nothing twice", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Same");
  const text = textOf("Said once");

  await signIn(context, poster.email);
  await postWithAnswerLost(page, poster.id, type.plural, text);

  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  await expect(rowOf(page, text)).toBeVisible();
  await expect(
    page.getByText(
      "Couldn't post the announcement. Check your connection and try again.",
    ),
  ).toHaveCount(0);
  await shot(page, testInfo, "posted-on-second-try");
  expect(await textsPostedBy(poster.id)).toEqual([text]);
});

test("Confirm a second try the server refuses for the words clears the lost try's error and says why at the field", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Refused");
  const text = textOf("Refused the second time");

  await signIn(context, poster.email);
  await postWithAnswerLost(page, poster.id, type.plural, text);

  const lostTry = page.getByText(
    "Couldn't post the announcement. Check your connection and try again.",
  );
  // The form catches empty words itself, so they're emptied on the way.
  await click(postButton(page));
  await expect(confirmDialog(page)).toBeVisible();
  await page.route("**/*", async (route) => {
    const request = route.request();
    const body = request.postData();
    if (request.headers()["next-action"] && body?.includes(text)) {
      await route.fallback({ postData: body.replace(text, "") });
    } else {
      await route.fallback();
    }
  });
  await confirmPost(page);

  await expect(
    said(page, "Write the announcement before posting it."),
  ).toBeVisible();
  await expect(confirmDialog(page)).toHaveCount(0);
  await expect(lostTry).toHaveCount(0);
  expect(await textsPostedBy(poster.id)).toEqual([text]);
});

test("Confirm a second failed try at an announcement takes the first error away and raises a new one", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Failing");
  const text = textOf("Never gets through");

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(text);
  await onlyType(page, type.plural);
  await click(postButton(page));
  await expect(confirmDialog(page)).toBeVisible();
  await expectNewMessageEachFailure(
    page,
    text,
    confirmDialog(page).getByText(
      "Couldn't post the announcement. Check your connection and try again.",
    ),
    () => confirmPost(page),
  );
  expect(await textsPostedBy(poster.id)).toEqual([]);
});

/** A type with two members, and another that builds on it with one. */
async function makeBuiltOnTypes() {
  const t = tag();
  const base = await makeType(`Stem${t}`, 9200);
  const built = await makeType(`Branch${t}`, 9201);
  await query("update account_types set builds_on_id = $2 where id = $1", [
    built.id,
    base.id,
  ]);
  for (let i = 0; i < 2; i++) {
    await makeMember({ lastName: `Stem${tag()}`, typeId: base.id });
  }
  const builtMember = await makeMember({
    lastName: `Branch${tag()}`,
    signIn: true,
    typeId: built.id,
  });
  return { base, built, builtMember };
}

test("Confirm ticking an account type also ticks and locks the types that build on it, counts their members, says how to leave one out, and the posted row names both", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { base, built, builtMember } = await makeBuiltOnTypes();
  const text = textOf("For the base type");

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(text);
  await choose(whoFor(page), "Some account types");
  await expect(
    page.getByText(
      "Choose which account types. Types that build on them are included.",
    ),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();

  const baseBox = page.getByRole("checkbox", {
    name: new RegExp(`^${base.plural}`),
  });
  const builtBox = page.getByRole("checkbox", {
    name: new RegExp(`^${built.plural}`),
  });
  await expect(
    page.getByText(`3 members, includes ${built.plural}`),
  ).toBeVisible();
  await expect(builtBox).not.toBeChecked();

  await baseBox.check();
  await expect(builtBox).toBeChecked();
  await expect(builtBox).toBeDisabled();
  await expect(builtBox).toHaveAccessibleDescription(
    new RegExp(`Included with ${base.plural}`),
  );
  // The line takes the count's place in that type's row.
  const builtRow = page
    .locator("li, label, div")
    .filter({ has: builtBox })
    .filter({ hasText: `Included with ${base.plural}` })
    .last();
  await expect(builtRow).toBeVisible();
  await expect(builtRow).not.toContainText(/\d+ members?|No members/);
  await expect(
    page.getByText(
      "Covers 3 members. To leave a type out, choose groups or members under Something else…",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "type-included");

  await baseBox.uncheck();
  await expect(builtBox).not.toBeChecked();
  await expect(builtBox).toBeEnabled();

  await baseBox.check();
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  const line = `${base.plural}, ${built.plural}`;
  await expect(rowOf(page, text)).toContainText(line);

  const reader = await openAs(browser, builtMember.email, "/announcements");
  try {
    await expect(rowOf(reader.page, text)).toContainText(line);
  } finally {
    await reader.context.close();
  }
});

test("Confirm the Something else picker says which types a chosen account type includes, and shows an included type ticked, locked and why", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { base, built } = await makeBuiltOnTypes();

  await signIn(context, poster.email);
  await openForm(page);
  await choose(whoFor(page), "Something else…");
  const field = page.getByPlaceholder("Search people, groups and positions");
  const done = page.getByRole("button", { name: "Done" });
  const close = async () => {
    if (isPhone(page) && (await done.isVisible())) await click(done);
    else await page.keyboard.press("Escape");
    await expect(
      page.getByRole("option", { name: new RegExp(`^${base.plural}`) }),
    ).toHaveCount(0);
  };

  await click(field);
  await page.keyboard.type(base.plural);
  await click(
    page.getByRole("option", { name: new RegExp(`^${base.plural}`) }),
  );
  await close();
  await expect(
    page.getByText(new RegExp(`^Includes ${built.plural}$`)),
  ).toBeVisible();

  await click(field);
  await page.keyboard.press("Control+A");
  await page.keyboard.type(built.plural);
  const included = page.getByRole("option", {
    name: new RegExp(`^${built.plural}`),
  });
  await expect(included).toBeDisabled();
  await expect(included).toContainText(`Included with ${base.plural}`);
  await expect
    .poll(() =>
      included.evaluate(
        (el) =>
          el.getAttribute("aria-selected") === "true" ||
          el.getAttribute("aria-checked") === "true" ||
          el.querySelector("input:checked") !== null,
      ),
    )
    .toBe(true);
  await shot(page, testInfo, "included-type-in-picker");
});

test("Confirm Manage announcements lists another officer's announcement to a type the viewer isn't in, which they can delete but don't see on Announcements, and leaves out the executive board's", async ({
  context,
  page,
}, testInfo) => {
  const author = await makePoster("Author");
  const viewer = await makePoster("Viewer");
  const { type } = await makeAudience("Theirs");
  const word = `handover${tag()}`;
  const toType = `The ${word} for that type`;
  const toBoard = `The ${word} for the board`;
  await seedAnnouncement(author, {
    text: toType,
    audience: toAccountTypes(type),
  });
  await seedAnnouncement(author, {
    text: toBoard,
    audience: { kind: "executive-board" },
  });
  const search = () =>
    page
      .getByRole("searchbox", { name: "Search announcements" })
      .or(page.getByRole("textbox", { name: "Search announcements" }))
      .first();

  await signIn(context, viewer.email);
  await page.goto("/announcements");
  await search().fill(word);
  await expect(
    page.getByText(`No announcements match "${word}".`),
  ).toBeVisible();

  await page.goto("/announcements/manage");
  await search().fill(word);
  await expect(rowOf(page, toType)).toBeVisible();
  await expect(MAIN(page).getByText(toBoard)).toHaveCount(0);
  await shot(page, testInfo, "someone-elses-on-manage");

  await click(
    rowOf(page, toType).getByRole("button", {
      name: /^More for .*announcement$/,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  await click(page.getByRole("button", { name: "Delete announcement" }));
  await expect(said(page, "Deleted.")).toBeVisible();
  await expect(MAIN(page).getByText(toType)).toHaveCount(0);
  await expect.poll(() => textsPostedBy(author.id)).toEqual([toBoard]);
});

const leaveDialog = (page: Page) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Leave without saving?" });

/** The form's Cancel; a phone with none leaves by the app bar's back. */
async function cancelForm(page: Page) {
  const cancel = page
    .getByRole("button", { name: "Cancel", exact: true })
    .or(page.getByRole("link", { name: "Cancel", exact: true }))
    .filter({ visible: true });
  const back = page
    .getByRole("link", { name: /^(Back to )?Manage announcements$/ })
    .filter({ visible: true });
  const useBack = isPhone(page) && (await cancel.count()) === 0;
  await click((useBack ? back : cancel).first());
}

const onManage = async (page: Page) => {
  await expect(page).toHaveURL(/\/announcements\/manage\/?(\?.*)?$/);
  await expect(
    page.getByRole("heading", { name: "Manage announcements" }),
  ).toBeVisible();
};

test("Confirm Cancel on a form with something typed asks 'Leave without saving?', Keep editing keeps the text and Leave goes to Manage announcements, and an untouched form leaves at once", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const text = textOf("Half written");

  await signIn(context, poster.email);
  await openForm(page);
  await cancelForm(page);
  await onManage(page);
  await expect(leaveDialog(page)).toHaveCount(0);

  await click(newButton(page).first());
  await textBox(page).fill(text);
  await cancelForm(page);
  const dialog = leaveDialog(page);
  await expect(dialog).toContainText("Your changes won't be saved.");
  await shot(page, testInfo, "leave-without-saving");
  await click(dialog.getByRole("button", { name: "Keep editing" }));
  await expect(dialog).toHaveCount(0);
  await expect(textBox(page)).toHaveValue(text);

  await cancelForm(page);
  await click(dialog.getByRole("button", { name: "Leave" }));
  await onManage(page);
  expect(await textsPostedBy(poster.id)).toEqual([]);
});

test("Confirm a link elsewhere in the app, pressed with something typed, asks 'Leave without saving?' and Leave goes where the link pointed", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(textOf("About to wander off"));

  // A desktop has the sidebar. A phone's form page has the menu button or, in
  // its place, only the app bar's other links, such as the bell.
  let target = /\/announcements\/?$/;
  const menuButton = page.getByRole("button", { name: "Open menu" });
  if (!isPhone(page) || (await menuButton.isVisible())) {
    const menu = await openMenu(page);
    await click(
      menu.getByRole("link", { name: "Announcements", exact: true }).first(),
    );
  } else {
    target = /\/notifications/;
    await click(page.getByRole("link", { name: /^Notifications/ }).first());
  }
  const dialog = leaveDialog(page);
  await expect(dialog).toContainText("Your changes won't be saved.");
  await shot(page, testInfo, "leave-by-a-link");
  await click(dialog.getByRole("button", { name: "Leave" }));
  await expect(page).toHaveURL(target);
});

test("Confirm after a failed try, leaving and opening a new form starts afresh, and that one posts with no error left", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Afresh");
  const lost = textOf("Left unsent");
  const sent = textOf("Sent from the next form");
  const notSaved = page.getByText(
    "Couldn't post the announcement. Check your connection and try again.",
  );

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(lost);
  await onlyType(page, type.plural);
  await click(postButton(page));
  await expect(confirmDialog(page)).toBeVisible();
  const tries = await holdAndFail(page, lost);
  await confirmPost(page);
  await tries.underWay();
  tries.fail();
  await expect(confirmDialog(page).filter({ has: notSaved })).toBeVisible();
  await page.unroute("**/*");
  await click(
    confirmDialog(page).getByRole("button", { name: "Back to editing" }),
  );

  // By the app's own links: loading a page afresh would drop the message
  // anyway. Pressed with the keyboard, since it can lie over them on a phone.
  await page
    .getByRole("button", { name: "Cancel", exact: true })
    .or(
      page.getByRole("link", {
        name: /^(Cancel|(Back to )?Manage announcements)$/,
      }),
    )
    .filter({ visible: true })
    .first()
    .press("Enter");
  await leaveDialog(page).getByRole("button", { name: "Leave" }).press("Enter");
  await onManage(page);
  await newButton(page).first().press("Enter");
  await expect(textBox(page)).toHaveValue("");

  await textBox(page).fill(sent);
  await onlyType(page, type.plural);
  await postButton(page).press("Enter");
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  await expect(notSaved).toHaveCount(0);
  expect(await textsPostedBy(poster.id)).toEqual([sent]);
});

/** The value beside a term among the dialog's facts. */
const fact = (page: Page, term: string) =>
  confirmDialog(page).locator(`dt:text-is("${term}") + dd`);

/** Saves a member's own choice for announcements by push or email. */
const chooses = (memberId: string, channel: "push" | "email") =>
  query(
    "insert into notification_choices (member_id, kind, channel, enabled) values ($1, 'announcement', $2, true)",
    [memberId, channel],
  );

/** A preview's words as they look: the previews can't be pressed or read out. */
const shown = (page: Page) => confirmDialog(page).locator("[inert]");

/** The same words as a screen reader gets them, outside the previews. */
const readOut = (page: Page) =>
  confirmDialog(page).locator(
    'xpath=.//*[contains(concat(" ", normalize-space(@class), " "), " sr-only ") and not(ancestor-or-self::*[@inert])]',
  );

test("Confirm Post first shows the announcement as members will get it, with who it reaches, and posts nothing until confirmed, while Back to editing, Escape and the x keep everything on the form", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Preview", 2);
  // The poster is in the audience too: counted in it, not among those told.
  await query(
    "insert into member_account_types (member_id, term_id, account_type_id) select $1, term_id, account_type_id from member_account_types where member_id = $2",
    [poster.id, readers[0]!.id],
  );
  // One reader has push and email on, which the count mustn't give away.
  await addDevice(readers[0]!.email);
  await chooses(readers[0]!.id, "push");
  await chooses(readers[0]!.id, "email");
  const text = textOf("Preview before posting");
  const url = `http://news.test/article?t=${tag()}`;
  const photo = await makePhoto(browser, 800, 600);

  await signIn(context, poster.email);
  await openForm(page);
  await textBox(page).fill(`${text}\n`);
  await paste(page, url);
  await expect(
    MAIN(page).getByRole("button", { name: "Remove preview" }),
  ).toHaveCount(1);
  await chooseImage(page, photo);
  await page.getByLabel("Image description").fill("A flyer to check");
  await choose(priority(page), "Important");
  await onlyType(page, type.plural);
  const typed = await textBox(page).inputValue();

  const dialog = confirmDialog(page);
  await click(postButton(page));
  await expect(dialog).toHaveAccessibleName("Post this to 3 members?");
  await expect(fact(page, "Audience")).toHaveText(`${type.plural} · 3 members`);
  await expect(fact(page, "When")).toHaveText("Now");
  await expect(fact(page, "Notified")).toHaveText(
    "2 members, in the app, and by push or email if they turned it on",
  );
  await expect(fact(page, "Push")).toHaveCount(0);
  await expect(fact(page, "Email")).toHaveCount(0);
  await expect(
    dialog.getByText("In Announcements", { exact: true }),
  ).toBeVisible();
  await expect(shown(page).getByText(`Pat ${poster.lastName}`)).toBeVisible();
  await expect(shown(page).getByText(text)).toBeVisible();
  await expect(
    shown(page).getByText("Spring Food Drive Wrap-up", { exact: true }),
  ).toBeVisible();
  await expect(dialog.locator('img[alt="A flyer to check"]')).toBeVisible();
  await expect(
    shown(page).getByText("Important", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("The banner", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("The pop-up", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "preview-before-posting");
  expect(await textsPostedBy(poster.id)).toEqual([]);

  const unchanged = async () => {
    await expect(dialog).toHaveCount(0);
    await expect(textBox(page)).toHaveValue(typed);
    await expect(priority(page)).toContainText("Important");
    await expect(
      page.getByRole("checkbox", { name: new RegExp(`^${type.plural}`) }),
    ).toBeChecked();
    await expect(page.getByLabel("Image description")).toHaveValue(
      "A flyer to check",
    );
  };
  await click(dialog.getByRole("button", { name: "Back to editing" }));
  await unchanged();
  await click(postButton(page));
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await unchanged();
  await click(postButton(page));
  await click(dialog.getByRole("button", { name: "Close" }).first());
  await unchanged();

  await choose(whoFor(page), "Everyone");
  await click(postButton(page));
  await expect(dialog).toHaveAccessibleName(
    /^Post this to all [\d,]+ members\?$/,
  );
  await click(dialog.getByRole("button", { name: "Back to editing" }));
  await choose(whoFor(page), "Some account types");

  // An urgent banner pushes to every phone, and it and the pop-up show too.
  await openSection(page, "banner");
  await bannerText(page).fill("Banner to check");
  await click(toneChoice(page, "Urgent"));
  await setUntil(page, "banner", 2);
  await openSection(page, "popup");
  await popupTitle(page).fill("Pop-up to check");
  await popupText(page).fill("Pop-up words to check");
  await setUntil(page, "popup", 2);
  await click(postButton(page));
  await expect(fact(page, "Notified")).toHaveText(
    "2 members, in the app and by push whatever they chose, and by email if they turned it on",
  );
  await expect(dialog.getByText("The banner", { exact: true })).toBeVisible();
  await expect(shown(page).getByText("Banner to check")).toBeVisible();
  await expect(dialog.getByText("The pop-up", { exact: true })).toBeVisible();
  await expect(shown(page).getByText("Pop-up to check")).toBeVisible();
  await expect(shown(page).getByText("Pop-up words to check")).toBeVisible();
  for (const words of [text, "Banner to check", "Pop-up words to check"]) {
    await expect(readOut(page).filter({ hasText: words })).toHaveCount(1);
  }

  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
  await expect.poll(() => textsPostedBy(poster.id)).toHaveLength(1);
});

test("Confirm scheduling and Post now each show the preview first, and leaving it schedules or posts nothing", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Ahead");
  const text = textOf("Previewed for later");
  const day = daysAhead(3);
  // The chapter's date today, as in "Fri, Mar 19".
  const today = when(new Date()).split(", ").slice(0, 2).join(", ");
  const postedAt = () =>
    query<{ posted_at: Date | null }>(
      "select posted_at from announcements where posted_by = $1",
      [poster.id],
    );

  try {
    await signIn(context, poster.email);
    await openForm(page);
    await textBox(page).fill(text);
    await onlyType(page, type.plural);
    await openSection(page, "popup");
    await popupTitle(page).fill("Pop-up for later");
    await popupText(page).fill("");
    await setUntil(page, "popup", 5);
    await schedule(page, day, "9:00 AM");
    const send = page.getByRole("button", { name: /^Schedule for/ });
    const dialog = confirmDialog(page);
    await click(send);
    await expect(dialog).toHaveAccessibleName("Schedule this for 1 member?");
    await expect(fact(page, "When")).toHaveText(`${dayName(day)}, 9:00 AM`);
    await expect(fact(page, "Notified")).toHaveText(
      "1 member, in the app, and by push or email if they turned it on",
    );
    // The pop-up is dated the day it posts, and borrows the announcement's text.
    const popup = shown(page).filter({ hasText: "Pop-up for later" });
    await expect(popup).toContainText(dayName(day));
    await expect(popup).not.toContainText(today);
    await expect(popup.getByText(text)).toBeVisible();
    await shot(page, testInfo, "preview-before-scheduling");
    await click(dialog.getByRole("button", { name: "Back to editing" }));
    await expect(send).toBeVisible();
    await expect(textBox(page)).toHaveValue(text);
    expect(await postedAt()).toEqual([]);
    await click(send);
    await click(dialog.getByRole("button", { name: "Schedule", exact: true }));
    await expect(
      said(page, `Scheduled for ${dayName(day)}, 9:00 AM.`),
    ).toBeVisible();

    await click(tab(page, /^Scheduled/));
    const postNow = rowOf(page, text).getByRole("button", { name: "Post now" });
    await click(postNow);
    await expect(dialog).toHaveAccessibleName("Post this to 1 member?");
    await expect(fact(page, "When")).toHaveText("Now");
    await expect(shown(page).getByText(text).first()).toBeVisible();
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toHaveCount(0);
    expect(await postedAt()).toEqual([{ posted_at: null }]);
    await click(postNow);
    await click(dialog.getByRole("button", { name: "Post", exact: true }));
    await expect(said(page, "Posted.")).toBeVisible();
  } finally {
    await unschedule(poster.id);
  }
});

test("Confirm Post now shows the announcement as saved now, and one changed while its dialog is open doesn't post until the new words are shown", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Changed");
  const loaded = textOf("As Manage loaded it");
  const saved = textOf("Saved before Post now");
  const newest = textOf("Saved with the dialog open");
  const save = (text: string) =>
    query("update announcements set text = $2 where posted_by = $1", [
      poster.id,
      text,
    ]);
  const postedAt = () =>
    query<{ posted_at: Date | null }>(
      "select posted_at from announcements where posted_by = $1",
      [poster.id],
    );

  try {
    await seedAnnouncement(poster, {
      text: loaded,
      audience: toAccountTypes(type),
      postAt: `${daysAhead(3).toISOString().slice(0, 10)}T09:00`,
    });
    await signIn(context, poster.email);
    await page.goto("/announcements/manage");
    await click(tab(page, /^Scheduled/));
    const row = rowOf(page, loaded);
    await expect(row).toBeVisible();

    await save(saved);
    await click(row.getByRole("button", { name: "Post now" }));
    const dialog = confirmDialog(page);
    await expect(shown(page).getByText(saved)).toBeVisible();
    await expect(dialog.getByText(loaded)).toHaveCount(0);

    await save(newest);
    await click(dialog.getByRole("button", { name: "Post", exact: true }));
    await expect(
      said(
        page,
        "Someone changed it just now. Check it again before it posts.",
      ),
    ).toBeVisible();
    await expect(shown(page).getByText(newest)).toBeVisible();
    await expect(dialog.getByText(saved)).toHaveCount(0);
    expect(await postedAt()).toEqual([{ posted_at: null }]);

    await click(dialog.getByRole("button", { name: "Post", exact: true }));
    await expect(said(page, "Posted.")).toBeVisible();
    expect(await postedAt()).toEqual([{ posted_at: expect.any(Date) }]);
  } finally {
    await unschedule(poster.id);
  }
});

test("Confirm editing a posted announcement says nobody is notified, and adding people says how many are, asks first, and tells only them", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const first = await makeAudience("First");
  const added = await makeAudience("Added", 2);
  const text = textOf("Added to later");
  await seedAnnouncement(poster, {
    text,
    audience: toAccountTypes(first.type),
  });
  const told = async (memberId: string) =>
    (
      await query(
        "select 1 from notifications where member_id = $1 and category = 'announcements'",
        [memberId],
      )
    ).length;

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  await click(
    rowOf(page, text).getByRole("button", {
      name: /^More for .*announcement$/,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Edit…" }));
  await expect(said(page, "Nobody is notified when you save.")).toBeVisible();
  await expect(
    said(page, "For a change members have to see, post a new announcement."),
  ).toBeVisible();

  await page
    .getByRole("checkbox", { name: new RegExp(`^${added.type.plural}`) })
    .check();
  await expect(
    said(page, "2 members you added are notified when you save."),
  ).toBeVisible();
  await expect(page.getByText("Nobody is notified when you save.")).toHaveCount(
    0,
  );
  await shot(page, testInfo, "people-added");

  const save = page.getByRole("button", { name: "Save changes" });
  const dialog = confirmDialog(page);
  await click(save);
  await expect(dialog).toHaveAccessibleName("Save and notify 2 members?");
  await click(dialog.getByRole("button", { name: "Back to editing" }));
  await expect(dialog).toHaveCount(0);
  expect(await told(added.readers[0]!.id)).toBe(0);
  await click(save);
  await click(dialog.getByRole("button", { name: "Save and notify" }));
  await expect(said(page, "Saved. 2 members are notified.")).toBeVisible();

  for (const m of [...first.readers, ...added.readers]) {
    expect(await told(m.id), m.email).toBe(1);
  }
  expect(await told(poster.id)).toBe(0);
});

// ---- a picture added to an announcement that is never posted ---------------------

/** Adds a picture to the open form and returns its stored file's record. */
async function addPicture(page: Page, browser: Browser) {
  const photo = await makePhoto(browser, 800, 600, "flyer.jpg");
  const sent = uploads(page);
  await chooseImage(page, photo);
  await expect(page.getByText(photo.name).first()).toBeVisible();
  await page.getByLabel("Image description").fill("A flyer for the picture");
  await expect.poll(() => sent.keys.length).toBeGreaterThan(0);
  const key = sent.keys[0]!;
  const row = async () =>
    (
      await getDb().select().from(storedFiles).where(eq(storedFiles.key, key))
    )[0];
  await expect
    .poll(async () => (await row())?.confirmedAt ?? null)
    .not.toBeNull();
  return { key, row };
}

/** Deletes every announcement a poster left, posted or not, so no row shows in other tests. */
const removeAnnouncements = (posterId: string) =>
  query("delete from announcements where posted_by = $1", [posterId]);

test("Confirm leaving a new announcement without saving deletes the picture added to it, from storage and its record", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  try {
    await signIn(context, poster.email);
    await openForm(page);
    await textBox(page).fill(textOf("Never posted"));
    const picture = await addPicture(page, browser);
    expect(await r2Keys()).toContain(picture.key);

    await cancelForm(page);
    await click(leaveDialog(page).getByRole("button", { name: "Leave" }));
    await onManage(page);

    await expect
      .poll(async () => (await picture.row())?.deletedAt ?? null, {
        timeout: 15_000,
      })
      .not.toBeNull();
    await expect
      .poll(() => r2Keys(), { timeout: 15_000 })
      .not.toContain(picture.key);
    await shot(page, testInfo, "left-announcement-picture-deleted");
  } finally {
    await removeAnnouncements(poster.id);
  }
});

test("Confirm posting a new announcement keeps the picture added to it", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  try {
    const { type } = await makeAudience("Kept");
    const text = textOf("Posted with a picture");
    await signIn(context, poster.email);
    await openForm(page);
    await textBox(page).fill(text);
    const picture = await addPicture(page, browser);
    await choose(whoFor(page), "Some account types");
    await page
      .getByRole("checkbox", { name: new RegExp(`^Actives`) })
      .uncheck();
    await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
    await click(postButton(page));
    await confirmPost(page);
    await expect(said(page, "Posted.")).toBeVisible();
    await expect(rowOf(page, text)).toBeVisible();

    // Leaving the edit form of the posted announcement runs the same clean-up
    // that deletes unsaved pictures; the picture is in use, so it must survive.
    await click(
      rowOf(page, text).getByRole("button", {
        name: /^More for .*announcement$/,
      }),
    );
    await click(page.getByRole("menuitem", { name: "Edit…" }));
    await expect(textBox(page)).toHaveValue(text);
    await expect(page.getByText("flyer.jpg").first()).toBeVisible();
    await cancelForm(page);
    const leave = leaveDialog(page).getByRole("button", { name: "Leave" });
    if (await leave.isVisible()) await click(leave);
    await onManage(page);
    await expect(rowOf(page, text)).toBeVisible();

    expect((await picture.row())?.deletedAt ?? null).toBeNull();
    expect(await r2Keys()).toContain(picture.key);
    await shot(page, testInfo, "posted-announcement-picture-kept");
  } finally {
    await removeAnnouncements(poster.id);
  }
});
