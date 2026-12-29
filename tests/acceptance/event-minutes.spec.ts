import type { Locator, Page, TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { events, grants } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  EDITED,
  driveDoc,
  makeMeeting,
  minutesDoc,
  minutesNotices,
  seedMinutes,
} from "./event-minutes-helpers";
import { makeAudienceEvent } from "./events-helpers";
import {
  givePositionAccount,
  holdChapterDomain,
  makeOfficer,
  pickerLog,
  setPicker,
  tag,
} from "./shared-files-helpers";
import {
  COOKIE_GONE,
  expectSignedOut,
  makeMember,
  startSession,
} from "./signed-out-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// An event's minutes, screens: "Link minutes", the dialog's check, the Minutes
// box on the event page, changing and unlinking. The server rules, the
// notifications' words and the daily check are in event-minutes.test.ts
// (Vitest).
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the box is a region named "Minutes"; its "…" is a button whose name starts
//   "More" and is inside the region, with items "Change minutes…" and "Unlink…";
// - the dialogs are named "Link minutes" and "Change minutes", with the textbox
//   "Link"; the unlink confirmation is named "Unlink the minutes?".

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
const box = (page: Page) =>
  MAIN(page).getByRole("region", { name: "Minutes", exact: true });
const boxMore = (page: Page) =>
  box(page).getByRole("button", { name: /^More/ });
const item = (page: Page, name: string) =>
  page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("button", { name, exact: true }));
const docLink = (page: Page, name: string) =>
  box(page).getByRole("link", { name: new RegExp(name) });
const linkButton = (page: Page) =>
  page.getByRole("button", { name: "Link minutes", exact: true });
const dialogNamed = (page: Page, name: string) =>
  page.getByRole("dialog", { name, exact: true });

const NOTIFIES = /\d+ members who can see this event get a notification\./;
const PASSES = [
  "A Google Doc",
  "In the chapter's Drive or a shared drive",
  "Anyone can open it",
];

/** Gives the event enough to read that its top can be scrolled well off screen. */
async function makeLong(eventId: string) {
  await getDb()
    .update(events)
    .set({ description: "<p>Another item on the agenda.</p>".repeat(80) })
    .where(eq(events.id, eventId));
}

/** Scrolls the page behind an open dialog to its end. */
const scrollToEnd = (page: Page) =>
  page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );

/**
 * The box and the About heading, found while a dialog hides the page behind it.
 * The page holds a box for each size and shows one.
 */
const behindDialog = (page: Page) => ({
  box: page
    .getByRole("region", {
      name: "Minutes",
      exact: true,
      includeHidden: true,
    })
    .filter({ visible: true }),
  about: page.getByRole("heading", {
    name: "About",
    exact: true,
    includeHidden: true,
  }),
});

/** Pastes into the dialog's Link field and leaves it, which is what checks it. */
async function enter(dialog: ReturnType<typeof dialogNamed>, link: string) {
  const field = dialog.getByRole("textbox", { name: "Link", exact: true });
  await field.fill(link);
  await field.blur();
}

/** A text as HQ may set it, where a date and its time never break apart. */
const loosely = (text: string) =>
  new RegExp(
    text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
  );

/**
 * The page holds both wordings of the date and shows one, so this is matched
 * against what shows: "Google Doc · Updated Mar 15" on phones, and on desktop
 * the weekday and time as well.
 */
function updatedLine(page: Page) {
  const say = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      ...options,
    }).format(EDITED);
  const day = say({ month: "short", day: "numeric" });
  const when = isPhone(page)
    ? day
    : `${say({ weekday: "short" })}, ${day} at ${say({ hour: "numeric", minute: "2-digit" })}`;
  return loosely(`Google Doc · Updated ${when}`);
}

