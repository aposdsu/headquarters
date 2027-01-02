import { randomUUID } from "node:crypto";
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  Route,
} from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { r2URL } from "../support/ports";
import { createAccount } from "../../server/accounts.ts";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventCheckIns,
  events,
  eventSignUps,
  members,
  storedFiles,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import {
  cancelEvent,
  createEvent,
  deleteEvent,
} from "../../server/actions/events.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { openList, optionTexts } from "./select-helpers";
import { makeMember } from "./roster-helpers";
import { personRow } from "./closing-helpers";
import {
  NOTES,
  expectNoNote,
  expectNoteUnder,
  withoutJavaScript,
} from "./forms-without-javascript-helpers";
import { expectGonePage, expectOnlyTitle } from "./title-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Check-in, screens: the event form's two check-in fields, /events/{id}/check-in
// (the organiser's screen), the member's "Check in" sheet on the event page and
// /check-in/{code} (the page a scan opens). Server rules are in check-in.test.ts;
// with the switch off, check-in.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own event and members. Events are made
// relative to the real clock (the server's clock can't be moved from a test), so
// "open", "closed" and "not open yet" are 3 events at different offsets. The
// chapter's check-in settings are one set for the whole database, so these
// tests only rely on their starting values (250 m, checking in without signing
// up off); the cases that change them are in check-in.test.ts.
//
// What the tests expect that the design gives no exact accessible name for:
// - the form's fields are selects labelled "Check-in opens" and "Check-in
//   closes", each option's name starting with the choice ("Halfway through
//   (4:00 PM)");
// - the organiser's screen asks its browser for the location when it opens
//   (that point is where the event is), then shows the QR code as an image
//   named "QR code" and, next to it, a link named "Check-in link" whose address
//   is the code's /check-in/{code} page; tests read that link, never decode the
//   image;
// - the closed and not-yet-open pages say "Check-in has closed" / "Check-in
//   hasn't opened" with the time ("It closed at 5:00 PM", "It opens at 5:00 PM");
// - the form's checkbox is named "Members can type the code";
// - the organiser's screen shows the typed code as one piece of text, 6
//   capitals or digits, and the member's field is a text box named "Code";
// - the photo page is /check-in/{event}/photo, with one file input;
// - /check-in is the page for typing a code without knowing the event;
// - on the Close event page the thumbnail is a button named "View {member's
//   name}'s photo", opening a dialog that holds the image.

needsDatabase();

const tag = () => randomUUID().slice(0, 6);
const MAIN = (page: Page) => page.getByRole("main");
const MIN = 60_000;

// A spot for the organiser's phone, a member 50 m away, one 270 m away and one
// 3 km away (about 1.9 miles).
const HERE = { latitude: 37.3382, longitude: -121.8863 };
const NEAR = { latitude: 37.3386, longitude: -121.8863 };
const FAR = { latitude: 37.3652, longitude: -121.8863 };
const JUST_TOO_FAR = { latitude: 37.34063, longitude: -121.8863 };

async function execId() {
  const [row] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  return row!.id;
}

async function service(t: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execId() },
    { name: `Check-in ${t}`, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

/** An in-person event starting `startsInMin` minutes from now (negative: already started). */
async function makeEvent(
  startsInMin: number,
  lengthMin = 120,
  over: Record<string, unknown> = {},
) {
  const t = tag();
  const { timeZone } = await getChapterSettings(getDb());
  const wall = (m: number) =>
    formatChapterTime(
      new Date(Date.now() + m * MIN),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const made = await createEvent(
    getDb(),
    { memberId: await execId() },
    {
      title: `Check-in ${t}`,
      starts: wall(startsInMin),
      ends: wall(startsInMin + lengthMin),
      locations: [{ text: "Mission Bay" }],
      attendCredit: [{ requirementId: await service(t), credit: "1h" }],
      ...over,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title: `Check-in ${t}`, t };
}

const OPEN = () => makeEvent(10); // opened 20 minutes ago, closes in 70
const CLOSED = () => makeEvent(-200); // closed 2 hours ago
const LATER = () => makeEvent(240); // opens in 3.5 hours

async function signUp(eventId: string, memberId: string) {
  await getDb().insert(eventSignUps).values({ eventId, memberId });
}

async function memberIn(
  browser: Browser,
  where: { latitude: number; longitude: number } | null,
  lastName: string,
  event?: { id: string },
) {
  const member = await makeMember({ lastName, signIn: true });
  if (event) await signUp(event.id, member.id);
  const context = await browser.newContext(
    where ? { geolocation: where, permissions: ["geolocation"] } : {},
  );
  await signIn(context, member.email);
  return { member, context, page: await context.newPage() };
}

/** The organiser (the seeded executive) opens the check-in screen from the event page. */
async function organiserScreen(browser: Browser, ev: { id: string }) {
  const context: BrowserContext = await browser.newContext({
    geolocation: HERE,
    permissions: ["geolocation"],
  });
  await signIn(context, SEEDED.exec);
  const page = await context.newPage();
  await page.goto(`/events/${ev.id}`);
  await click(control(page, "Open check-in").first());
  await expect(page).toHaveURL(new RegExp(`/events/${ev.id}/check-in$`));
  return { context, page };
}

const codeLink = (page: Page) =>
  page.getByRole("link", { name: "Check-in link" });
async function currentPath(page: Page) {
  const href = await codeLink(page).getAttribute("href");
  return new URL(href!, "http://hq.test").pathname;
}

// The form's selects are Radix selects: a combobox that opens a list of options.
const closeSelect = (page: Page) =>
  page.getByRole("combobox", { name: "Check-in closes" });
const openSelect = (page: Page) =>
  page.getByRole("combobox", { name: "Check-in opens" });

async function pick(select: ReturnType<typeof closeSelect>, start: string) {
  const list = await openList(select);
  await click(
    list
      .getByRole("option")
      .filter({ hasText: new RegExp("^" + start) })
      .first(),
  );
  await expect(list).toHaveCount(0);
}

/** A typed time is committed on Enter, and moving the start moves the end, so set the start first. */
async function setTime(page: Page, label: string, time: string) {
  const field = page.getByLabel(label);
  await field.fill(time);
  await field.press("Enter");
  await expect(field).toHaveValue(time);
}

async function openNew(page: Page) {
  await page.goto("/events/new");
  await expect(
    page.getByRole("heading", { name: "New event", level: 1 }),
  ).toBeVisible();
}

// ---- when check-in opens and closes ----------------------------------------

test("Confirm a new event's form starts with check-in opening 30 minutes before the start and closing halfway through, and offers only choices inside the event", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await setTime(page, "Start time", "2:00 PM");
  await setTime(page, "End time", "6:00 PM");

  await expect(openSelect(page)).toContainText("30 minutes before the start");
  await expect(closeSelect(page)).toContainText("Halfway through (4:00 PM)");
  expect(await optionTexts(openSelect(page))).toEqual([
    expect.stringMatching(/^30 minutes before the start/),
    expect.stringMatching(/^At the start/),
  ]);
  const closes = await optionTexts(closeSelect(page));
  for (const name of [
    "At the start",
    "10 minutes after the start",
    "20 minutes after",
    "30 minutes after",
    "1 hour after",
    "Halfway through",
    "1 hour before the end",
    "30 minutes before the end",
    "10 minutes before the end",
    "At the end",
  ]) {
    expect(
      closes.some((o) => o.startsWith(name)),
      name,
    ).toBe(true);
  }

  // A 1-hour event has no "1 hour before the end" and no "30 minutes before the
  // end" (neither is later than halfway, and one isn't inside the event).
  await setTime(page, "End time", "3:00 PM");
  const short = await optionTexts(closeSelect(page));
  expect(short.some((o) => o.startsWith("1 hour before the end"))).toBe(false);
  expect(short.some((o) => o.startsWith("30 minutes before the end"))).toBe(
    false,
  );
  await shot(page, testInfo, "check-in-choices");
});

test("Confirm a closing time that would leave check-in open under 30 minutes is not offered or shows the message", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await setTime(page, "Start time", "2:00 PM");
  await setTime(page, "End time", "6:00 PM");

  // Opening at the start: closing at the start or 10 or 20 minutes after would be too short.
  await pick(openSelect(page), "At the start");
  for (const name of [
    "At the start",
    "10 minutes after the start",
    "20 minutes after",
  ]) {
    expect(
      (await optionTexts(closeSelect(page))).some((o) => o.startsWith(name)),
      name,
    ).toBe(false);
  }
  expect(
    (await optionTexts(closeSelect(page))).some((o) =>
      o.startsWith("30 minutes after"),
    ),
  ).toBe(true);

  // Closing at the start is fine opening 30 minutes before; then opening at the
  // start leaves it too short: the choice goes or the form says why.
  await pick(openSelect(page), "30 minutes before the start");
  await pick(closeSelect(page), "At the start");
  await expect(closeSelect(page)).toContainText("At the start");
  await pick(openSelect(page), "At the start");
  const stillThere = (await optionTexts(closeSelect(page))).some((o) =>
    o.startsWith("At the start"),
  );
  if (stillThere) {
    await click(page.getByRole("button", { name: "Create event" }));
    await expect(
      page
        .getByText(/Check-in has to (stay|be) open for at least 30 minutes\./)
        .first(),
    ).toBeVisible();
  }
});

// ---- the organiser's screen -------------------------------------------------

test("Confirm the organiser sees a QR code that changes within half a minute, a countdown, and an old link stops being the current one", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  try {
    const { page } = org;
    await expect(
      page.getByRole("heading", { name: ev.title, level: 1 }),
    ).toBeVisible();
    await expect(page.getByText(/^Check-in closes at /)).toBeVisible();
    await expect(page.getByRole("img", { name: "QR code" })).toBeVisible();
    await expect(page.getByText(/^New code in \d+s$/)).toBeVisible();
    await expect(control(page, "Full screen").first()).toBeVisible();
    await expect(control(page, "Check someone in").first()).toBeVisible();
    const first = await currentPath(page);
    expect(first).toMatch(/^\/check-in\/.+/);
    await shot(page, testInfo, "organiser-check-in-screen");
    // The code changes every 20 seconds: wait for the next one.
    await expect
      .poll(() => currentPath(page), { timeout: 30_000 })
      .not.toBe(first);
  } finally {
    await org.context.close();
  }
});

