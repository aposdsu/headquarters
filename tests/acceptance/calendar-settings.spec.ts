import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { changeAudience } from "../support/calendar-audience.ts";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import {
  calendarAudiences,
  calendars,
  events,
  groups,
  members,
} from "../../server/db/schema.ts";
import { officer, tag } from "./closing-helpers";
import { back } from "./discard-helpers";
import { makeMember } from "./calendar-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { memberIdOf } from "./subscribed-calendar-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { REFUSED_PAGE } from "./refused-page";

// Calendars in chapter settings, screens. Who sees what, Google and the
// refusals are in calendar-settings.test.ts. The one calendar made here has a
// name no other run uses and is deleted again in the same test.

needsDatabase();

const CALENDARS = "/settings/chapter/calendars";
const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

test("Confirm someone with Manage calendars makes a calendar and another from the form gone back to, is refused a name that's taken, and can delete one", async ({
  context,
  page,
}, testInfo) => {
  const name = `Socials ${Date.now()}`;
  await signIn(context, SEEDED.admin);
  await page.goto(CALENDARS);
  const m = main(page);
  await expect(
    m.getByRole("heading", { name: "Requirement calendars" }),
  ).toBeVisible();
  await expect(
    m.getByRole("heading", { name: "Chapter calendars" }),
  ).toBeVisible();

  await click(m.getByRole("link", { name: /New calendar/ }).first());
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars\/new$/);
  await page.getByLabel("Name").fill(name);
  await expect(
    main(page).getByText(
      "People with Manage calendars always see every calendar.",
      { exact: true },
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Create calendar" }));
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
  await expect(
    page
      .getByText("Calendar created. Organisers can put events on it now.")
      .first(),
  ).toBeVisible();
  const row = main(page).getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText("Everyone in the chapter");
  await expect(row).toContainText("No upcoming events");
  await shot(page, testInfo, "calendars-list");

  // One width is enough. Back finds the form empty, and what's saved from it
  // is a second calendar, not the first one sent again.
  if (!isPhone(page)) {
    const second = `Mixers ${Date.now()}`;
    await back(page);
    await expect(page).toHaveURL(/\/settings\/chapter\/calendars\/new$/);
    await expect(page.getByLabel("Name")).toHaveValue("");
    await page.getByLabel("Name").fill(second);
    await click(page.getByRole("button", { name: "Create calendar" }));
    await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
    for (const made of [name, second]) {
      await expect(
        main(page).getByRole("link", { name: new RegExp(made) }),
      ).toBeVisible();
    }
    const saved = await getDb()
      .select({ name: calendars.name })
      .from(calendars)
      .where(inArray(calendars.name, [name, second]));
    expect(saved.map((c) => c.name).sort()).toEqual([second, name].sort());
    await getDb().delete(calendars).where(eq(calendars.name, second));
  }

  await page.goto(`${CALENDARS}/new`);
  await page.getByLabel("Name").fill(name.toUpperCase());
  await click(page.getByRole("button", { name: "Create calendar" }));
  await expect(
    page.getByText(`There's already a calendar called ${name.toUpperCase()}.`),
  ).toBeVisible();

  await page.goto(CALENDARS);
  await click(main(page).getByRole("link", { name: new RegExp(name) }));
  await click(page.getByRole("button", { name: "Delete calendar…" }));
  await expect(
    dialog(page).getByText(`Delete ${name}?`, { exact: true }),
  ).toBeVisible();
  await expect(
    dialog(page).getByText("It has no events.", { exact: true }),
  ).toBeVisible();
  await click(dialog(page).getByRole("button", { name: "Delete calendar" }));
  await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
  await expect(
    main(page).getByRole("link", { name: new RegExp(name) }),
  ).toHaveCount(0);
});

test("Confirm a member without Manage calendars gets the no-permission state at every Calendars address", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  for (const path of [CALENDARS, `${CALENDARS}/new`]) {
    await page.goto(path);
    await expect(page.getByText(REFUSED_PAGE).first()).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveCount(0);
  }
});