/** The page and whatever is open on it, checked with axe in light and in dark. */
async function lightAndDark(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `${name}-${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("Confirm the organiser links a Google Doc by pasting its link, with no position account, and the Minutes box appears", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  const doc = await driveDoc();
  await makeLong(m.eventId);
  await signIn(context, m.organiser.email);
  await page.goto(`/events/${m.eventId}`);
  await expect(box(page)).toHaveCount(0);

  // Phones and tablets keep it first in More actions; desktop has its own button.
  if (isPhone(page)) {
    await expect(linkButton(page)).toHaveCount(0);
    await click(page.getByRole("button", { name: "More actions" }));
    await expect(page.getByRole("menuitem").first()).toHaveText("Link minutes");
    await click(page.getByRole("menuitem", { name: "Link minutes" }));
  } else {
    await click(
      page
        .getByRole("complementary", { name: "Event details" })
        .getByRole("button", { name: "Link minutes", exact: true }),
    );
  }

  const dialog = dialogNamed(page, "Link minutes");
  const field = dialog.getByRole("textbox", { name: "Link", exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute(
    "placeholder",
    "Paste a link to a Google Doc",
  );
  await expect(
    dialog.getByRole("button", { name: "Choose from Google Drive" }),
  ).toHaveCount(0);
  const submit = dialog.getByRole("button", {
    name: "Link minutes",
    exact: true,
  });
  await expect(submit).toBeDisabled();

  await enter(dialog, doc.url);
  for (const row of PASSES) {
    await expect(dialog.getByText(row, { exact: true })).toBeVisible();
  }
  await expect(dialog.getByText(doc.name, { exact: true })).toBeVisible();
  await expect(dialog.getByText("Google Doc · docs.google.com")).toBeVisible();
  await expect(dialog.getByText(NOTIFIES)).toBeVisible();
  await lightAndDark(page, testInfo, "link-minutes-passed");
  // The box goes above About, so once About is off the top its place is too.
  await scrollToEnd(page);
  await expect(behindDialog(page).about).not.toBeInViewport();
  await click(submit);

  await expect(
    page.getByText(/Minutes linked\. \d+ members were notified\./),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(docLink(page, doc.name)).toHaveAttribute("href", doc.url);
  // Linked minutes are scrolled into view from wherever the page was.
  await expect(box(page)).toBeInViewport({ ratio: 0.9 });
  await expect(docLink(page, doc.name)).toHaveAttribute("target", "_blank");
  await expect(box(page)).toContainText(updatedLine(page), {
    useInnerText: true,
  });
  await expect(
    box(page).getByText(new RegExp(`Linked by .*${m.organiser.lastName}`)),
  ).toBeVisible();
  await expect(boxMore(page)).toBeVisible();
  expect(await minutesNotices(m.member.id, m.eventId)).toEqual([
    "minutes-posted",
  ]);
  expect(await minutesNotices(m.outsider.id, m.eventId)).toEqual([]);

  // Once linked, the box's own menu takes over.
  await expect(linkButton(page)).toHaveCount(0);
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "More actions" }));
    await expect(
      page.getByRole("menuitem", { name: "Delete event…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Link minutes" }),
    ).toHaveCount(0);
  }
});

test("Confirm someone who manages shared files but doesn't run the event gets a Link minutes button, and a link that can't be minutes says why and shows no owner", async ({
  context,
  page,
}, testInfo) => {
  const release = await holdChapterDomain(testInfo);
  try {
    const m = await makeMeeting();
    const manager = await makeOfficer(`Manager${tag()}`);
    // This meeting is for one account type, so this one is for everyone.
    const eventId = await makeAudienceEvent({ title: `Open meeting ${tag()}` });
    const sheet = await driveDoc({
      mimeType: "application/vnd.google-apps.spreadsheet",
    });
    const owner = `someone-${tag()}@elsewhere.test`;
    const outside = await driveDoc({ driveId: null, owner });
    await signIn(context, manager.email);
    await page.goto(`/events/${eventId}`);
    await click(linkButton(page));
    const dialog = dialogNamed(page, "Link minutes");
    const submit = dialog.getByRole("button", {
      name: "Link minutes",
      exact: true,
    });

    for (const [link, first, second] of [
      [
        `https://docs.google.com/spreadsheets/d/${sheet.id}/edit`,
        "Minutes have to be a Google Doc.",
        "Paste a link to a Doc, or make one from this file in Google Drive.",
      ],
      [
        outside.url,
        "This Doc isn't in the chapter's Drive.",
        "HQ watches minutes for changes, so they have to be there. Move the Doc to a chapter shared drive, or ask someone with a chapter Google account to copy it there.",
      ],
    ] as const) {
      await enter(dialog, link);
      await expect(dialog.getByText(first)).toBeVisible();
      await expect(dialog.getByText(second)).toBeVisible();
      await expect(submit).toBeDisabled();
      // Only the first thing wrong shows.
      for (const row of PASSES) {
        await expect(dialog.getByText(row, { exact: true })).toHaveCount(0);
      }
      await expect(dialog.getByText(NOTIFIES)).toHaveCount(0);
    }
    await expect(page.getByText(owner)).toHaveCount(0);
    await lightAndDark(page, testInfo, "link-minutes-refused");
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    expect(await minutesDoc(eventId)).toBeNull();

    // They can't see the other meeting, so it isn't there for them.
    const res = await page.goto(`/events/${m.eventId}`);
    expect(res?.status()).toBe(404);
  } finally {
    await release();
  }
});