test("Confirm on a narrow phone the QR code shrinks to stay square inside its card, and nothing scrolls sideways", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  try {
    const { page } = org;
    const code = page.getByRole("img", { name: "QR code" });
    await expect(code).toBeVisible();

    for (const width of [320, 360, 390]) {
      await test.step(`${width}px`, async () => {
        await page.setViewportSize({ width, height: 844 });
        await expect(async () => {
          // The card is the nearest bordered box around the code.
          const m = await code.evaluate((el) => {
            let card = el.parentElement!;
            while (parseFloat(getComputedStyle(card).borderTopWidth) === 0)
              card = card.parentElement!;
            const style = getComputedStyle(card);
            const outer = card.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return {
              width: box.width,
              height: box.height,
              left: box.left,
              right: box.right,
              insideLeft:
                outer.left +
                parseFloat(style.borderLeftWidth) +
                parseFloat(style.paddingLeft),
              insideRight:
                outer.right -
                parseFloat(style.borderRightWidth) -
                parseFloat(style.paddingRight),
              cardLeft: outer.left,
              cardRight: outer.right,
              page: document.documentElement.scrollWidth,
            };
          });
          expect(m.page, "nothing scrolls sideways").toBeLessThanOrEqual(width);
          // As far from the right edge of the screen as from the left.
          expect(
            width - m.cardRight,
            "the card keeps the page's right margin",
          ).toBeGreaterThanOrEqual(m.cardLeft - 1);
          expect(
            Math.abs(m.width - m.height),
            `the code is square: ${m.width} by ${m.height}`,
          ).toBeLessThanOrEqual(1);
          expect(m.left, "inside the card's padding").toBeGreaterThanOrEqual(
            m.insideLeft - 1,
          );
          expect(m.right, "inside the card's padding").toBeLessThanOrEqual(
            m.insideRight + 1,
          );
          // Where there's room it keeps its full size.
          if (width === 390)
            expect(Math.abs(m.width - 288), "288px wide").toBeLessThanOrEqual(
              1,
            );
        }).toPass({ timeout: 5_000 });
        await shot(page, testInfo, `check-in-code-${width}`);
      });
    }
  } finally {
    await org.context.close();
  }
});

test("Confirm a member who is not the organiser or a chair has no Open check-in button and the check-in screen refuses them", async ({
  browser,
}) => {
  const ev = await OPEN();
  const m = await memberIn(browser, NEAR, `Plain${ev.t}`, ev);
  try {
    await m.page.goto(`/events/${ev.id}`);
    await expect(control(m.page, "Open check-in")).toHaveCount(0);
    const res = await m.page.goto(`/events/${ev.id}/check-in`);
    const text = (await m.page.locator("body").innerText()).toLowerCase();
    expect(
      [403, 404].includes(res?.status() ?? 0) ||
        REFUSED_OR_NOT_FOUND.test(text),
    ).toBe(true);
    await expect(m.page.getByRole("img", { name: "QR code" })).toHaveCount(0);
  } finally {
    await m.context.close();
  }
});

test("Confirm a signed-up member sees Check in on the event page while check-in is open, and its sheet tells them to scan the organiser's code", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const m = await memberIn(browser, NEAR, `Sheet${ev.t}`, ev);
  try {
    await m.page.goto(`/events/${ev.id}`);
    await click(control(m.page, "Check in").first());
    await expect(
      m.page.getByText(
        "Scan the code on the organiser's phone with your camera.",
      ),
    ).toBeVisible();
    await shot(m.page, testInfo, "member-check-in-sheet");
  } finally {
    await m.context.close();
  }
});

// ---- scanning ----------------------------------------------------------------

/** Where a scan's page sends its check-in. */
const CHECK_IN_API = "**/api/check-in";
const NO_ANSWER =
  "Check your connection and try again, or ask the organiser to check you in.";

const checkInCount = async (eventId: string) =>
  (
    await getDb()
      .select()
      .from(eventCheckIns)
      .where(eq(eventCheckIns.eventId, eventId))
  ).length;