test("Confirm changing a calendar's name from a page loaded before someone limited who sees it keeps their limit", async ({
  context,
  page,
}, testInfo) => {
  const db = getDb();
  const t = tag();
  const other = await officer(`Cal${t}`, "manage-calendars");
  const [calendar] = await db
    .insert(calendars)
    .values({ name: `Limited ${t}`, color: "blue" })
    .returning();
  const id = calendar!.id;
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${id}`);
    await expect(page.getByLabel("Name")).toHaveValue(`Limited ${t}`);

    const limited = await changeAudience(
      db,
      { memberId: other.id },
      {
        calendarId: id,
        name: `Limited ${t}`,
        color: "blue",
        audience: { kind: "executive-board" },
      },
    );
    expect(limited.ok, JSON.stringify(limited)).toBe(true);

    await page.getByLabel("Name").fill(`Renamed ${t}`);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect
      .poll(
        async () =>
          (await db.select().from(calendars).where(eq(calendars.id, id)))[0]
            ?.name,
      )
      .toBe(`Renamed ${t}`);
    const audience = await db
      .select()
      .from(calendarAudiences)
      .where(eq(calendarAudiences.calendarId, id));
    expect(audience).toHaveLength(1);
    expect(audience[0]!.groupId).not.toBeNull();
    await shot(page, testInfo, "renamed-calendar-still-limited");
  } finally {
    await db.delete(calendars).where(eq(calendars.id, id));
  }
});

/** A calendar limited to these new groups, the deleted ones deleted since. */
async function calendarFor(t: string, choices: { deleted: boolean }[]) {
  const db = getDb();
  const made = [];
  for (const [i, { deleted }] of choices.entries()) {
    const [group] = await db
      .insert(groups)
      .values({
        name: `Choice ${i} ${t}`,
        deletedAt: deleted ? new Date() : null,
      })
      .returning();
    made.push(group!);
  }
  const [calendar] = await db
    .insert(calendars)
    .values({ name: `Choices ${t}`, color: "blue" })
    .returning();
  await db
    .insert(calendarAudiences)
    .values(made.map((g) => ({ calendarId: calendar!.id, groupId: g.id })));
  return {
    id: calendar!.id,
    groups: made,
    name: async () =>
      (
        await db.select().from(calendars).where(eq(calendars.id, calendar!.id))
      ).at(0)?.name,
    groupIds: async () =>
      (
        await db
          .select()
          .from(calendarAudiences)
          .where(eq(calendarAudiences.calendarId, calendar!.id))
      ).map((r) => r.groupId),
    remove: () => db.delete(calendars).where(eq(calendars.id, calendar!.id)),
  };
}

test("Confirm a calendar with one of its two choices since deleted can be renamed and stays limited to the live one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const c = await calendarFor(t, [{ deleted: false }, { deleted: true }]);
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${c.id}`);
    await page.getByLabel("Name").fill(`Renamed ${t}`);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect.poll(c.name).toBe(`Renamed ${t}`);
    expect(await c.groupIds()).toContain(c.groups[0]!.id);
    await page.reload();
    await expect(
      main(page).getByRole("button", { name: `Remove Choice 0 ${t}` }),
    ).toBeVisible();
    await shot(page, testInfo, "one-choice-deleted");
  } finally {
    await c.remove();
  }
});

