import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { calendars, chapterSettings } from "../../server/db/schema.ts";
import { saveGoogleConnection } from "../../server/google/tokens.ts";
import { signIn } from "../support/auth";
import { setGoogle, setMode } from "./calendar-helpers";
import { back } from "./discard-helpers";
import { test, expect } from "./google-connection-helpers";
import { SEEDED, click, isPhone, shot } from "./shell-helpers";
import { queuedReads, removeSubscribed } from "./subscribed-calendar-helpers";

// Finding and adding a calendar from outside HQ, with HQ's calendar account
// connected to the fake Google. That connection is one for the whole chapter,
// so this runs apart from the other specs.

const CALENDARS = "/settings/chapter/calendars";
const SUBSCRIBE = `${CALENDARS}/subscribe`;
// The address the chapter tells other calendar owners to share with.
const HQ_ADDRESS = "calendar@example.test";
// The key playwright.config.ts gives the app for HQ's own refresh tokens.
const ENV = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: "ZTJlLW9ubHktMzItYnl0ZXMta2V5LWZvci10ZXN0cyE=",
};

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

/** HQ's calendar account connected, seeing one calendar another chapter shares. */
async function connected() {
  const tag = randomUUID().slice(0, 8);
  const account = `hq-${tag}@example.com`;
  const googleId = `${tag}@group.calendar.google.com`;
  const googleName = `Gamma Omicron ${tag}`;
  const other = {
    id: `${tag}-other@group.calendar.google.com`,
    name: `Delta Pi ${tag}`,
  };
  await saveGoogleConnection(
    getDb(),
    {
      account: "calendar",
      email: HQ_ADDRESS,
      refreshToken: `refresh-${account}`,
      scopes: ["https://www.googleapis.com/auth/calendar.events.readonly"],
    },
    ENV,
  );
  await getDb()
    .update(chapterSettings)
    .set({ value: HQ_ADDRESS })
    .where(eq(chapterSettings.name, "calendarEmail"));
  await setGoogle(account, [
    {
      id: googleId,
      name: googleName,
      events: [
        { title: "Mixer", start: days(3), end: days(3.1) },
        { title: "Formal", start: days(40), end: days(40.1) },
        { title: "Next year", start: days(300), end: days(300.1) },
      ],
    },
    { ...other, events: [] },
  ]);
  return { account, googleId, googleName, other, tag };
}

const subscribedTo = (googleId: string) =>
  getDb()
    .select()
    .from(calendars)
    .where(eq(calendars.subscribedGoogleId, googleId));