test("Confirm changing the minutes names what they replace, and unlinking takes the box off the page", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  const [first, second] = [await driveDoc(), await driveDoc()];
  await seedMinutes(m.eventId, first, m.organiser.id);
  await makeLong(m.eventId);
  await signIn(context, m.organiser.email);
  await page.goto(`/events/${m.eventId}`);

  await click(boxMore(page));
  await click(item(page, "Change minutes…"));
  const dialog = dialogNamed(page, "Change minutes");
  await expect(
    dialog.getByRole("textbox", { name: "Link", exact: true }),
  ).toHaveValue("");
  const submit = dialog.getByRole("button", { name: "Link these minutes" });
  await expect(submit).toBeDisabled();
  await enter(dialog, first.url);
  await expect(
    dialog.getByText("These are already this event's minutes."),
  ).toBeVisible();
  await expect(
    dialog.getByText("Paste a link to a different Doc."),
  ).toBeVisible();
  await expect(submit).toBeDisabled();
  await enter(dialog, second.url);
  await expect(dialog.getByText(`Replaces ${first.name}.`)).toBeVisible();
  await expect(dialog.getByText(NOTIFIES)).toBeVisible();
  await shot(page, testInfo, "change-minutes");
  await scrollToEnd(page);
  await expect(behindDialog(page).box).not.toBeInViewport();
  await click(submit);
  await expect(
    page.getByText(/Minutes changed\. \d+ members were notified\./),
  ).toBeVisible();
  await expect(docLink(page, second.name)).toBeVisible();
  await expect(box(page)).toBeInViewport({ ratio: 0.9 });
  await expect(docLink(page, first.name)).toHaveCount(0);
  expect(await minutesDoc(m.eventId)).toBe(second.id);
  expect(await minutesNotices(m.member.id, m.eventId)).toEqual([
    "minutes-posted",
  ]);

  await click(boxMore(page));
  await click(item(page, "Unlink…"));
  const confirm = page
    .getByRole("alertdialog", { name: "Unlink the minutes?" })
    .or(dialogNamed(page, "Unlink the minutes?"));
  await expect(
    confirm.getByText(
      "They leave this event's page. The Doc stays in Google Drive, and nobody is notified.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "unlink-minutes");
  await click(confirm.getByRole("button", { name: "Unlink", exact: true }));
  await expect(page.getByText("Minutes unlinked.")).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(box(page)).toHaveCount(0);
  expect(await minutesDoc(m.eventId)).toBeNull();
  expect(await minutesNotices(m.member.id, m.eventId)).toEqual([
    "minutes-posted",
  ]);
});

test("Confirm a position holder can choose the minutes with Google's picker and have HQ turn on link sharing", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  const account = `secretary-${tag()}@example.org`;
  await givePositionAccount(m.organiser.id, `Secretary ${tag()}`, account);
  const doc = await driveDoc({ anyone: false });
  await signIn(context, m.organiser.email);
  await page.goto(`/events/${m.eventId}`);
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "More actions" }));
    await click(page.getByRole("menuitem", { name: "Link minutes" }));
  } else {
    await click(linkButton(page));
  }
  const dialog = dialogNamed(page, "Link minutes");
  await setPicker(page, { pick: doc.picked });
  await click(dialog.getByRole("button", { name: "Choose from Google Drive" }));
  await expect(
    dialog.getByText("Only people given access can open it."),
  ).toBeVisible();
  expect((await pickerLog(page)).pickers.map((p) => p.title)).toEqual([
    "Choose the minutes",
  ]);
  await shot(page, testInfo, "minutes-not-shared");
  await click(dialog.getByRole("button", { name: "Turn on link sharing" }));
  await expect(dialog.getByText("Turned on by the app.")).toBeVisible();
  await click(
    dialog.getByRole("button", { name: "Link minutes", exact: true }),
  );
  await expect(dialog).toBeHidden();
  await expect(docLink(page, doc.name)).toBeVisible();
  expect(await minutesDoc(m.eventId)).toBe(doc.id);
});