test("Confirm a member near the organiser's phone who scans the current code and shares their location is checked in, and the organiser's list shows them", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Near${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    await expect(
      m.page.getByRole("heading", { name: `Check in to ${ev.title}` }),
    ).toBeVisible();
    await expect(
      m.page.getByText(
        "Your location is used once to confirm you're at the event, and isn't kept.",
      ),
    ).toBeVisible();
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeFocused();
    await shot(m.page, testInfo, "scan-checked-in");

    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Near${ev.t}` }),
    ).toHaveCount(1, { timeout: 15_000 });
    await m.page.goto(`/events/${ev.id}`);
    await expect(m.page.getByText("Checked in").first()).toBeVisible();
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm when the check-in request can't reach HQ the scan page says so instead of that the code expired, and Try again checks the member in without another scan", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Offline${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    let offline = true;
    let dropped = 0;
    await m.page.route(CHECK_IN_API, (route) => {
      if (!offline) return route.continue();
      dropped += 1;
      return route.abort();
    });
    const share = m.page.getByRole("button", { name: "Share my location" });
    await expect(share).toBeVisible();
    // Gone if the page is loaded again, which would be another scan.
    await m.page.evaluate(() => {
      document.documentElement.dataset.sameScan = "yes";
    });
    await click(share);

    await expect(
      m.page.getByRole("heading", { name: "Couldn't check you in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "Couldn't check you in" }),
    ).toBeFocused();
    expect(dropped, "the request was dropped").toBeGreaterThan(0);
    await expect(
      m.page.getByText(
        "Check your connection and try again, or ask the organiser to check you in.",
      ),
    ).toBeVisible();
    await expect(m.page.getByText("This code has expired")).toHaveCount(0);
    const again = m.page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible();
    await shot(m.page, testInfo, "scan-no-connection");
    expect(await checkInCount(ev.id)).toBe(0);

    offline = false;
    await click(again);
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeFocused();
    await expect(m.page.locator("html")).toHaveAttribute(
      "data-same-scan",
      "yes",
    );
    expect(await checkInCount(ev.id)).toBe(1);
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a check-in request that is never answered is given up after 15 seconds, and Try again checks the member in without waiting for it", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Held${ev.t}`, ev);
  const held: Route[] = [];
  let requests = 0;
  try {
    const path = await currentPath(org.page);
    await m.page.clock.install();
    await m.page.goto(path);
    // The first request is left without an answer; later ones go through.
    await m.page.route(CHECK_IN_API, async (route) => {
      requests += 1;
      if (requests === 1) held.push(route);
      else await route.continue();
    });
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect.poll(() => requests).toBe(1);
    await m.page.clock.fastForward(16_000);

    await expect(
      m.page.getByRole("heading", { name: "Couldn't check you in" }),
    ).toBeVisible();
    await expect(m.page.getByText(NO_ANSWER)).toBeVisible();
    await shot(m.page, testInfo, "scan-never-answered");
    await click(m.page.getByRole("button", { name: "Try again" }));
    await expect.poll(() => requests).toBe(2);
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
    expect(await checkInCount(ev.id)).toBe(1);
  } finally {
    for (const route of held) await route.abort().catch(() => {});
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm when HQ checked the member in but its answer was lost, Try again says they're already checked in and they're on the list once", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Lost${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    let lost = 0;
    await m.page.route(CHECK_IN_API, async (route) => {
      if (lost) return route.continue();
      // HQ gets the request and answers it; the page never hears.
      await route.fetch();
      lost += 1;
      await route.abort();
    });
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "Couldn't check you in" }),
    ).toBeVisible();
    expect(await checkInCount(ev.id)).toBe(1);

    await click(m.page.getByRole("button", { name: "Try again" }));
    await expect(
      m.page.getByRole("heading", { name: "You're already checked in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "Couldn't check you in" }),
    ).toHaveCount(0);
    expect(await checkInCount(ev.id)).toBe(1);
    await shot(m.page, testInfo, "scan-answer-lost");
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm the check-in request is refused from another website and answers not signed in to someone signed out, checking nobody in", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Origin${ev.t}`, ev);
  const stranger = await browser.newContext();
  try {
    await m.page.goto(await currentPath(org.page));
    // What the page itself sends, held back so it can be sent other ways.
    let body: unknown;
    await m.page.route(CHECK_IN_API, async (route) => {
      body = route.request().postDataJSON();
      await route.abort();
    });
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect.poll(() => body).toBeTruthy();
    expect(body).toMatchObject({ eventId: ev.id, pass: expect.any(String) });

    const hq = new URL(m.page.url()).origin;
    const send = (context: BrowserContext, origin: string) =>
      context.request.post(`${hq}/api/check-in`, {
        data: body as object,
        headers: { origin },
      });
    const foreign = await send(m.context, "https://elsewhere.example");
    expect(foreign.status()).toBe(403);
    expect(await checkInCount(ev.id)).toBe(0);

    const signedOut = await send(stranger, hq);
    expect(await signedOut.json()).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    expect(await checkInCount(ev.id)).toBe(0);

    // The same request from HQ's own page checks them in.
    const own = await send(m.context, hq);
    expect(await own.json()).toMatchObject({
      ok: true,
      data: { outcome: "checked-in" },
    });
    expect(await checkInCount(ev.id)).toBe(1);
  } finally {
    await stranger.close();
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a member who has already checked in and scans again is told so and is on the list once", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Twice${ev.t}`, ev);
  try {
    const path = await currentPath(org.page);
    await m.page.goto(path);
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
    await m.page.goto(path);
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "You're already checked in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "You're already checked in" }),
    ).toBeFocused();
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Twice${ev.t}` }),
    ).toHaveCount(1, { timeout: 15_000 });
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a member far from the organiser's phone is refused and is not checked in", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, FAR, `Far${ev.t}`, ev);
  const nearer = await memberIn(browser, JUST_TOO_FAR, `Block${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "Too far from the event" }),
    ).toBeVisible();
    // Over 1,000 feet the distance is in miles.
    await expect(
      m.page.getByText(/The app placed you 1\.9 miles from Mission Bay\./),
    ).toBeVisible();
    await expect(
      control(m.page, "Send a photo instead").or(
        m.page.getByText("Ask the organiser to check you in."),
      ),
    ).toBeVisible();
    await shot(m.page, testInfo, "scan-too-far");
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Far${ev.t}` }),
    ).toHaveCount(0);

    // Up to 1,000 feet it is in feet, to the nearest 50. The server first rounds
    // the distance to the nearest 100 m, so that trying again and again can't
    // pin down where the organiser is: 270 m (about 890 feet) arrives as 300 m,
    // which reads 1,000 feet, not 900.
    await nearer.page.goto(await currentPath(org.page));
    await click(nearer.page.getByRole("button", { name: "Share my location" }));
    await expect(
      nearer.page.getByText(/The app placed you 1,000 feet from Mission Bay\./),
    ).toBeVisible();
  } finally {
    await nearer.context.close();
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a made-up or tampered code is refused and checks nobody in", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Forger${ev.t}`, ev);
  try {
    const path = await currentPath(org.page);
    const flip = (s: string) => s.slice(0, -1) + (s.endsWith("A") ? "B" : "A");
    for (const bad of [
      flip(path),
      path.replace(/\/check-in\/.+/, "/check-in/not-a-real-code"),
      path.replace(/\/check-in\/.*?(.)(.*)$/, "/check-in/$2$1"),
    ]) {
      const res = await m.page.goto(bad);
      await expect(
        m.page.getByRole("heading", { name: "You're checked in" }),
      ).toHaveCount(0);
      const share = m.page.getByRole("button", { name: "Share my location" });
      if (await share.isVisible()) {
        await click(share);
        await expect(
          m.page.getByRole("heading", { name: "This code has expired" }),
        ).toBeVisible();
      } else {
        expect(
          [403, 404].includes(res?.status() ?? 0) ||
            (await m.page
              .getByText(/expired|not found|invalid/i)
              .first()
              .isVisible()),
          bad,
        ).toBe(true);
      }
    }
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Forger${ev.t}` }),
    ).toHaveCount(0);
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a code from an earlier window is refused once it is more than 30 seconds old, and a photo of it checks nobody in", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Stale${ev.t}`, ev);
  try {
    const old = await currentPath(org.page);
    const readAt = Date.now();
    // Each code lasts 20 seconds and stays good for 10 more, so it is 30
    // seconds at most from when it was read to when it stops working.
    await expect
      .poll(() => currentPath(org.page), { timeout: 30_000 })
      .not.toBe(old);
    await expect
      .poll(() => Date.now() - readAt, { timeout: 40_000, intervals: [500] })
      .toBeGreaterThan(31_000);
    await m.page.goto(old);
    const share = m.page.getByRole("button", { name: "Share my location" });
    if (await share.isVisible()) await click(share);
    await expect(
      m.page.getByRole("heading", { name: "This code has expired" }),
    ).toBeVisible();
    await expect(
      m.page.getByText(
        "Scan the code on the organiser's phone again. It changes every 20 seconds.",
      ),
    ).toBeVisible();
    await shot(m.page, testInfo, "scan-old-code");
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Stale${ev.t}` }),
    ).toHaveCount(0);
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a member who isn't signed up is refused when checking in without signing up is off", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `Walkin${ev.t}`);
  try {
    await m.page.goto(await currentPath(org.page));
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", {
        name: "You're not signed up for this event",
      }),
    ).toBeVisible();
    await expect(
      m.page.getByText("Ask the organiser to add you to the list."),
    ).toBeVisible();
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm scanning a code for an event whose check-in has closed says when it closed, and one that hasn't opened says when it opens", async ({
  browser,
}, testInfo) => {
  // The code can only come from an open screen, so the organiser opens it
  // while the event is open and the window is then read from other events'
  // pages: a member opening the check-in page of a closed or later event.
  const closed = await CLOSED();
  const later = await LATER();
  const m = await memberIn(browser, NEAR, `Timing${closed.t}`);
  try {
    await signUp(closed.id, m.member.id);
    await signUp(later.id, m.member.id);
    // The check-in page for any code of those events answers with the window.
    for (const [ev, heading, line] of [
      [closed, "Check-in has closed", /^It closed at \d/],
      [
        later,
        "Check-in hasn't opened",
        /^It opens at \d{1,2}:\d{2} [AP]M\. Scan the code again then\.$/,
      ],
    ] as const) {
      const org = await browser.newContext({
        geolocation: HERE,
        permissions: ["geolocation"],
      });
      await signIn(org, SEEDED.exec);
      const page = await org.newPage();
      try {
        await page.goto(`/events/${ev.id}/check-in`);
        const link = codeLink(page);
        const path = (await link.count())
          ? await currentPath(page)
          : `/check-in/${ev.id}`;
        await m.page.goto(path);
        const share = m.page.getByRole("button", { name: "Share my location" });
        if (await share.isVisible()) await click(share);
        await expect(
          m.page.getByRole("heading", { name: heading }),
        ).toBeVisible();
        await expect(
          m.page.getByRole("heading", { name: heading }),
        ).toBeFocused();
        await expect(m.page.getByText(line).first()).toBeVisible();
      } finally {
        await org.close();
      }
    }
    await shot(m.page, testInfo, "scan-not-open");
  } finally {
    await m.context.close();
  }
});

// ---- by hand ----------------------------------------------------------------

test("Confirm the organiser checks members in by hand after check-in has closed, the toast counts them and their rows say By hand", async ({
  browser,
}, testInfo) => {
  const ev = await CLOSED();
  const a = await makeMember({ lastName: `HandA${ev.t}` });
  const b = await makeMember({ lastName: `HandB${ev.t}` });
  await signUp(ev.id, a.id);
  await signUp(ev.id, b.id);
  const context = await browser.newContext();
  await signIn(context, SEEDED.exec);
  const page = await context.newPage();
  try {
    await page.goto(`/events/${ev.id}/check-in`);
    await expect(
      page.getByRole("heading", { name: "Check-in has closed" }),
    ).toBeVisible();
    await expect(page.getByText(/^It closed at /)).toBeVisible();
    const open = () => click(control(page, "Check someone in").first());
    const first = page.getByRole("checkbox", {
      name: new RegExp(`HandA${ev.t}`),
    });
    // With nobody chosen there's nothing to ask about.
    await open();
    await expect(first).toBeVisible();
    await page.keyboard.press("Escape");
    await expectNoDialog(page);

    await open();
    await first.check();
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Keep editing");
    await expect(first).toBeChecked();
    await expect(first).toBeFocused();
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Discard");
    await expectNoDialog(page);

    await open();
    await expect(first).not.toBeChecked();
    await first.check();
    await page
      .getByRole("checkbox", { name: new RegExp(`HandB${ev.t}`) })
      .check();
    await click(page.getByRole("button", { name: "Check in 2" }));
    await expect(page.getByText("Checked in 2 people.")).toBeVisible();
    for (const n of ["HandA", "HandB"]) {
      await expect(
        MAIN(page)
          .getByRole("listitem")
          .filter({ hasText: `${n}${ev.t}` }),
      ).toContainText("By hand");
    }
    await shot(page, testInfo, "checked-in-by-hand");
  } finally {
    await context.close();
  }
});

// ---- the event form's typed code --------------------------------------------

const ZOOM = "https://zoom.us/j/123456789";
const PLACE = "Add a place, address or call link";
const typedBox = (page: Page) =>
  page.getByRole("checkbox", { name: "Members can type the code" });

test("Confirm the event form ticks the typed code for an online-only event and not otherwise, warns when unticked online, and a new event keeps the choice", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await service(t);
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await page.getByLabel("Title").fill(`Online ${t}`);
  const first = page.getByPlaceholder(PLACE).first();

  await first.fill("Mission Bay");
  await expect(typedBox(page)).not.toBeChecked();

  // In person and online: the organiser decides.
  await click(page.getByRole("button", { name: "Add another location" }));
  await page.getByPlaceholder(PLACE).last().fill(ZOOM);
  await expect(typedBox(page)).not.toBeChecked();
  await expect(
    page.getByText("Turn this on so people on the call can check in."),
  ).toBeVisible();

  await click(page.getByRole("button", { name: "Remove location 2" }));
  await first.fill(ZOOM);
  await expect(typedBox(page)).toBeChecked();
  await click(typedBox(page));
  await expect(
    page.getByText(
      "Nobody can scan a code over a call. Without the typed code, you check people in by hand.",
    ),
  ).toBeVisible();
  await click(typedBox(page));
  await expect(typedBox(page)).toBeChecked();
  await shot(page, testInfo, "form-typed-code");

  const credit = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  await click(credit.getByRole("combobox", { name: "Requirement" }).first());
  await click(page.getByRole("option", { name: `Check-in ${t}` }));
  await credit.getByLabel("Credit", { exact: true }).first().fill("1h");
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await page.goto(`${new URL(page.url()).pathname}/edit`);
  await expect(typedBox(page).filter({ visible: true })).toBeChecked();
});

test("Confirm an organiser turns the typed code on for a hybrid event in Edit event and it stays on", async ({
  context,
  page,
}) => {
  const ev = await makeEvent(240, 120, {
    locations: [{ text: "Mission Bay" }, { text: ZOOM }],
  });
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${ev.id}/edit`);
  const box = typedBox(page).filter({ visible: true });
  await expect(box).not.toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await page.goto(`/events/${ev.id}/edit`);
  await expect(box).toBeChecked();
});

