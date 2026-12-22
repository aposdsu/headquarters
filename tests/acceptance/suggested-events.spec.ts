// Suggested events, screens: suggesting from the event form, approving from the
// Closing queue and declining with a reason. What a suggestion is hidden from,
// and who may do what, is in suggested-events.test.ts.
//
// Every test makes its own members, requirement and event, tagged, so parallel
// tests never share anything. Someone who can edit every calendar also sees
// other tests' suggestions, so a test finds its own by tag and never counts.
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { officer, tag } from "./closing-helpers";
import { execMemberId } from "./events-helpers";
import { click, control, needsDatabase, shot } from "./shell-helpers";
import { expectInfoButton } from "./tooltip-helpers";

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
  const suggester = await officer(`Suggest${t}`, "suggest-events");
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

/** A suggestion made through the action, `days` from now (negative: ended). */
async function suggestion(
  memberId: string,
  title: string,
  t: string,
  days = 3,
) {
  const db = getDb();
  const { timeZone } = await getChapterSettings(db);
  const wall = (ms: number) =>
    formatChapterTime(
      new Date(Date.now() + ms),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const made = await createEvent(
    db,
    { memberId },
    {
      title,
      starts: wall(days * DAY),
      ends: wall(days * DAY + 60 * 60_000),
      attendCredit: [
        { requirementId: (await requirement(t)).id, credit: "1h" },
      ],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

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
    visible(page, "It isn't on the calendar yet, and nobody can sign up."),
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
  const { suggester } = await people(t);
  const title = `Board games ${t}`;
  await suggestion(suggester.id, title, t);
  const page = await as(browser, suggester.email);

  await page.goto("/events?view=list");
  await expect(main(page).getByText(title).first()).toBeVisible();
  await expect(visible(page, "Waiting for approval")).toBeVisible();
  await shot(page, testInfo, "waiting-label");
  await expectInfoButton(page, testInfo, {
    button: button(page, "About Waiting for approval"),
    text: "An officer hasn't approved it yet, so only you and officers can see it.",
    shotName: "waiting-tooltip",
    outside: page.getByRole("heading", { level: 1 }).first(),
  });
});

test("Confirm an officer approves a suggestion from the Closing queue's Waiting for approval box", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const { suggester, editor, member } = await people(t);
  const title = `Trivia ${t}`;
  const id = await suggestion(suggester.id, title, t);
  // One whose date has passed isn't offered.
  const goneTitle = `Gone by ${t}`;
  const gone = await suggestion(suggester.id, goneTitle, `${t}g`, -3);
  const page = await as(browser, editor.email);

  await page.goto("/closing-queue");
  await expect(
    page.getByRole("heading", { name: "Waiting for approval" }),
  ).toBeVisible();
  const row = main(page).getByRole("link", { name: new RegExp(title) });
  await expect(row).toContainText(`Suggested by Pat Suggest${t}`);
  await expect(main(page).getByText(goneTitle)).toHaveCount(0);
  await shot(page, testInfo, "waiting-box");
  await click(row);
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
  await expect(visible(page, "suggested this event on")).toBeVisible();
  await click(button(page, "Approve"));
  await expect(visible(page, "Approved. It's on the calendar.")).toBeVisible();
  expect(await stateOf(id)).toBeNull();

  const other = await as(browser, member.email);
  await other.goto(`/events/${id}`);
  await expect(button(other, "Sign up")).toBeVisible();

  await page.goto(`/events/${gone}`);
  await expect(visible(page, "This event's date has passed.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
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

  await theirs.goto("/events?view=list");
  await expect(visible(theirs, "Declined")).toBeVisible();
});