test("Confirm a member who can see the event sees the minutes with no way to change them, and one who can't sees neither", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  const doc = await driveDoc();
  await seedMinutes(m.eventId, doc, m.organiser.id);
  await signIn(context, m.member.email);
  await page.goto(`/events/${m.eventId}`);
  await expect(docLink(page, doc.name)).toHaveAttribute("href", doc.url);
  await expect(docLink(page, doc.name)).toHaveAttribute("target", "_blank");
  await expect(box(page)).toContainText(updatedLine(page), {
    useInnerText: true,
  });
  await expect(box(page).getByText(/Linked by /)).toBeVisible();
  await expect(boxMore(page)).toHaveCount(0);
  await expect(linkButton(page)).toHaveCount(0);
  await lightAndDark(page, testInfo, "minutes-box");

  await context.clearCookies();
  await signIn(context, m.outsider.email);
  const res = await page.goto(`/events/${m.eventId}`);
  expect(res?.status()).toBe(404);
  await expect(page.getByText(doc.name)).toHaveCount(0);
});

test("Confirm minutes that no longer open say so, with what to do shown only to those who can change them", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMeeting();
  const doc = await driveDoc();
  await seedMinutes(m.eventId, doc, m.organiser.id, { unavailable: true });
  const help =
    "Google can't open it anymore. Fix its sharing in Drive, or change the minutes.";

  await signIn(context, m.organiser.email);
  await page.goto(`/events/${m.eventId}`);
  await expect(box(page).getByText("No longer available")).toBeVisible();
  await expect(box(page).getByText(doc.name, { exact: true })).toBeVisible();
  await expect(docLink(page, doc.name)).toHaveCount(0);
  await expect(box(page).getByText(help)).toBeVisible();
  await expect(boxMore(page)).toBeVisible();
  await lightAndDark(page, testInfo, "minutes-no-longer-available");

  await context.clearCookies();
  await signIn(context, m.member.email);
  await page.goto(`/events/${m.eventId}`);
  await expect(box(page).getByText("No longer available")).toBeVisible();
  await expect(docLink(page, doc.name)).toHaveCount(0);
  await expect(box(page).getByText(help)).toHaveCount(0);
});

test("Confirm a save that fails keeps the link and says so in the dialog, and someone who lost the right since the page loaded can only close it", async ({
  context,
  page,
}, testInfo) => {
  const manager = await makeOfficer(`Manager${tag()}`);
  const eventId = await makeAudienceEvent({ title: `Open meeting ${tag()}` });
  const doc = await driveDoc();
  await signIn(context, manager.email);
  await page.goto(`/events/${eventId}`);
  await click(linkButton(page));
  const dialog = dialogNamed(page, "Link minutes");
  const submit = dialog.getByRole("button", {
    name: "Link minutes",
    exact: true,
  });
  await enter(dialog, doc.url);
  await expect(submit).toBeEnabled();

  // The save never reaches HQ.
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? route.abort() : route.fallback(),
  );
  await click(submit);
  const failed = "Couldn't link the minutes. Try again.";
  await expect(dialog.getByText(failed)).toBeVisible();
  // Once on the page, in the dialog: no toast repeats it.
  await expect(page.getByText(failed)).toHaveCount(1);
  await expect(
    dialog.getByRole("textbox", { name: "Link", exact: true }),
  ).toHaveValue(doc.url);
  expect(await minutesDoc(eventId)).toBeNull();
  await lightAndDark(page, testInfo, "link-minutes-not-saved");
  await page.unroute("**/*");

  // Their permission is taken away while the dialog is open.
  await getDb().delete(grants).where(eq(grants.memberId, manager.id));
  await expect(submit).toBeEnabled();
  await click(submit);
  await expect(
    dialog.getByText("You can't link minutes right now."),
  ).toBeVisible();
  await expect(
    dialog.getByText("Ask an admin if you think you should."),
  ).toBeVisible();
  await expect(submit).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await shot(page, testInfo, "link-minutes-no-longer-allowed");
  // The last one: the dialog's own button, after any close icon in its header.
  await click(dialog.getByRole("button", { name: "Close" }).last());
  await expect(dialog).toBeHidden();
  expect(await minutesDoc(eventId)).toBeNull();
});