// ---- online events -----------------------------------------------------------

const onlineEvent = (offersTypedCode: boolean) =>
  makeEvent(10, 120, { locations: [{ text: ZOOM }], offersTypedCode });

/** The organiser's screen on a device that never shares where it is. */
async function onlineScreen(browser: Browser, ev: { id: string }) {
  const context = await browser.newContext();
  await signIn(context, SEEDED.exec);
  const page = await context.newPage();
  await page.goto(`/events/${ev.id}`);
  await click(control(page, "Open check-in").first());
  await expect(page).toHaveURL(new RegExp(`/events/${ev.id}/check-in$`));
  return { context, page };
}

const shownCode = (page: Page) => MAIN(page).getByText(/^[A-Z0-9]{6}$/);
const SHARE_LINE = /Share this screen in the call, or read the code out\./;

// ---- full screen ------------------------------------------------------------

/** Opens the code full screen and returns that view; the normal one stays behind it. */
async function fullScreen(page: Page) {
  await click(control(page, "Full screen").first());
  const view = page.getByRole("dialog", { name: "Full screen" });
  await expect(view.getByRole("img", { name: "QR code" })).toBeVisible();
  return view;
}

/** The countdown's track: the wide, thin box just above "New code in Ns". */
const barWidth = (view: Locator) =>
  view.getByText(/^New code in \d+s$/).evaluate((text) => {
    const top = text.getBoundingClientRect().top;
    const view = text.closest('[role="dialog"]')!;
    const widths = [...view.querySelectorAll("div")]
      .map((el) => el.getBoundingClientRect())
      .filter(
        (box) =>
          box.height > 0 &&
          box.height <= 8 &&
          box.bottom <= top + 1 &&
          box.bottom >= top - 24,
      )
      .map((box) => box.width);
    return Math.max(0, ...widths);
  });