test("Confirm a calendar whose only choice was deleted shows nothing chosen, and saves a new name only once somebody is chosen", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const c = await calendarFor(t, [{ deleted: true }]);
  const [live] = await getDb()
    .insert(groups)
    .values({ name: `Live ${t}` })
    .returning();
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${c.id}`);
    const m = main(page);
    await expect(
      m.getByRole("combobox", { name: "Who can see it" }).first(),
    ).toContainText("Something else…");
    await expect(m.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    await expect(m.getByText(/^Covers /)).toHaveCount(0);

    await page.getByLabel("Name").fill(`Renamed ${t}`);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(
      page.getByText("Choose who can see it.").first(),
    ).toBeVisible();
    expect(await c.name()).toBe(`Choices ${t}`);
    expect(await c.groupIds()).toEqual([c.groups[0]!.id]);
    await shot(page, testInfo, "only-choice-deleted");

    const search = m
      .getByPlaceholder("Search account types, groups, positions and members")
      .first();
    const option = page.getByRole("option", { name: new RegExp(`Live ${t}`) });
    if (isPhone(page)) {
      await click(search);
      const sheet = page.getByRole("dialog", { name: "Who can see it" });
      await sheet.getByRole("combobox").fill(`Live ${t}`);
      await click(option);
      await click(sheet.getByRole("button", { name: "Done" }));
    } else {
      await search.fill(`Live ${t}`);
      await click(option);
      await page.keyboard.press("Escape");
    }
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect.poll(c.name).toBe(`Renamed ${t}`);
    expect(await c.groupIds()).toEqual([live!.id]);
  } finally {
    await c.remove();
  }
});

test("Confirm the delete dialog of a calendar only some people can see says the same people see each event in APO App and people outside the chapter still see none", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const c = await calendarFor(t, [{ deleted: false }]);
  try {
    await makeAudienceEvent({ title: `Retreat ${t}`, calendarId: c.id });
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${c.id}`);
    await click(page.getByRole("button", { name: "Delete calendar…" }));
    await expect(
      dialog(page).getByText(
        "The same people can see each event in APO App, and people outside the chapter still can't see any of them.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot(page, testInfo, "delete-limited-calendar");
    await click(dialog(page).getByRole("button", { name: "Cancel" }));
  } finally {
    await c.remove();
  }
});

const BECOMES_PUBLIC =
  "People outside the chapter can then see its events on Google too, past ones included: each one's title, time, place and description.";
const UNASKED = "This changed while you had it open, so nothing was saved.";
const LATEST =
  "What's below is the latest. Save again if it still looks right.";

/** Events on a calendar limited to one group: these many seen by only that group, and these many kept off public Google calendars. */
async function eventsOn(
  c: Awaited<ReturnType<typeof calendarFor>>,
  t: string,
  onlySome: number,
  hidden: number,
) {
  const narrow = {
    accountTypeIds: [],
    groupIds: [c.groups[0]!.id],
    positionIds: [],
  };
  for (let i = 0; i < onlySome; i++)
    await makeAudienceEvent({
      title: `Narrow ${i} ${t}`,
      calendarId: c.id,
      whoCanSee: narrow,
    });
  for (let i = 0; i < hidden; i++) {
    const id = await makeAudienceEvent({
      title: `Hidden ${i} ${t}`,
      calendarId: c.id,
    });
    await getDb()
      .update(events)
      .set({ keepOffPublic: true })
      .where(eq(events.id, id));
  }
}

// With Google calendars off, a calendar never made in Google opens to everyone
// with nothing to ask.
const NEVER_IN_GOOGLE = "Google calendars are switched off in this run.";

/** Chooses Everyone in the chapter on a calendar's page and saves, up to the question. */
async function openToEveryone(page: Page, id: string, name?: string) {
  await page.goto(`${CALENDARS}/${id}`);
  if (name) await page.getByLabel("Name").fill(name);
  await click(
    main(page).getByRole("combobox", { name: "Who can see it" }).first(),
  );
  await click(
    page.getByRole("option", { name: "Everyone in the chapter" }).first(),
  );
  await click(page.getByRole("button", { name: "Save changes" }));
}

