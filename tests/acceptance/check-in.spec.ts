import { randomUUID } from "node:crypto";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { eventSignUps, members } from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createEvent } from "../../server/actions/events.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import { makeMember } from "./roster-helpers";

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
//   hasn't opened" with the time ("It closed at 5:00 PM", "It opens at 5:00 PM").

needsDatabase();

const tag = () => randomUUID().slice(0, 6);
const MAIN = (page: Page) => page.getByRole("main");
const MIN = 60_000;

// A spot for the organiser's phone, a member 50 m away and one 3 km away.
const HERE = { latitude: 37.3382, longitude: -121.8863 };
const NEAR = { latitude: 37.3386, longitude: -121.8863 };
const FAR = { latitude: 37.3652, longitude: -121.8863 };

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

async function optionNames(select: ReturnType<typeof closeSelect>) {
  const page = select.page();
  await click(select);
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  return names.map((n) => n.trim());
}

async function pick(select: ReturnType<typeof closeSelect>, start: string) {
  const page = select.page();
  await click(select);
  await click(
    page
      .getByRole("option")
      .filter({ hasText: new RegExp("^" + start) })
      .first(),
  );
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
  expect(await optionNames(openSelect(page))).toEqual([
    expect.stringMatching(/^30 minutes before the start/),
    expect.stringMatching(/^At the start/),
  ]);
  const closes = await optionNames(closeSelect(page));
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
  const short = await optionNames(closeSelect(page));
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
      (await optionNames(closeSelect(page))).some((o) => o.startsWith(name)),
      name,
    ).toBe(false);
  }
  expect(
    (await optionNames(closeSelect(page))).some((o) =>
      o.startsWith("30 minutes after"),
    ),
  ).toBe(true);

  // Closing at the start is fine opening 30 minutes before; then opening at the
  // start leaves it too short: the choice goes or the form says why.
  await pick(openSelect(page), "30 minutes before the start");
  await pick(closeSelect(page), "At the start");
  await expect(closeSelect(page)).toContainText("At the start");
  await pick(openSelect(page), "At the start");
  const stillThere = (await optionNames(closeSelect(page))).some((o) =>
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
        /not found|don.t have permission|no permission/.test(text),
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
        "HQ checks that you're at the event. It uses your location once and doesn't keep it.",
      ),
    ).toBeVisible();
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "You're checked in" }),
    ).toBeVisible();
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
  try {
    await m.page.goto(await currentPath(org.page));
    await click(m.page.getByRole("button", { name: "Share my location" }));
    await expect(
      m.page.getByRole("heading", { name: "You seem to be too far away" }),
    ).toBeVisible();
    await expect(
      m.page
        .getByRole("button", { name: "Send a photo instead" })
        .or(m.page.getByText("Ask the organiser to check you in.")),
    ).toBeVisible();
    await shot(m.page, testInfo, "scan-too-far");
    await expect(
      MAIN(org.page)
        .getByRole("listitem")
        .filter({ hasText: `Far${ev.t}` }),
    ).toHaveCount(0);
  } finally {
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
      [later, "Check-in hasn't opened", /^It opens at \d/],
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
    await click(control(page, "Check someone in").first());
    await page
      .getByRole("checkbox", { name: new RegExp(`HandA${ev.t}`) })
      .check();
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