async function expectInWindow(target: Locator, what: string) {
  const { width, height } = target.page().viewportSize()!;
  const box = (await target.boundingBox())!;
  expect(box, `${what} is shown`).not.toBeNull();
  expect(box.x, `${what}: left edge`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${what}: top edge`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${what}: right edge`).toBeLessThanOrEqual(
    width + 1,
  );
  expect(box.y + box.height, `${what}: bottom edge`).toBeLessThanOrEqual(
    height + 1,
  );
}

/** However small the window, a camera needs this much code. */
const SMALLEST_CODE = 240;

/** The code is square, big enough to scan, and the countdown is as wide. */
async function expectCodeShape(view: Locator) {
  const code = view.getByRole("img", { name: "QR code" });
  const { width, height } = (await code.boundingBox())!;
  expect(
    Math.abs(width - height),
    `the code is square: ${width} by ${height}`,
  ).toBeLessThanOrEqual(1);
  expect(width, "the code's size").toBeGreaterThanOrEqual(SMALLEST_CODE - 1);
  const bar = await barWidth(view);
  expect(
    Math.abs(bar - width),
    `the countdown bar (${bar}px) is as wide as the code (${width}px)`,
  ).toBeLessThanOrEqual(1);
}

async function expectCodeFits(view: Locator) {
  await expectCodeShape(view);
  await expectInWindow(
    view.getByRole("img", { name: "QR code" }),
    "the QR code",
  );
  await expectInWindow(view.getByRole("button", { name: "Close" }), "Close");
}

/**
 * Scrolls as a person would, so content that only a script could bring into
 * view doesn't count.
 */
async function wheelUntil(
  page: Page,
  distance: number,
  check: () => Promise<void>,
) {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await expect(async () => {
    await page.mouse.wheel(0, distance);
    await check();
  }).toPass({ timeout: 5_000 });
}

/**
 * A window too short for the smallest code: the code keeps that size, nothing
 * is cut off above it, and Close is a scroll away.
 */
async function expectSmallestCode(view: Locator) {
  const page = view.page();
  const code = view.getByRole("img", { name: "QR code" });
  await expect(async () => {
    await expectCodeShape(view);
    const box = (await code.boundingBox())!;
    expect(
      Math.abs(box.width - SMALLEST_CODE),
      `the code is ${SMALLEST_CODE}px: ${box.width}`,
    ).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5_000 });
  await wheelUntil(page, -2_000, async () => {
    const box = (await code.boundingBox())!;
    expect(box.y, "the code's top can be seen").toBeGreaterThanOrEqual(-1);
    expect(box.y, "the code's top can be seen").toBeLessThan(
      page.viewportSize()!.height,
    );
  });
}

const scrollToClose = (view: Locator) =>
  wheelUntil(view.page(), 2_000, () =>
    expectInWindow(view.getByRole("button", { name: "Close" }), "Close"),
  );

test("Confirm full screen at an online event fits everything where there's room, and where there isn't keeps the QR code 240px with the rest a scroll away", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const org = await onlineScreen(browser, ev);
  try {
    const { page } = org;
    const view = await fullScreen(page);
    const typed = view.getByText(/^[A-Z0-9]{6}$/);
    const close = view.getByRole("button", { name: "Close" });
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [1280, 800],
    ] as const) {
      await test.step(`${width}x${height}`, async () => {
        await page.setViewportSize({ width, height });
        await expect(async () => {
          await expectCodeFits(view);
          await expectInWindow(typed, "the typed code");
        }).toPass({ timeout: 5_000 });
        await shot(page, testInfo, `full-screen-${width}x${height}`);
      });
    }

    for (const height of [390, 200]) {
      await test.step(`844x${height}`, async () => {
        await page.setViewportSize({ width: 844, height });
        await expectSmallestCode(view);
        if (height === 200) {
          // Without this the step would pass with nothing to scroll.
          const box = (await close.boundingBox())!;
          expect(
            box.y + box.height,
            "Close starts below the window",
          ).toBeGreaterThan(height);
        }
        await scrollToClose(view);
        await expectInWindow(typed, "the typed code");
        await shot(page, testInfo, `full-screen-844x${height}`);
      });
    }

    await click(close);
    await expect(view).toHaveCount(0);
  } finally {
    await org.context.close();
  }
});

test("Confirm full screen at an in-person event keeps the QR code square, at least 240px and as wide as its countdown bar", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  try {
    const { page } = org;
    const view = await fullScreen(page);
    for (const [width, height] of [
      [390, 844],
      [1280, 800],
    ] as const) {
      await test.step(`${width}x${height}`, async () => {
        await page.setViewportSize({ width, height });
        await expect(() => expectCodeFits(view)).toPass({ timeout: 5_000 });
      });
    }
    await test.step("844x390", async () => {
      await page.setViewportSize({ width: 844, height: 390 });
      await expectSmallestCode(view);
      await scrollToClose(view);
    });
  } finally {
    await org.context.close();
  }
});

