// Suggested events, screens: suggesting from the event form, approving from the
// Approvals page and declining with a reason. What a suggestion is hidden from,
// and who may do what, is in suggested-events.test.ts.
//
// Every test makes its own members, requirement and event, tagged, so parallel
// tests never share anything. Someone who can edit every calendar also sees
// other tests' suggestions, so a test finds its own by tag and never counts.
import type { Browser, Page } from "@playwright/test";
import { asc, eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendarEditors,
  calendars,
  eventCredits,
  events,
  members,
  notifications,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { officer, tag } from "./closing-helpers";
import { execMemberId } from "./events-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { letMemberSuggest, makeSuggester } from "./suggester-helpers";
import { expectInfoButton, expectShown } from "./tooltip-helpers";

needsDatabase();

const DAY = 24 * 60 * 60_000;
const main = (page: Page) => page.getByRole("main");
const visible = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();
const button = (page: Page, name: string | RegExp) =>
  page
    .getByRole("button", { name, exact: typeof name === "string" })
    .filter({ visible: true })
    .first();

async function as(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  await signIn(context, email);
  return context.newPage();
}

async function people(t: string) {
  const suggester = await makeSuggester(`Suggest${t}`);
  const editor = await officer(`Approve${t}`, "edit-all-calendars");
  const member = await officer(`Member${t}`);
  return { suggester, editor, member };
}

async function requirement(t: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Suggested ${t}`, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { id: r.data.id as string, name: `Suggested ${t}` };
}

/**
 * The chapter's date three days from now. Events made to be listed go at set
 * daytime hours on it: one timed from the present moment crosses midnight when
 * the suite runs late in the evening, and List then draws it on both days.
 * Read once, so an event and the month opened for it always agree.
 */
let ahead: Promise<string> | undefined;
const dayAhead = () =>
  (ahead ??= getChapterSettings(getDb()).then(({ timeZone }) =>
    formatChapterTime(new Date(Date.now() + 3 * DAY), timeZone, "yyyy-MM-dd"),
  ));

/** A suggestion made through the action, noon to 2 PM three days from now. */
async function suggestion(
  memberId: string,
  title: string,
  t: string,
  repeat?: { every: number; unit: "week"; ends: { after: number } },
) {
  const day = await dayAhead();
  const { id: requirementId } = await requirement(t);
  // The requirement made a calendar, so let them suggest on it too.
  await letMemberSuggest(memberId);
  const made = await createEvent(
    getDb(),
    { memberId },
    {
      title,
      starts: `${day}T12:00`,
      ends: `${day}T14:00`,
      repeat,
      attendCredit: [{ requirementId, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

/**
 * Puts a date in the past, straight into the row: someone who may only suggest
 * can't save one there, and the server's clock can't be moved.
 */
const passed = (id: string, daysAgo = 3) =>
  getDb()
    .update(events)
    .set({
      startsAt: new Date(Date.now() - daysAgo * DAY),
      endsAt: new Date(Date.now() - daysAgo * DAY + 60 * 60_000),
    })
    .where(eq(events.id, id));

/** Events' List on the month of the suggestions made here. */
const listUrl = async () => `/events?view=list&date=${await dayAhead()}`;

const stateOf = async (id: string) =>
  (
    await getDb()
      .select({ state: events.suggestionState })
      .from(events)
      .where(eq(events.id, id))
  )[0]!.state;

test("Confirm a member who may only suggest submits an event from the form, sees it waiting, and another member can't open it", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, member } = await people(t);
  const needed = await requirement(t);
  // The requirement made a calendar, so let them suggest on it too.
  await letMemberSuggest(suggester.id);
  const title = `Movie night ${t}`;
  const page = await as(browser, suggester.email);

  await page.goto("/events");
  await expect(page).toHaveURL(/\/events\?view=/);
  await click(control(page, "New event").first());
  await expect(
    visible(
      page,
      "An officer approves new events before they go on the calendar.",
    ),
  ).toBeVisible();
  await expect(
    visible(
      page,
      "Until then, only you and the officers who approve events can see it.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Create event" })).toHaveCount(
    0,
  );

  await page.getByLabel("Title").fill(title);
  const credit = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  const pick = credit.getByLabel("Requirement").first();
  if (await pick.evaluate((el) => el.tagName === "SELECT")) {
    await pick.selectOption({ label: needed.name });
  } else {
    await click(pick);
    await page.getByRole("option", { name: needed.name }).first().click();
  }
  await credit.getByLabel("Credit", { exact: true }).first().fill("1h");
  await click(button(page, "Submit for approval"));

  await expect(visible(page, "Submitted for approval.")).toBeVisible();
  await expect(
    visible(page, "Not on the calendar yet. Sign-ups aren't open."),
  ).toBeVisible();
  await expect(visible(page, "Waiting for approval")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  await shot(page, testInfo, "suggested-and-waiting");

  const other = await as(browser, member.email);
  const answer = await other.goto(new URL(page.url()).pathname);
  expect(answer!.status()).toBe(404);
  // Without the permission there is no way into the form.
  await other.goto("/events");
  await expect(other).toHaveURL(/\/events\?view=/);
  await expect(control(other, "New event")).toHaveCount(0);
});

test("Confirm the suggester's event list marks it Waiting for approval and says why", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, editor } = await people(t);
  const title = `Board games ${t}`;
  await suggestion(suggester.id, title, t);
  const page = await as(browser, suggester.email);

  await page.goto(await listUrl());
  await expect(main(page).getByText(title).first()).toBeVisible();
  await expect(visible(page, "Waiting for approval")).toBeVisible();
  await shot(page, testInfo, "waiting-label");
  await expectInfoButton(page, testInfo, {
    button: button(page, "About Waiting for approval"),
    text: "Waiting for approval. Only you and officers can see it.",
    shotName: "waiting-tooltip",
    outside: page.getByRole("heading", { level: 1 }).first(),
  });

  const officers = await as(browser, editor.email);
  await officers.goto(await listUrl());
  // Other tests' suggestions are on an officer's list too.
  const row = main(officers).getByRole("listitem").filter({ hasText: title });
  await click(row.getByRole("button", { name: "About Waiting for approval" }));
  await expectShown(
    officers,
    "It isn't on the calendar yet. Only officers and whoever suggested it can see it.",
  );
});

test("Confirm an officer approves a suggestion from the Approvals page", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, editor, member } = await people(t);
  const title = `Trivia ${t}`;
  const id = await suggestion(suggester.id, title, t);
  // One whose date has passed isn't in the box.
  const goneTitle = `Gone by ${t}`;
  const gone = await suggestion(suggester.id, goneTitle, `${t}g`);
  await passed(gone);
  const page = await as(browser, editor.email);

  await page.goto("/approvals");
  const row = main(page).getByRole("link", { name: new RegExp(title) });
  await expect(row).toContainText(`Suggested by Pat Suggest${t}`);
  await expect(main(page).getByText(goneTitle)).toHaveCount(0);
  await shot(page, testInfo, "waiting-box");
  await click(row);
  // Phones open the event page; tablet and desktop open it in a panel beside
  // the list, with Approve and Decline… in its footer.
  await expect(page).toHaveURL(
    isPhone(page)
      ? new RegExp(`/events/${id}$`)
      : new RegExp(`/approvals\\?(.*&)?open=suggested-events(:|%3A)${id}`),
  );
  await expect(visible(page, "suggested this event on")).toBeVisible();
  await expect(visible(page, "until you approve it.")).toBeVisible();
  await click(button(page, "Approve"));
  await expect(visible(page, "Approved. It's on the calendar.")).toBeVisible();
  expect(await stateOf(id)).toBeNull();

  const other = await as(browser, member.email);
  await other.goto(`/events/${id}`);
  await expect(button(other, "Sign up")).toBeVisible();

  // Its suggester is told why, and can't save it until the date moves.
  const theirs = await as(browser, suggester.email);
  await theirs.goto(`/events/${gone}`);
  await expect(
    visible(theirs, "This event's date has passed, so it can't be approved."),
  ).toBeVisible();
  await expect(visible(theirs, "Change the date, or delete it.")).toBeVisible();
  await theirs.goto(`/events/${gone}/edit`);
  await theirs.getByLabel("Title").fill(`${goneTitle} again`);
  await click(button(theirs, "Save changes"));
  const refusal = theirs.getByText(
    "Choose a later date or time. An officer can't approve an event that's already over.",
    { exact: true },
  );
  await expect(refusal).toBeVisible();
  await expect(theirs.getByLabel("Title")).toHaveValue(`${goneTitle} again`);
  // Under the whole time line, with the error border on the end date.
  const startDate = theirs.getByRole("button", { name: /^Start date/ });
  const endDate = theirs.getByRole("button", { name: /^End date/ });
  const under = (await refusal.boundingBox())!.y;
  for (const field of [startDate, endDate]) {
    const box = (await field.boundingBox())!;
    expect(under).toBeGreaterThanOrEqual(box.y + box.height - 1);
  }
  const border = (field: typeof endDate) =>
    field.evaluate((el) => getComputedStyle(el).borderTopColor);
  expect(await border(endDate)).not.toBe(await border(startDate));
  await shot(theirs, testInfo, "over-and-refused");

  await page.goto(`/events/${gone}`);
  await expect(visible(page, "This event's date has passed.")).toBeVisible();
  await expect(
    visible(page, "only officers who approve events can see it."),
  ).toBeVisible();
  await expect(page.getByText("until you approve it")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  // It can still be declined, so the suggester hears something.
  await click(button(page, /^Decline/));
  const dialog = page.getByRole("dialog", { name: `Decline ${goneTitle}?` });
  await click(dialog.getByRole("button", { name: "Decline", exact: true }));
  await expect(dialog).toBeHidden();
  expect(await stateOf(gone)).toBe("declined");
});

test("Confirm an officer declines a suggestion with a reason, and the suggester sees who and why", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, editor } = await people(t);
  const title = `Karaoke ${t}`;
  const id = await suggestion(suggester.id, title, t);
  const reason = `We already have a social that night (${t}).`;
  const page = await as(browser, editor.email);

  await page.goto(`/events/${id}`);
  await click(button(page, /^Decline/));
  const dialog = page.getByRole("dialog", { name: `Decline ${title}?` });
  await expect(dialog.getByText("This declines every date")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await shot(page, testInfo, "decline-dialog");
  await click(dialog.getByRole("button", { name: "Decline", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(
    visible(page, `Declined. Pat Suggest${t} was told.`),
  ).toBeVisible();
  expect(await stateOf(id)).toBe("declined");

  const theirs = await as(browser, suggester.email);
  await theirs.goto(`/events/${id}`);
  await expect(visible(theirs, "declined this event on")).toBeVisible();
  await expect(visible(theirs, reason)).toBeVisible();
  await expect(
    visible(theirs, "Edit it and submit it again, or delete it."),
  ).toBeVisible();
  await shot(theirs, testInfo, "declined-for-suggester");
  await theirs.goto(`/events/${id}/edit`);
  await expect(button(theirs, "Submit for approval")).toBeVisible();

  await theirs.goto(await listUrl());
  await expect(visible(theirs, "Declined")).toBeVisible();

  // One whose suggester HQ no longer has: deleting a member empties this.
  const orphanTitle = `Left behind ${t}`;
  const orphan = await suggestion(suggester.id, orphanTitle, `${t}o`);
  await getDb()
    .update(events)
    .set({ suggestedByMemberId: null })
    .where(eq(events.id, orphan));
  await page.goto("/approvals");
  const row = main(page).getByRole("link", { name: new RegExp(orphanTitle) });
  await expect(row).toContainText("Suggested by A former member");
  await click(row);
  await expect(
    visible(page, "A former member suggested this event on"),
  ).toBeVisible();
  // The status line is the desktop's; narrower screens have the flash alone.
  if (!isPhone(page)) {
    await expect(visible(page, "Suggested by A former member")).toBeVisible();
  }
  await click(button(page, /^Decline/));
  const bare = page.getByRole("dialog", { name: `Decline ${orphanTitle}?` });
  await expect(
    bare.getByText("The event stays off the calendar.", { exact: true }),
  ).toBeVisible();
  await expect(bare.getByText("It's kept with the event.")).toBeVisible();
  await expect(bare.getByText("is notified")).toHaveCount(0);
  await click(bare.getByRole("button", { name: "Decline", exact: true }));
  await expect(bare).toBeHidden();
  await expect(page.getByText("Declined.", { exact: true })).toBeVisible();
  expect(await stateOf(orphan)).toBe("declined");

  // Someone who has left the chapter keeps their name, but nothing reaches
  // them, on a single suggestion or a repeating one.
  const left = [
    {
      title: `Moved away ${t}`,
      tag: `${t}m`,
      line: "The event stays off the calendar.",
    },
    {
      title: `Moved away weekly ${t}`,
      tag: `${t}w`,
      line: "This declines every date still waiting. The event stays off the calendar.",
      repeat: {
        every: 1,
        unit: "week" as const,
        ends: { after: 2 },
      },
    },
  ];
  const made: ((typeof left)[number] & { id: string })[] = [];
  for (const one of left) {
    made.push({
      ...one,
      id: await suggestion(suggester.id, one.title, one.tag, one.repeat),
    });
  }
  await getDb()
    .update(members)
    .set({ removedAt: new Date() })
    .where(eq(members.id, suggester.id));
  const theirNotifications = async () =>
    (
      await getDb()
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.memberId, suggester.id))
    ).length;
  const before = await theirNotifications();
  for (const one of made) {
    await page.goto(`/events/${one.id}`);
    await expect(
      visible(page, `Pat Suggest${t} suggested this event on`),
    ).toBeVisible();
    await click(button(page, /^Decline/));
    const quiet = page.getByRole("dialog", { name: `Decline ${one.title}?` });
    await expect(quiet.getByText(one.line, { exact: true })).toBeVisible();
    await expect(quiet.getByText("It's kept with the event.")).toBeVisible();
    await expect(quiet.getByText("is notified")).toHaveCount(0);
    await click(quiet.getByRole("button", { name: "Decline", exact: true }));
    await expect(quiet).toBeHidden();
    await expect(page.getByText("Declined.", { exact: true })).toBeVisible();
    expect(await stateOf(one.id)).toBe("declined");
  }
  expect(await theirNotifications()).toBe(before);
});

test("Confirm the link to a repeating suggestion opens the next date waiting once the first has passed", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, editor } = await people(t);
  const id = await suggestion(suggester.id, `Study hall ${t}`, t, {
    every: 1,
    unit: "week",
    ends: { after: 3 },
  });
  const [{ seriesId }] = await getDb()
    .select({ seriesId: events.seriesId })
    .from(events)
    .where(eq(events.id, id));
  const [first, second, third] = (
    await getDb()
      .select({ id: events.id })
      .from(events)
      .where(eq(events.seriesId, seriesId!))
      .orderBy(asc(events.startsAt))
  ).map((e) => e.id);
  const page = await as(browser, editor.email);
  const opened = (date: string) =>
    new RegExp(`/events/${date}(\\?suggestion=next)?$`);
  const approve = page.getByRole("button", { name: "Approve", exact: true });

  await page.goto(`/events/${first}?suggestion=next`);
  await expect(button(page, "Approve")).toBeVisible();
  await expect(page).toHaveURL(opened(first!));

  await passed(first!);
  await page.goto(`/events/${first}?suggestion=next`);
  await expect(page).toHaveURL(new RegExp(`/events/${second}$`));
  await expect(button(page, "Approve")).toBeVisible();
  await shot(page, testInfo, "next-date-waiting");
  const declining = async (officerPage: Page) => {
    await click(button(officerPage, /^Decline/));
    return officerPage.getByRole("dialog", {
      name: `Decline Study hall ${t}?`,
    });
  };
  const usual = `\\s*Pat Suggest${t} is notified`;
  const dialog = await declining(page);
  await expect(dialog).toContainText(
    new RegExp(`This declines every date still waiting\\.${usual}`),
  );
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();

  // An editor of the series' calendar alone, with the last date moved to
  // another calendar, is told that one keeps waiting.
  const partial = await officer(`Partial${t}`);
  const [{ calendarId }] = await getDb()
    .select({ calendarId: calendars.id })
    .from(eventCredits)
    .innerJoin(
      calendars,
      eq(calendars.requirementId, eventCredits.requirementId),
    )
    .where(eq(eventCredits.eventId, first!));
  await getDb()
    .insert(calendarEditors)
    .values({ calendarId, memberId: partial.id });
  const elsewhere = await requirement(`${t}e`);
  const [other] = await getDb()
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.requirementId, elsewhere.id));
  await getDb()
    .update(events)
    .set({ calendarId: other!.id })
    .where(eq(events.id, third!));
  const theirs = await as(browser, partial.email);
  await theirs.goto(`/events/${second}`);
  await expect(await declining(theirs)).toContainText(
    new RegExp(
      `This declines every date still waiting on calendars you can edit\\.${usual}`,
    ),
  );

  // The passed date isn't one of those that go on the calendar.
  await click(button(page, "Approve"));
  await expect(
    visible(page, "Approved. 2 dates are on the calendar."),
  ).toBeVisible();

  // The event's own address stays where it says.
  await page.goto(`/events/${first}`);
  await expect(visible(page, "This event's date has passed.")).toBeVisible();
  await expect(button(page, /^Decline/)).toBeVisible();
  await expect(approve).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/events/${first}$`));

  // With no later date still waiting, the link stays on the one it names.
  await page.goto(`/events/${first}?suggestion=next`);
  await expect(visible(page, "This event's date has passed.")).toBeVisible();
  await expect(page).toHaveURL(opened(first!));
});