for (const { what, onlySome, hidden, sentences } of [
  {
    what: "how many of its events only some people can see in APO App and how many stay hidden",
    onlySome: 3,
    hidden: 2,
    sentences: [
      "That includes 3 events only some people can see in APO App.",
      "2 events that came from another calendar only some people can see stay hidden from them.",
    ],
  },
  {
    what: "of one event of each kind in the singular",
    onlySome: 1,
    hidden: 1,
    sentences: [
      "That includes 1 event only some people can see in APO App.",
      "1 event that came from another calendar only some people can see stays hidden from them.",
    ],
  },
  {
    what: "only that people outside can then see its events, when there are none of either kind",
    onlySome: 0,
    hidden: 0,
    sentences: [],
  },
]) {
  test(`Confirm opening a calendar only some people can see to everyone says ${what}`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(!switchOn("google-calendars"), NEVER_IN_GOOGLE);
    const t = tag();
    const c = await calendarFor(t, [{ deleted: false }]);
    try {
      await eventsOn(c, t, onlySome, hidden);
      await signIn(context, SEEDED.admin);
      await openToEveryone(page, c.id);
      await expect(dialog(page)).toContainText(BECOMES_PUBLIC);
      for (const sentence of sentences)
        await expect(dialog(page)).toContainText(sentence);
      if (!sentences.length) {
        await expect(dialog(page)).not.toContainText("That includes");
        await expect(dialog(page)).not.toContainText("hidden from them");
      }
      await expect(
        dialog(page).getByRole("button", { name: "Save changes" }),
      ).toBeVisible();
      await shot(page, testInfo, `calendar-becomes-public-${onlySome}`);
      await click(dialog(page).getByRole("button", { name: "Cancel" }));
      await expect(dialog(page)).toHaveCount(0);
      expect(await c.groupIds()).toEqual([c.groups[0]!.id]);
    } finally {
      await c.remove();
    }
  });
}

/** The notice heads the question, above what it says now, and has the focus. */
async function expectChangedNotice(page: Page, below: (string | RegExp)[]) {
  const q = dialog(page);
  const notice = q.getByText(UNASKED);
  await expect(notice).toBeVisible();
  await expect(q.getByText(LATEST)).toBeVisible();
  const top = async (words: string | RegExp) =>
    (await q.getByText(words).first().boundingBox())!.y;
  for (const words of below) {
    await expect(q.getByText(words).first()).toBeVisible();
    expect(await top(UNASKED)).toBeLessThan(await top(words));
    await expect(q.locator(":focus")).not.toContainText(words);
  }
  await expect(q.locator(":focus")).toContainText(UNASKED);
  await expect(q.getByRole("button", { name: "Save changes" })).toBeEnabled();
}

test("Confirm opening a calendar whose events changed while the question was open saves nothing, says so at the top and saves when pressed again", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!switchOn("google-calendars"), NEVER_IN_GOOGLE);
  const t = tag();
  const c = await calendarFor(t, [{ deleted: false }]);
  try {
    await eventsOn(c, t, 1, 0);
    await signIn(context, SEEDED.admin);
    await openToEveryone(page, c.id, `Renamed ${t}`);
    await expect(dialog(page)).toContainText(
      "That includes 1 event only some people can see in APO App.",
    );
    await expect(dialog(page)).not.toContainText(UNASKED);
    await eventsOn(c, `later ${t}`, 1, 0);

    const save = dialog(page).getByRole("button", { name: "Save changes" });
    await click(save);
    await expectChangedNotice(page, [
      BECOMES_PUBLIC,
      "That includes 2 events only some people can see in APO App.",
    ]);
    expect(await c.name()).toBe(`Choices ${t}`);
    expect(await c.groupIds()).toEqual([c.groups[0]!.id]);
    await shot(page, testInfo, "question-changed-while-opening");

    await click(save);
    await expect.poll(c.name).toBe(`Renamed ${t}`);
    expect(await c.groupIds()).toEqual([]);
  } finally {
    await c.remove();
  }
});