test("Confirm the server sends an online event's check-in screen already filled in, before any script runs", async ({
  browser,
}) => {
  const ev = await onlineEvent(true);
  // Without JavaScript the page holds only what the server rendered; the data
  // sent along for scripts isn't text on the page.
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}/check-in`);
    // Hidden counts: a streamed part is only moved into place by a script.
    await expect(
      page.getByRole("heading", { name: /^Checked in/, includeHidden: true }),
    ).toHaveCount(1);
    await expect(page.getByText(/^[A-Z0-9]{6}$/)).toHaveCount(1);
  } finally {
    await context.close();
  }
});

// ---- the member's side ------------------------------------------------------

async function openSheet(page: Page, eventId: string) {
  await page.goto(`/events/${eventId}`);
  await click(control(page, "Check in").first());
  const sheet = page.getByRole("dialog", { name: "Check in" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Confirm at an online event the organiser's screen shows the code to type, and a member who types it in the Check in sheet is checked in without a location", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const org = await onlineScreen(browser, ev);
  const m = await memberIn(browser, null, `Typed${ev.t}`, ev);
  try {
    await expect(org.page.getByText(SHARE_LINE)).toBeVisible();
    await expect(shownCode(org.page)).toBeVisible();
    await shot(org.page, testInfo, "organiser-typed-code");

    // Loaded from the server, not reached from the event page, the browser has
    // to take over the server's page without complaint.
    const problems: string[] = [];
    org.page.on("pageerror", (error) => problems.push(error.message));
    org.page.on("console", (message) => {
      if (
        message.type() === "error" &&
        /hydrat|Minified React error #(418|419|422|423|425)/i.test(
          message.text(),
        )
      )
        problems.push(message.text());
    });
    await org.page.goto(`/events/${ev.id}/check-in`);
    await expect(org.page.getByRole("img", { name: "QR code" })).toBeVisible();
    // Only the browser knows the address, so this shows it has taken over.
    const { host } = new URL(org.page.url());
    await expect(org.page.getByText(`at ${host}/check-in`)).toBeVisible();
    expect(problems, "errors while the page loaded").toEqual([]);

    const sheet = await openSheet(m.page, ev.id);
    await expect(
      sheet.getByText("Type the code from the organiser's screen."),
    ).toBeVisible();
    await expect(sheet.getByText(/Scan the code/)).toHaveCount(0);
    await expect(control(sheet, "Send a photo instead")).toHaveCount(0);
    const field = sheet.getByRole("textbox", { name: "Code", exact: true });
    await expect(field).toHaveAttribute("autocapitalize", "characters");
    await field.fill(await shownCode(org.page).innerText());
    await click(sheet.getByRole("button", { name: "Check in" }));
    await expect(
      m.page.getByText("Checked in").filter({ visible: true }).first(),
    ).toBeVisible();
    await shot(m.page, testInfo, "typed-checked-in");
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Typed${ev.t}` }),
    ).toHaveCount(1, { timeout: 15_000 });
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm at an online event a member who scans the code is checked in without being asked for their location", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const org = await onlineScreen(browser, ev);
  const m = await memberIn(browser, null, `Call${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    const done = m.page.getByRole("heading", { name: "You're checked in" });
    const go = m.page.getByRole("button", { name: "Check in", exact: true });
    await expect(done.or(go)).toBeVisible();
    await expect(
      m.page.getByRole("button", { name: "Share my location" }),
    ).toHaveCount(0);
    if (await go.isVisible()) await click(go);
    await expect(done).toBeVisible();
    await shot(m.page, testInfo, "online-scan");
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm a wrong or old typed code is refused with a message to type the one on screen now", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const m = await memberIn(browser, null, `Wrong${ev.t}`, ev);
  try {
    const sheet = await openSheet(m.page, ev.id);
    await sheet
      .getByRole("textbox", { name: "Code", exact: true })
      .fill("ZZZZZZ");
    await click(sheet.getByRole("button", { name: "Check in" }));
    await expect(
      sheet.getByText(
        "That code has expired. Type the one on the organiser's screen now.",
      ),
    ).toBeVisible();
    await shot(m.page, testInfo, "typed-code-expired");
  } finally {
    await m.context.close();
  }
});

test("Confirm an online event without the typed code shows no code to type, and tells the organiser and members that people are checked in by hand", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(false);
  const org = await onlineScreen(browser, ev);
  const m = await memberIn(browser, null, `Hand${ev.t}`, ev);
  try {
    await expect(
      org.page.getByText(
        "Nobody can scan this over a call. Turn on the typed code in Edit event, or check people in by hand.",
      ),
    ).toBeVisible();
    await expect(
      org.page
        .getByRole("status")
        .filter({ hasText: "Nobody can scan this over a call." })
        .getByRole("link", { name: "Edit event" }),
      "the way to turn the code on is in the notice itself",
    ).toBeVisible();
    await expect(org.page.getByText(SHARE_LINE)).toHaveCount(0);
    await expect(shownCode(org.page)).toHaveCount(0);

    const sheet = await openSheet(m.page, ev.id);
    await expect(
      sheet.getByText("The organiser checks people in."),
    ).toBeVisible();
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    await shot(m.page, testInfo, "online-by-hand-only");
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm at an in-person event without the typed code, neither the organiser's screen nor the Check in sheet offers one", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, NEAR, `NoType${ev.t}`, ev);
  try {
    await expect(org.page.getByRole("img", { name: "QR code" })).toBeVisible();
    await expect(org.page.getByText(SHARE_LINE)).toHaveCount(0);
    await expect(shownCode(org.page)).toHaveCount(0);
    const sheet = await openSheet(m.page, ev.id);
    // The photo link shows the sheet has this round of check-in choices.
    await expect(control(sheet, "Send a photo instead")).toBeVisible();
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

// ---- photo check-in ------------------------------------------------------------

/** A large JPEG, as a phone's camera would hand over. */
async function cameraPhoto(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000;
    canvas.height = 3000;
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 4000, 3000);
    g.addColorStop(0, "#ffe680");
    g.addColorStop(1, "#80e6ff");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4000, 3000);
    return canvas.toDataURL("image/jpeg", 0.95);
  });
  return {
    name: "IMG_0001.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(dataUrl.split(",")[1]!, "base64"),
  };
}

test("Confirm a member too far to check in by scanning sends a photo that is made small first, is checked in, and the organiser sees it to review", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, FAR, `Photo${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await click(control(m.page, "Send a photo instead"));
    await expect(m.page).toHaveURL(new RegExp(`/check-in/${ev.id}/photo$`));
    await expect(
      m.page.getByRole("heading", { name: "Check in with a photo" }),
    ).toBeVisible();
    await expect(
      m.page.getByText(
        "Take a photo of the place or the group. The organiser reviews it. It's deleted when the event closes.",
      ),
    ).toBeVisible();
    await expect(
      m.page.getByText(isPhone(m.page) ? "Take a photo" : "Choose a photo", {
        exact: true,
      }),
    ).toBeVisible();
    const input = m.page.locator('input[type="file"]');
    await expect(input).toHaveAttribute("accept", "image/*");
    await expect(input).toHaveAttribute("capture", "environment");

    // The browser sends the file straight to the fake storage.
    const keys: string[] = [];
    m.page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin !== r2URL || request.method() !== "PUT") return;
      keys.push(decodeURIComponent(url.pathname.split("/").slice(2).join("/")));
    });
    const original = await cameraPhoto(m.page);
    await input.setInputFiles(original);
    await click(m.page.getByRole("button", { name: "Send photo" }));
    await expect(
      m.page.getByRole("heading", { name: "Photo sent" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "Photo sent" }),
    ).toBeFocused();
    await expect(
      m.page.getByText("The organiser reviews it when they close the event."),
    ).toBeVisible();
    await shot(m.page, testInfo, "photo-sent");

    expect(keys).toHaveLength(1);
    const stored = await fetch(
      `${r2URL}/__fake/object/${encodeURIComponent(keys[0]!)}`,
    );
    const bytes = Buffer.from(await stored.arrayBuffer());
    expect(bytes.length).toBeLessThan(original.buffer.length);
    const longestSide = await m.page.evaluate(async (b64) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([raw]));
      return Math.max(bitmap.width, bitmap.height);
    }, bytes.toString("base64"));
    expect(longestSide).toBe(1280);

    const row = MAIN(org.page)
      .getByRole("listitem")
      .filter({ hasText: `Photo${ev.t}` });
    await expect(row).toContainText("Sent a photo", { timeout: 15_000 });
    await expect(row).toContainText("To review");
    await shot(org.page, testInfo, "photo-to-review");
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