test("Confirm on a phone-width screen a long place in the events list wraps under the time, which stays on one line", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { member } = await people(t);
  const title = `Food bank ${t}`;
  const place = `The community food bank warehouse behind the north parking structure, 3000 North Mission Bay Drive, San Diego ${t}`;
  const day = await dayAhead();
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      title,
      starts: `${day}T15:00`,
      ends: `${day}T16:00`,
      locations: [{ text: place }],
      attendCredit: [
        { requirementId: (await requirement(t)).id, credit: "1h" },
      ],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));

  const page = await as(browser, member.email);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/events?view=list&date=${day}`);
  const row = main(page).getByRole("link", { name: new RegExp(title) });
  await expect(row).toBeVisible();

  // Where each line of a piece of the row's visible text sits.
  const linesOf = (text: string) =>
    row.evaluate((el, wanted) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node.nodeValue ?? "").indexOf(wanted);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (!rects.length) continue;
        // One entry per line of text, at its leftmost point.
        const lines = new Map<number, number>();
        for (const r of rects) {
          const top = Math.round(r.top);
          lines.set(top, Math.min(r.left, lines.get(top) ?? r.left));
        }
        return [...lines].map(([top, left]) => ({ top, left }));
      }
      return [];
    }, text);

  const heading = await linesOf(title);
  const time = await linesOf("3:00 PM");
  const where = await linesOf(place);
  expect(time).toHaveLength(1);
  expect(where.length).toBeGreaterThan(1);
  // The time and the place's later lines start where the title does.
  const edge = heading[0]!.left;
  expect(Math.abs(time[0]!.left - edge)).toBeLessThan(2);
  for (const line of where.slice(1)) {
    expect(Math.abs(line.left - edge)).toBeLessThan(2);
  }
  await shot(page, testInfo, "long-place-on-a-phone");
});