test("Confirm limiting a calendar that got an event while the question was open saves nothing, says so above who loses it and saves when pressed again", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const c = await calendarFor(t, [{ deleted: false }]);
  try {
    // One member chosen by name besides the group, so only they can lose it.
    const { email } = await makeMember();
    const memberId = await memberIdOf(email);
    const [member] = await db
      .select()
      .from(members)
      .where(eq(members.id, memberId));
    const name = `${member!.firstName} ${member!.lastName}`;
    await db.insert(calendarAudiences).values({ calendarId: c.id, memberId });
    const chosen = async () =>
      (
        await db
          .select()
          .from(calendarAudiences)
          .where(eq(calendarAudiences.calendarId, c.id))
      ).length;

    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/${c.id}`);
    await page.getByLabel("Name").fill(`Renamed ${t}`);
    await click(main(page).getByRole("button", { name: `Remove ${name}` }));
    await click(page.getByRole("button", { name: "Save changes" }));
    const loses = /can't see it anymore/;
    await expect(dialog(page).getByText(loses)).toBeVisible();
    await expect(dialog(page)).not.toContainText(UNASKED);
    await makeAudienceEvent({ title: `Added ${t}`, calendarId: c.id });

    const save = dialog(page).getByRole("button", { name: "Save changes" });
    await click(save);
    await expectChangedNotice(page, [loses, name]);
    expect(await c.name()).toBe(`Choices ${t}`);
    expect(await chosen()).toBe(2);
    await shot(page, testInfo, "question-changed-while-limiting");

    await click(save);
    await expect.poll(c.name).toBe(`Renamed ${t}`);
    expect(await chosen()).toBe(1);
  } finally {
    await c.remove();
  }
});

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** A calendar for everyone that Google has been opening for this long, or has open. */
async function openingCalendar(t: string) {
  const db = getDb();
  const [made] = await db
    .insert(calendars)
    .values({
      name: `Opening ${t}`,
      color: "blue",
      googleCalendarId: `opening-${t}@group.calendar.google.com`,
    })
    .returning();
  const id = made!.id;
  return {
    id,
    name: made!.name,
    /** What stopped the last try, and whether Google has the calendar yet. */
    stopped: (openingHeldBy: "events" | "google" | null, made = true) =>
      db
        .update(calendars)
        .set({
          openingHeldBy,
          googleCalendarId: made
            ? `opening-${t}@group.calendar.google.com`
            : null,
        })
        .where(eq(calendars.id, id)),
    since: (ago: number | null) =>
      db
        .update(calendars)
        .set({
          openingSince: ago === null ? null : new Date(Date.now() - ago),
        })
        .where(eq(calendars.id, id)),
    remove: () => db.delete(calendars).where(eq(calendars.id, id)),
  };
}

const AT_FIRST =
  "Google is opening it to people outside the chapter. That usually takes a few minutes.";
const COULD_NOT_CHECK =
  "The app couldn't check all its events in Google, so it stays private there.";
const REFUSED =
  "Google didn't open it when the app asked, so it stays private there.";
const NOT_MADE =
  "The app hasn't made this calendar in Google yet, so nobody sees it there.";
const NOT_TRIED =
  "The app hasn't opened it in Google yet, so it stays private there.";
const SEEN_INSIDE = "Everyone in the chapter sees it in the app already.";
const TRIES_AGAIN = "The app tries again at least once a day.";
const STILL_TRYING =
  "The app is still trying. Ask the system admin to look into it.";
const NOT_OPEN = "Not open yet";

test("Confirm a calendar Google is still opening says so on its page, then warns there and in the list, until it's open", async ({
  context,
  page,
}, testInfo) => {
  // Two dozen page loads, each with its accessibility check.
  test.slow();
  const c = await openingCalendar(tag());
  const flash = `People outside the chapter can't see ${c.name} yet.`;
  const said = (words: string) => main(page).getByText(words).first();
  const unsaid = async (...words: string[]) => {
    for (const w of words) await expect(main(page).getByText(w)).toHaveCount(0);
  };
  const row = () => main(page).getByRole("link", { name: new RegExp(c.name) });
  const openPage = async () => {
    await page.goto(`${CALENDARS}/${c.id}`);
    await expect(page.getByLabel("Name")).toBeVisible();
  };
  try {
    await signIn(context, SEEDED.admin);

    await c.since(3 * MINUTE);
    await openPage();
    await expect(said(AT_FIRST)).toBeVisible();
    await unsaid(flash, SEEN_INSIDE);
    await shot(page, testInfo, "calendar-opening");
    await page.goto(CALENDARS);
    await expect(row()).toBeVisible();
    await expect(row()).not.toContainText(NOT_OPEN);

    for (const [ago, last, heldBy, made, middle] of [
      [11 * MINUTE, TRIES_AGAIN, "events", true, COULD_NOT_CHECK],
      [11 * MINUTE, TRIES_AGAIN, "google", true, REFUSED],
      [11 * MINUTE, TRIES_AGAIN, null, true, NOT_TRIED],
      [11 * MINUTE, TRIES_AGAIN, "events", false, NOT_MADE],
      [47 * HOUR, TRIES_AGAIN, "events", true, COULD_NOT_CHECK],
      [49 * HOUR, STILL_TRYING, "events", true, COULD_NOT_CHECK],
      [49 * HOUR, STILL_TRYING, "google", true, REFUSED],
      [49 * HOUR, STILL_TRYING, null, true, NOT_TRIED],
      [49 * HOUR, STILL_TRYING, "google", false, NOT_MADE],
      [49 * HOUR, STILL_TRYING, null, false, NOT_MADE],
    ] as const) {
      await c.since(ago);
      await c.stopped(heldBy, made);
      await openPage();
      await expect(said(flash)).toBeVisible();
      await expect(said(`${middle} ${SEEN_INSIDE} ${last}`)).toBeVisible();
      await unsaid(AT_FIRST);
      await page.goto(CALENDARS);
      await expect(row()).toContainText(NOT_OPEN);
    }
    await c.stopped("events");
    await openPage();
    await shot(page, testInfo, "calendar-not-open-yet");

    await c.since(null);
    await openPage();
    await unsaid(AT_FIRST, flash, SEEN_INSIDE);
    await page.goto(CALENDARS);
    await expect(row()).toBeVisible();
    await expect(row()).not.toContainText(NOT_OPEN);
  } finally {
    await c.remove();
  }
});