test("Confirm someone with Manage calendars pastes a public link, sees the calendar's Google name and event count, finds the search empty after leaving it, adds it under a name of their own, and another after Back", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's form; one width shows it.");
  const theirs = await connected();
  const name = `GO ${theirs.tag}`;
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(CALENDARS);
    await expect(
      page.getByRole("heading", { name: "Subscribed calendars" }),
    ).toBeVisible();
    const openByLink = async () => {
      await click(
        page.getByRole("link", { name: /Add subscribed calendar/ }).first(),
      );
      await expect(page).toHaveURL(new RegExp(`${SUBSCRIBE}$`));
    };
    await openByLink();
    const main = page.getByRole("main");
    await expect(main).toContainText(HQ_ADDRESS);
    const find = async (googleId = theirs.googleId) => {
      await page
        .getByLabel("Calendar ID or link")
        .fill(
          `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(googleId)}&ctz=America%2FLos_Angeles`,
        );
      await click(page.getByRole("button", { name: "Find calendar" }));
    };
    await find();
    await expect(main).toContainText(theirs.googleName);
    await expect(main).toContainText("2 events in the next 6 months");
    await expect(page.getByLabel("Name in HQ")).toHaveValue(theirs.googleName);
    await expect(main).toContainText(
      `Only changes the name in HQ. In Google it stays ${theirs.googleName}.`,
    );
    await shot(page, testInfo, "found");

    // Left without adding it, its link opens an empty search again.
    await click(
      page
        .getByRole("navigation", { name: "Settings", exact: true })
        .getByRole("link", { name: "Calendars", exact: true }),
    );
    await expect(page).toHaveURL(new RegExp(`${CALENDARS}$`));
    await openByLink();
    await expect(page.getByLabel("Calendar ID or link")).toHaveValue("");
    await expect(page.getByLabel("Name in HQ")).toHaveCount(0);
    await find();
    await expect(page.getByLabel("Name in HQ")).toHaveValue(theirs.googleName);

    await page.getByLabel("Name in HQ").fill(name);
    await click(page.getByRole("radio", { name: "Green" }));
    await expect(page.getByLabel("Who can see it")).toBeVisible();
    await click(page.getByRole("button", { name: "Add calendar" }));
    await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
    await expect(
      page.getByText("Calendar added. Its events are on Events now.").first(),
    ).toBeVisible();
    const row = main.getByRole("link", { name: new RegExp(name) });
    await expect(row).toContainText(`${theirs.googleName} in Google`);
    await expect(row).toContainText("Everyone in the chapter");

    const [saved] = await subscribedTo(theirs.googleId);
    expect(saved).toMatchObject({
      name,
      googleName: theirs.googleName,
      color: "green",
    });
    expect((await queuedReads(saved!.id)).length).toBeGreaterThan(0);

    // Back finds the search again, and what's added from it is a second one.
    await back(page);
    await expect(page).toHaveURL(new RegExp(`${SUBSCRIBE}$`));
    await expect(page.getByLabel("Calendar ID or link")).toHaveValue("");
    await expect(page.getByLabel("Name in HQ")).toHaveCount(0);
    await find(theirs.other.id);
    await expect(page.getByLabel("Name in HQ")).toHaveValue(theirs.other.name);
    await click(page.getByRole("button", { name: "Add calendar" }));
    await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
    expect(await subscribedTo(theirs.other.id)).toHaveLength(1);
    expect(await subscribedTo(theirs.googleId)).toHaveLength(1);

    await click(row);
    await expect(page).toHaveURL(
      new RegExp(`${CALENDARS}/subscribed/${saved!.id}$`),
    );
    await expect(main).toContainText("In Google");
    await expect(main).toContainText("Calendar ID");
    await expect(main).toContainText(theirs.googleName);
    await expect(
      page.getByRole("button", { name: "Update now" }),
    ).toBeVisible();
  } finally {
    for (const googleId of [theirs.googleId, theirs.other.id])
      for (const row of await subscribedTo(googleId))
        await removeSubscribed(row.id);
  }
});

test("Confirm a calendar HQ can't see says to share it, an unanswering Google says to try again, and nothing is added", async ({
  context,
  page,
}) => {
  // Waiting out HQ's Google timeout takes a while.
  test.slow();
  const theirs = await connected();
  const hidden = `hidden-${theirs.tag}@group.calendar.google.com`;
  await signIn(context, SEEDED.admin);
  await page.goto(SUBSCRIBE);
  const main = page.getByRole("main");
  const add = page.getByRole("button", { name: "Add calendar" });
  await page.getByLabel("Calendar ID or link").fill(hidden);
  await click(page.getByRole("button", { name: "Find calendar" }));
  await expect(main).toContainText(
    `HQ can't see this calendar yet. Ask its owner to share it with ${HQ_ADDRESS}, or to make it public, then try again.`,
  );
  await expect(add).toHaveCount(0);

  await setMode(theirs.account, "hang");
  await page.getByLabel("Calendar ID or link").fill(theirs.googleId);
  await click(page.getByRole("button", { name: "Find calendar" }));
  await expect(main).toContainText("Couldn't reach Google. Try again.", {
    timeout: 30_000,
  });
  await expect(add).toHaveCount(0);
  await expect(page.getByLabel("Calendar ID or link")).toHaveValue(
    theirs.googleId,
  );
  expect(await subscribedTo(hidden)).toEqual([]);
  expect(await subscribedTo(theirs.googleId)).toEqual([]);
});
