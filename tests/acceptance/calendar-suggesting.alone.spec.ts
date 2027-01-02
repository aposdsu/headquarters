// Who can suggest on each calendar, or suggesting off. Suggesting is one
// chapter-wide setting (`suggestingEvents`), so this spec runs alone and puts
// the setting back. Each test makes its own calendars, account type and members.
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendarEditors,
  calendarSuggesters,
  calendars,
  chapterSettings,
  events,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { tag } from "./closing-helpers";
import { execMemberId } from "./events-helpers";
import { makeAccountType, makeMember } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const CALENDARS = "/settings/chapter/calendars";
const DAY = 24 * 60 * 60_000;
const visible = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

/** Sets suggesting on or off for one test; returns how to put it back. */
async function suggesting(on: boolean) {
  const db = getDb();
  const [before] = await db
    .select()
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "suggestingEvents"));
  const put = async (value: string | null) => {
    if (value === null) {
      await db
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, "suggestingEvents"));
      return;
    }
    await db
      .insert(chapterSettings)
      .values({ name: "suggestingEvents", value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  };
  await put(on ? "true" : "false");
  return () => put(before?.value ?? null);
}

/** Declines every suggestion other specs left waiting, so switching suggesting off happens at once. */
async function declineWaiting() {
  await getDb()
    .update(events)
    .set({ suggestionState: "declined" })
    .where(eq(events.suggestionState, "waiting"));
}

async function world(t: string) {
  const db = getDb();
  const [service, fellowship] = await db
    .insert(calendars)
    .values([
      { name: `Service ${t}`, color: "blue" },
      { name: `Fellowship ${t}`, color: "green" },
    ])
    .returning();
  const type = await makeAccountType(`Suggesters ${t}`);
  const suggester = await makeMember({
    lastName: `Suggest${t}`,
    signIn: true,
    typeId: type.id,
  });
  const serviceEditor = await makeMember({
    lastName: `ServiceEd${t}`,
    signIn: true,
  });
  const fellowshipEditor = await makeMember({
    lastName: `FellowEd${t}`,
    signIn: true,
  });
  await db.insert(calendarEditors).values([
    { calendarId: service!.id, memberId: serviceEditor.id },
    { calendarId: fellowship!.id, memberId: fellowshipEditor.id },
  ]);
  return {
    service: service!,
    fellowship: fellowship!,
    type,
    suggester,
    serviceEditor,
    fellowshipEditor,
  };
}

const letSuggest = (calendarId: string, accountTypeId: string) =>
  getDb().insert(calendarSuggesters).values({ calendarId, accountTypeId });

async function as(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  await signIn(context, email);
  return context.newPage();
}