test("Confirm the share screen of a calendar Google is still opening has no public address and says its links show when it's ready", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("calendar-sharing"),
    "Calendar sharing is switched off in this run.",
  );
  const c = await openingCalendar(tag());
  const waiting = `${appName(await getChapterSettings(getDb()))} is still setting up this calendar in Google. Its links show here when it's ready.`;
  const sheet = page.getByRole("dialog", { name: `Share ${c.name} calendar` });
  const openShare = async () => {
    await page.goto(`${CALENDARS}/${c.id}`);
    await click(main(page).getByRole("button", { name: "Share", exact: true }));
    await expect(sheet).toBeVisible();
  };
  try {
    await signIn(context, SEEDED.admin);

    await c.since(3 * MINUTE);
    await openShare();
    await expect(sheet.getByText(waiting)).toBeVisible();
    await expect(sheet.getByText("Public URL to this calendar")).toHaveCount(0);
    await expect(sheet.getByText("Public address in iCal format")).toHaveCount(
      0,
    );
    await expect(sheet).not.toContainText("calendar.google.com");
    await shot(page, testInfo, "share-while-opening");

    await c.since(null);
    await openShare();
    await expect(sheet.getByText("Public URL to this calendar")).toBeVisible();
    await expect(sheet.getByText(waiting)).toHaveCount(0);
  } finally {
    await c.remove();
  }
});