// ---- the typed-code page -----------------------------------------------------

test("Confirm the typed-code page asks for all 6 characters, refuses a wrong code keeping what was typed, and checks the member in with the code on the organiser's screen", async ({
  browser,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const org = await onlineScreen(browser, ev);
  const m = await memberIn(browser, null, `Page${ev.t}`, ev);
  try {
    await m.page.goto("/check-in");
    await expect(
      m.page.getByRole("heading", { name: "Check in", exact: true }),
    ).toBeVisible();
    await expect(
      m.page.getByText("Type the code from the organiser's screen."),
    ).toBeVisible();
    const field = m.page.getByRole("textbox", { name: "Code", exact: true });
    await expect(field).toBeFocused();
    const send = m.page.getByRole("button", { name: "Check in", exact: true });

    await field.fill("K7Q");
    await click(send);
    await expect(
      m.page.getByText("Type all 6 characters of the code."),
    ).toBeVisible();

    await field.fill("ZZZZZZ");
    await click(send);
    await expect(
      m.page.getByText(
        "That code has expired. Type the one on the organiser's screen now.",
      ),
    ).toBeVisible();
    await expect(field).toHaveValue("ZZZZZZ");
    await expect(field).toBeFocused();
    await shot(m.page, testInfo, "typed-code-page-wrong");

    await field.fill(await shownCode(org.page).innerText());
    await click(send);
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeFocused();
    await shot(m.page, testInfo, "typed-code-page-checked-in");
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Page${ev.t}` }),
    ).toHaveCount(1, { timeout: 15_000 });
    await click(control(m.page, "Back to the event"));
    await expect(m.page).toHaveURL(new RegExp(`/events/${ev.id}$`));
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

test("Confirm someone signed out who opens the typed-code page signs in first and lands back on it", async ({
  context,
  page,
}) => {
  // Sign-in attempts are limited per client address, so this test has its own.
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
  const email = `check-in-${tag()}@example.test`;
  const password = "a-long-made-up-password-for-tests";
  const { id } = await createAccount(getDb(), {
    email,
    password,
    name: "Pat Signedout",
  });
  await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName: tag(), email, accountId: id });

  await page.goto("/check-in");
  await expect(page).toHaveURL(/\/\?next=%2Fcheck-in$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
  await expect(page).toHaveURL(/\/check-in$/);
  await expect(
    page.getByRole("textbox", { name: "Code", exact: true }),
  ).toBeVisible();
});

// ---- photos on the Close event page ------------------------------------------

/** The longest side of the picture an <img> loaded, or 0 while it hasn't. */
const loadedSide = (img: ReturnType<Page["locator"]>) =>
  img.evaluate((el) => {
    const { naturalWidth, naturalHeight } = el as HTMLImageElement;
    return Math.max(naturalWidth, naturalHeight);
  });

test("Confirm the Close event page shows a photo check-in as Sent a photo with a small thumbnail that opens the photo full size, and closing deletes the photo", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const m = await memberIn(browser, NEAR, `Thumb${ev.t}`, ev);
  const context = await browser.newContext();
  await signIn(context, SEEDED.exec);
  const page = await context.newPage();
  try {
    await m.page.goto(`/check-in/${ev.id}/photo`);
    await m.page
      .locator('input[type="file"]')
      .setInputFiles(await cameraPhoto(m.page));
    await click(m.page.getByRole("button", { name: "Send photo" }));
    await expect(
      m.page.getByRole("heading", { name: "Photo sent" }),
    ).toBeVisible();

    // The server's clock can't be moved, so the event is: it has now ended.
    await getDb()
      .update(events)
      .set({
        startsAt: new Date(Date.now() - 300 * MIN),
        endsAt: new Date(Date.now() - 180 * MIN),
      })
      .where(eq(events.id, ev.id));

    await page.goto(`/events/${ev.id}/close`);
    const row = personRow(page, `Thumb${ev.t}`).first();
    await expect(row).toContainText("Sent a photo");
    const thumbnail = row.getByRole("button", {
      name: new RegExp(`^View Pat Thumb${ev.t}['’]s check-in photo$`),
    });
    await expect(thumbnail).toBeVisible();
    const box = (await thumbnail.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
    await expect.poll(() => loadedSide(thumbnail.locator("img"))).toBeTruthy();
    await shot(page, testInfo, "close-list-photo");

    await click(thumbnail);
    const photo = page.getByRole("dialog").locator("img");
    await expect(photo).toBeVisible();
    // The photo as it was stored, not a thumbnail of it.
    await expect.poll(() => loadedSide(photo)).toBe(1280);
    expect((await photo.boundingBox())!.width).toBeGreaterThan(200);
    await shot(page, testInfo, "close-photo-full-size");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await click(row.getByRole("radio", { name: "Approved" }));
    await click(page.getByRole("button", { name: "Close event" }).first());
    await click(
      page.getByRole("dialog").getByRole("button", { name: "Close event" }),
    );
    const photoDeleted = async () => {
      const rows = await getDb()
        .select({ deletedAt: storedFiles.deletedAt })
        .from(eventCheckIns)
        .innerJoin(storedFiles, eq(storedFiles.id, eventCheckIns.photoFileId))
        .where(eq(eventCheckIns.eventId, ev.id));
      return rows.length === 1 && rows[0]!.deletedAt !== null;
    };
    await expect.poll(photoDeleted).toBe(true);
    await expect(thumbnail).toHaveCount(0);
  } finally {
    await m.context.close();
    await context.close();
  }
});

// ---- without JavaScript -----------------------------------------------------

/** A signed-in browser with JavaScript off. */
async function scriptless(
  browser: Browser,
  baseURL: string | undefined,
  viewport: { width: number; height: number } | null,
  email: string,
) {
  const off = await withoutJavaScript(browser, baseURL, viewport);
  await signIn(off.context, email);
  return off;
}

const heading1 = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { name, level: 1 });
const TYPE_LINE = "Type the code from the organiser's screen.";
const PHOTO_LINE = /^Take a photo of the place or the group/;
const PLACE_LINE = /^Your location is used once to confirm you're at the event/;

test("Confirm without JavaScript the typed-code page says under its heading that the page needs JavaScript", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const member = await makeMember({ lastName: `Nojs${tag()}`, signIn: true });
  const off = await scriptless(browser, baseURL, viewport, member.email);
  try {
    await off.page.goto("/check-in");
    await expectNoteUnder(
      off.page,
      NOTES.typedCode,
      heading1(off.page, "Check in"),
      off.page.getByText(TYPE_LINE),
    );
    await shot(off.page, testInfo, "without javascript typed code");
  } finally {
    await off.context.close();
  }
});

test("Confirm without JavaScript the page a scan opens says under its heading to turn JavaScript on", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const ev = await OPEN();
  const member = await makeMember({ lastName: `Nojs${ev.t}`, signIn: true });
  await signUp(ev.id, member.id);
  const org = await organiserScreen(browser, ev);
  const off = await scriptless(browser, baseURL, viewport, member.email);
  try {
    await off.page.goto(await currentPath(org.page));
    await expectNoteUnder(
      off.page,
      NOTES.scannedCode,
      heading1(off.page, `Check in to ${ev.title} at Mission Bay`),
      off.page.getByText(PLACE_LINE),
    );
    await shot(off.page, testInfo, "without javascript scan");
  } finally {
    await off.context.close();
    await org.context.close();
  }
});