test("Confirm Link minutes, pressed while signed out, asks to sign in, and Not now leaves its form with the link still in it", async ({
  context,
  page,
}, testInfo) => {
  const manager = await makeMember("manage-shared-files");
  const eventId = await makeAudienceEvent({ title: `Open meeting ${tag()}` });
  const doc = await driveDoc();
  await startSession(context, manager);
  await page.goto(`/events/${eventId}`);
  await click(linkButton(page));
  const dialog = dialogNamed(page, "Link minutes");
  const submit = dialog.getByRole("button", {
    name: "Link minutes",
    exact: true,
  });
  await enter(dialog, doc.url);
  await expect(submit).toBeEnabled();

  await COOKIE_GONE.end(context, manager);
  await click(submit);
  const signedOut = await expectSignedOut(page);
  await shot(page, testInfo, "link-minutes-signed-out");
  await click(signedOut.getByRole("button", { name: "Not now", exact: true }));
  await expect(signedOut).toHaveCount(0);

  await expect(
    dialog.getByRole("textbox", { name: "Link", exact: true }),
  ).toHaveValue(doc.url);
  await expect(submit).toBeEnabled();
  await expect(page.getByText("You can't link minutes right now.")).toHaveCount(
    0,
  );
  expect(await minutesDoc(eventId)).toBeNull();
});

/** How the name is drawn: on how many lines, and whether any of it is cut. */
const nameDrawn = (name: Locator) =>
  name.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = [...range.getClientRects()];
    const own = element.getBoundingClientRect();
    return {
      lines: new Set(text.map((r) => Math.round(r.top))).size,
      ellipsis: getComputedStyle(element).textOverflow === "ellipsis",
      // Half a pixel is rounding.
      outside: text.some(
        (r) => r.left < own.left - 0.5 || r.right > own.right + 0.5,
      ),
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
    };
  });

test("Confirm a linked Doc's name shows in full on as many lines as it needs, a long word breaking, and leaves the page no wider than the window", async ({
  context,
  page,
}, testInfo) => {
  const names = [
    {
      shot: "minutes-long-name",
      name: `Minutes${tag()}`.padEnd(120, "x"),
    },
    {
      shot: "minutes-dated-name",
      name: `General meeting and spring service plan ${tag()}, Monday March 15 2027`,
    },
  ];
  for (const { shot: label, name } of names) {
    const m = await makeMeeting();
    const doc = await driveDoc({ name });
    await seedMinutes(m.eventId, doc, m.organiser.id);
    await signIn(context, m.organiser.email);
    await page.goto(`/events/${m.eventId}`);
    await expect(docLink(page, name)).toBeVisible();
    await shot(page, testInfo, label);

    const words = docLink(page, name).getByText(name, { exact: true });
    const drawn = await nameDrawn(words);
    expect(drawn.ellipsis).toBe(false);
    expect(drawn.outside).toBe(false);
    expect(drawn.width).toBeGreaterThan(0);
    expect(drawn.scrollWidth).toBeLessThanOrEqual(drawn.width);
    expect(drawn.scrollHeight).toBeLessThanOrEqual(drawn.height + 1);
    if (isPhone(page)) expect(drawn.lines).toBeGreaterThan(1);

    // The window as set, not innerWidth, which a phone widens to fit the page.
    const width = page.viewportSize()!.width;
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    // The page can clip what's too wide, so the box is also held to the
    // title's row, and its menu to the box. Half a pixel is rounding.
    const edges = async (target: Locator) => {
      const b = (await target.boundingBox())!;
      return { left: b.x - 0.5, right: b.x + b.width + 0.5 };
    };
    const row = await edges(
      MAIN(page).getByRole("heading", { level: 1 }).locator(".."),
    );
    const minutes = await edges(box(page));
    const menu = await edges(boxMore(page));
    expect(row.right).toBeLessThanOrEqual(width + 0.5);
    expect(minutes.left).toBeGreaterThanOrEqual(row.left - 0.5);
    expect(minutes.right).toBeLessThanOrEqual(row.right + 0.5);
    expect(menu.right).toBeLessThanOrEqual(minutes.right);
    // On desktop the box stays in its column, left of the facts.
    if (!isPhone(page)) {
      const facts = await edges(
        page.getByRole("complementary", { name: "Event details" }),
      );
      expect(minutes.right).toBeLessThanOrEqual(facts.left + 1);
    }
  }
});