/** A waiting suggestion on a calendar, made the way the form makes it. */
async function suggestion(memberId: string, calendarId: string, title: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Suggested ${tag()}`, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  const day = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
  const made = await createEvent(
    getDb(),
    { memberId },
    {
      title,
      starts: `${day}T12:00`,
      ends: `${day}T14:00`,
      calendarId,
      attendCredit: [{ requirementId: r.data.id as string, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

test("Confirm a new chapter has suggesting off, so a member with no edit access has no way to suggest on New event", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(false);
  try {
    const w = await world(tag());
    await letSuggest(w.service.id, w.type.id);
    const page = await as(browser, w.suggester.email);
    await page.goto("/events");
    await expect(page).toHaveURL(/\/events\?view=/);
    await expect(control(page, "New event")).toHaveCount(0);
    await page.goto("/events/new");
    await expect(
      page.getByRole("button", { name: "Submit for approval" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "suggesting-starts-off");
  } finally {
    await restore();
  }
});

test("Confirm turning on Suggesting events says to choose who can suggest on each calendar, and turning it off says it's off", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(false);
  try {
    const page = await as(browser, SEEDED.admin);
    await page.goto(CALENDARS);
    const box = page.getByRole("switch", {
      name: "Members can suggest events",
    });
    await expect(box).not.toBeChecked();
    await click(box);
    await expect(
      visible(
        page,
        "Suggesting is on. Choose who can suggest on each calendar.",
      ),
    ).toBeVisible();
    await expect(box).toBeChecked();
    await shot(page, testInfo, "suggesting-on");
    await page.reload();
    await expect(
      page.getByRole("switch", { name: "Members can suggest events" }),
    ).toBeChecked();
    await declineWaiting();
    await click(
      page.getByRole("switch", { name: "Members can suggest events" }),
    );
    await expect(visible(page, "Suggesting is off.")).toBeVisible();
  } finally {
    await restore();
  }
});

test("Confirm turning suggesting off while suggestions wait asks Turn off suggesting? first", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(true);
  try {
    const w = await world(tag());
    await letSuggest(w.service.id, w.type.id);
    const title = `Waiting ${tag()}`;
    await suggestion(w.suggester.id, w.service.id, title);
    const page = await as(browser, SEEDED.admin);
    await page.goto(CALENDARS);
    await click(
      page.getByRole("switch", { name: "Members can suggest events" }),
    );
    const dialog = page.getByRole("dialog", { name: "Turn off suggesting?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(title)).toBeVisible();
    await shot(page, testInfo, "turn-off-suggesting-asks");
    await click(dialog.getByRole("button", { name: "Turn off suggesting" }));
    await expect(visible(page, "Suggesting is off.")).toBeVisible();
  } finally {
    await restore();
  }
});

test("Confirm each calendar's Who can suggest starts empty, and an account type can be added and removed with Undo", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(true);
  try {
    const t = tag();
    const w = await world(t);
    const page = await as(browser, SEEDED.admin);
    await page.goto(`${CALENDARS}/${w.service.id}`);
    const box = page.getByRole("region", { name: "Who can suggest" });
    await expect(
      box.getByText(
        `Nobody can suggest events on ${w.service.name}. Only its editors add events.`,
      ),
    ).toBeVisible();

    await click(
      page
        .getByRole("button", { name: "Add who can suggest" })
        .filter({ visible: true })
        .first(),
    );
    const dialog = page.getByRole("dialog", { name: "Add who can suggest" });
    await dialog.getByText(w.type.name).first().click();
    await click(dialog.getByRole("button", { name: "Add 1" }));
    await expect(
      visible(page, `1 added. They can suggest events on ${w.service.name}.`),
    ).toBeVisible();
    await expect(box.getByText(w.type.name)).toBeVisible();
    await shot(page, testInfo, "who-can-suggest-added");

    await click(box.getByRole("button", { name: `Remove ${w.type.name}` }));
    await expect(visible(page, "Removed.")).toBeVisible();
    await expect(
      box.getByText(`Nobody can suggest events on ${w.service.name}.`, {
        exact: false,
      }),
    ).toBeVisible();
    await click(page.getByRole("button", { name: "Undo" }).first());
    await expect(box.getByText(w.type.name)).toBeVisible();
  } finally {
    await restore();
  }
});

test("Confirm New event offers a member only the calendars they can suggest on, and they submit for approval", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(true);
  try {
    const t = tag();
    const w = await world(t);
    await letSuggest(w.service.id, w.type.id);
    const page = await as(browser, w.suggester.email);
    await page.goto("/events");
    await click(control(page, "New event").first());
    await expect(
      visible(
        page,
        "An officer approves new events before they go on the calendar.",
      ),
    ).toBeVisible();
    const picker = page.getByLabel("Calendar", { exact: true });
    await click(picker);
    await expect(
      page.getByRole("option", { name: w.service.name }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("option", { name: w.fellowship.name }),
    ).toHaveCount(0);
    await shot(page, testInfo, "only-suggestable-calendars");
    await page.getByRole("option", { name: w.service.name }).click();
    await page.getByLabel("Title").fill(`Clean-up ${t}`);
    await expect(
      page.getByRole("button", { name: "Submit for approval" }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create event" }),
    ).toHaveCount(0);
  } finally {
    await restore();
  }
});

test("Confirm only the calendar's own editors can approve a suggestion on it", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(true);
  try {
    const t = tag();
    const w = await world(t);
    await letSuggest(w.service.id, w.type.id);
    const title = `Park day ${t}`;
    await suggestion(w.suggester.id, w.service.id, title);

    const mine = await as(browser, w.serviceEditor.email);
    await mine.goto("/approvals");
    await expect(visible(mine, title)).toBeVisible();
    await shot(mine, testInfo, "service-editor-sees-suggestion");

    const other = await as(browser, w.fellowshipEditor.email);
    const answer = await other.goto("/approvals");
    if (answer?.status() !== 404) {
      await expect(other.getByText(title)).toHaveCount(0);
    }
  } finally {
    await restore();
  }
});

test("Confirm with suggesting off, waiting suggestions stay in Approvals with a note and no new ones can be made", async ({
  browser,
}, testInfo) => {
  const restore = await suggesting(true);
  try {
    const t = tag();
    const w = await world(t);
    await letSuggest(w.service.id, w.type.id);
    const title = `Still waiting ${t}`;
    await suggestion(w.suggester.id, w.service.id, title);
    await suggesting(false);

    const editor = await as(browser, w.serviceEditor.email);
    await editor.goto("/approvals");
    await expect(visible(editor, title)).toBeVisible();
    await expect(
      visible(
        editor,
        "Suggesting is turned off, so no new ones come in. You can still approve or decline these.",
      ),
    ).toBeVisible();
    await shot(editor, testInfo, "suggesting-off-note");

    const member = await as(browser, w.suggester.email);
    await member.goto("/events");
    await expect(control(member, "New event")).toHaveCount(0);
  } finally {
    await restore();
  }
});