test("Confirm without JavaScript a scan at an online event says it needs JavaScript and shows no Checking button", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const ev = await onlineEvent(true);
  const member = await makeMember({ lastName: `Nojs${ev.t}`, signIn: true });
  await signUp(ev.id, member.id);
  const org = await onlineScreen(browser, ev);
  const off = await scriptless(browser, baseURL, viewport, member.email);
  try {
    await off.page.goto(await currentPath(org.page));
    await expectNoteUnder(
      off.page,
      NOTES.scannedCode,
      heading1(off.page, `Check in to ${ev.title}`),
    );
    await expect(
      off.page.getByRole("button", { name: /Checking/ }),
    ).toHaveCount(0);
    await shot(off.page, testInfo, "without javascript online scan");
  } finally {
    await off.context.close();
    await org.context.close();
  }
});

test("Confirm without JavaScript the photo check-in page says under its heading that the page needs JavaScript", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const ev = await OPEN();
  const member = await makeMember({ lastName: `Nojs${ev.t}`, signIn: true });
  await signUp(ev.id, member.id);
  const off = await scriptless(browser, baseURL, viewport, member.email);
  try {
    await off.page.goto(`/check-in/${ev.id}/photo`);
    await expectNoteUnder(
      off.page,
      NOTES.checkInPhoto,
      heading1(off.page, "Check in with a photo"),
      off.page.getByText(PHOTO_LINE),
    );
    await shot(off.page, testInfo, "without javascript photo");
  } finally {
    await off.context.close();
  }
});

test("Confirm without JavaScript the organiser's check-in screen says it needs JavaScript, hides the code and its buttons, and still lists who checked in", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const off = await scriptless(browser, baseURL, viewport, SEEDED.exec);
  try {
    const { page } = off;
    // An in-person event's box waits for the phone's location; an online one
    // with the typed code holds the code and its countdown.
    for (const [ev, kind] of [
      [await OPEN(), "in person"],
      [await onlineEvent(true), "online"],
    ] as const) {
      await test.step(kind, async () => {
        const lastName = `Listed${ev.t}`;
        const member = await makeMember({ lastName });
        await signUp(ev.id, member.id);
        await getDb()
          .insert(eventCheckIns)
          .values({ eventId: ev.id, memberId: member.id, method: "hand" });

        await page.goto(`/events/${ev.id}/check-in`);
        const list = page.getByRole("heading", { name: /^Checked in/ });
        await expectNoteUnder(
          page,
          NOTES.checkInScreen,
          page.getByText(/^Check-in closes at /),
          list,
        );
        await expect(
          MAIN(page).getByRole("listitem").filter({ hasText: lastName }),
        ).toBeVisible();
        for (const hidden of [
          page.getByRole("heading", { name: /this phone's location/ }),
          page.getByText(/^[A-Z0-9]{6}$/),
          page.getByText(/^New code in /),
          page.getByText(SHARE_LINE),
          page.getByRole("button", { name: "Full screen" }),
          page.getByRole("button", { name: "Check someone in" }),
        ]) {
          await expect(hidden.filter({ visible: true })).toHaveCount(0);
        }
        await shot(page, testInfo, `without javascript screen ${kind}`);
      });
    }
  } finally {
    await off.context.close();
  }
});

test("Confirm without JavaScript the screen for an expired code shows no note about it", async ({
  browser,
  baseURL,
  viewport,
}, testInfo) => {
  const member = await makeMember({ lastName: `Nojs${tag()}`, signIn: true });
  const off = await scriptless(browser, baseURL, viewport, member.email);
  try {
    await off.page.goto("/check-in/not-a-real-code");
    await expect(
      off.page.getByRole("heading", { name: "This code has expired" }),
    ).toBeVisible();
    await expect(
      off.page.locator("noscript p").filter({ visible: true }),
    ).toHaveCount(0);
    await shot(off.page, testInfo, "without javascript expired code");
  } finally {
    await off.context.close();
  }
});

test("Confirm with JavaScript the check-in pages and the organiser's screen show no note about it", async ({
  browser,
}, testInfo) => {
  const ev = await OPEN();
  const m = await memberIn(browser, NEAR, `Scripted${ev.t}`, ev);
  const org = await organiserScreen(browser, ev);
  try {
    await expect(org.page.getByRole("img", { name: "QR code" })).toBeVisible();
    await expectNoNote(org.page);
    await shot(org.page, testInfo, "with javascript check-in screen");

    for (const [path, shown] of [
      ["/check-in", m.page.getByText(TYPE_LINE)],
      [await currentPath(org.page), m.page.getByText(PLACE_LINE)],
      [`/check-in/${ev.id}/photo`, m.page.getByText(PHOTO_LINE)],
    ] as const) {
      await m.page.goto(path);
      await expect(shown).toBeVisible();
      await expectNoNote(m.page);
    }
  } finally {
    await m.context.close();
    await org.context.close();
  }
});

// ---- one tab title ----------------------------------------------------------

test("Confirm the typed-code page, the scan page and the photo page each have one tab title of their own", async ({
  browser,
}) => {
  const ev = await OPEN();
  const m = await memberIn(browser, null, `Titles${ev.t}`, ev);
  try {
    for (const [path, title] of [
      ["/check-in", "Check in"],
      // A made-up code is refused on the page itself, which stays found.
      ["/check-in/not-a-real-code", "Check in"],
      [`/check-in/${ev.id}/photo`, "Check in with a photo"],
    ] as const) {
      await m.page.goto(path);
      await expect(m.page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectOnlyTitle(m.page, title);
    }
  } finally {
    await m.context.close();
  }
});

test("Confirm the photo page for an event that isn't there has one tab title, No longer available", async ({
  browser,
}) => {
  const m = await memberIn(browser, null, `Gone${tag()}`);
  try {
    for (const id of [randomUUID(), "not-an-event"]) {
      await m.page.goto(`/check-in/${id}/photo`);
      await expectGonePage(m.page);
    }
  } finally {
    await m.context.close();
  }
});

test("Confirm following Send a photo instead after the event was deleted leaves one tab title, No longer available", async ({
  browser,
}) => {
  const ev = await OPEN();
  const org = await organiserScreen(browser, ev);
  const m = await memberIn(browser, FAR, `Deleted${ev.t}`, ev);
  try {
    await m.page.goto(await currentPath(org.page));
    await click(m.page.getByRole("button", { name: "Share my location" }));
    const link = control(m.page, "Send a photo instead");
    await expect(link).toBeVisible();
    await expectOnlyTitle(m.page, "Check in");
    const called = await cancelEvent(
      getDb(),
      { memberId: await execId() },
      { id: ev.id, message: "Rain." },
    );
    expect(called.ok, JSON.stringify(called)).toBe(true);
    const deleted = await deleteEvent(
      getDb(),
      { memberId: await execId() },
      { id: ev.id },
    );
    expect(deleted.ok).toBe(true);
    // A full page load would lose this mark: the link changes pages in place.
    await m.page.evaluate(() => Object.assign(window, { stayed: true }));

    await click(link);

    await expect(m.page).toHaveURL(new RegExp(`/check-in/${ev.id}/photo$`));
    await expectGonePage(m.page);
    expect(await m.page.evaluate(() => "stayed" in window)).toBe(true);
  } finally {
    await m.context.close();
    await org.context.close();
  }
});
