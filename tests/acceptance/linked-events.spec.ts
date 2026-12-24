import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { eventSignUps, events } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import * as eventActions from "../../server/actions/events.ts";
import { closeEvent, saveDecisions } from "../../server/actions/closing.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { execMemberId } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Linked events, screens: the "Linked events" section of the event form
// (/events/{id}/edit) and the event page's linked-event facts row with its sheet. The
// credit rules, the actions and the switch are in linked-events.test.ts. The switch has
// no pages of its own, and the second server (every switch off) has the events pages
// off too, so what only the linked-events switch hides is checked by the server tests.
//
// SHARED STATE: every test makes its own events (titles with their own tag) and
// members; the seeded executive board member only edits them.
//
// What the tests expect that the design gives no exact accessible name for:
// - the section is a heading "Linked events" on the edit form, with a button
//   "Add an event" that opens a combobox named "Search events" whose options are the
//   events' titles; choosing one adds it to the section's box;
// - each other part's row has an icon button named "Remove <title>"; this event's row
//   has none;
// - the event page's facts row is a button named for its words ("Part 2 of 3 linked
//   events"), opening a dialog named "Linked events" whose parts are links named by
//   their titles, with the labels "This event" and "Attended" inside the rows.

needsDatabase();

// The link actions don't exist yet, so they are read off the module instead of imported
// by name, which would stop the type check before the code is written.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { linkEvents } = eventActions as any as {
  linkEvents: (
    db: ReturnType<typeof getDb>,
    actor: { memberId: string },
    input: { eventIds: string[]; name: string },
  ) => Promise<{ ok: boolean }>;
};

const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);
const MIN = 60_000;
const MAIN = (page: Page) => page.getByRole("main");
const visible = (l: Locator) => l.filter({ visible: true }).first();

/** An event the executive board member organises, starting `from` minutes from now. */
async function makePart(title: string, from: number, minutes = 120) {
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${tag()}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const { timeZone } = await getChapterSettings(db);
  const wall = (m: number) =>
    formatChapterTime(
      new Date(Date.now() + m * MIN),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const made = await createEvent(db, actor, {
    title,
    starts: wall(from),
    ends: wall(from + minutes),
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title };
}

test("Confirm the event form's Linked events section starts with only the hint and Add an event, then lists both parts with this one fixed once another is added", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const here = await makePart(`Drive day one ${t}`, 60 * 24 * 10);
  const other = await makePart(`Drive day two ${t}`, 60 * 24 * 11);
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${here.id}/edit`);

  const section = MAIN(page).getByRole("heading", { name: "Linked events" });
  await expect(section).toBeVisible();
  await expect(
    MAIN(page).getByText(
      "Each part gives its own credit. A member gets every part's credit once they've attended every part that still exists. An excused part counts as attended.",
    ),
  ).toBeVisible();
  const add = MAIN(page).getByRole("button", { name: "Add an event" });
  await expect(add).toBeVisible();
  // A single part isn't a link yet: no box, and never a share field or total.
  // Case matters: the form's "Make a chat for this event" switch isn't this.
  await expect(MAIN(page).getByText(/This event/)).toHaveCount(0);
  await expect(MAIN(page).getByLabel(/share|percent/i)).toHaveCount(0);
  await expect(MAIN(page).getByText(/^Total/)).toHaveCount(0);

  await click(add);
  const search = page.getByRole("combobox", { name: "Search events" });
  await expect(search).toBeFocused();
  await page.keyboard.type(`Drive day two ${t}`);
  await click(
    visible(page.getByRole("option", { name: new RegExp(other.title) })),
  );
  if (isPhone(page)) {
    const done = page.getByRole("button", { name: "Done" });
    if (await done.isVisible()) await click(done);
  }

  await expect(MAIN(page).getByText(other.title)).toBeVisible();
  await expect(MAIN(page).getByText(/· This event/)).toBeVisible();
  await expect(
    MAIN(page).getByRole("button", { name: `Remove ${other.title}` }),
  ).toBeVisible();
  await expect(
    MAIN(page).getByRole("button", { name: `Remove ${here.title}` }),
  ).toHaveCount(0);
  await expect(MAIN(page).getByLabel(/share|percent/i)).toHaveCount(0);
  await expect(MAIN(page).getByText(/^Total/)).toHaveCount(0);
  await shot(page, testInfo, "linked-events-form-two-parts");

  await click(page.getByRole("button", { name: "Save changes" }));
  await expect
    .poll(async () => {
      const rows = await getDb()
        .select({ id: events.id, linkId: events.linkId })
        .from(events);
      const mine = rows.filter((r) => [here.id, other.id].includes(r.id));
      return (
        mine.length === 2 &&
        mine[0]!.linkId !== null &&
        mine[0]!.linkId === mine[1]!.linkId
      );
    })
    .toBe(true);
});

test("Confirm removing another part with its x takes it out of the set when the form is saved", async ({
  context,
  page,
}) => {
  const t = tag();
  const exec = await execMemberId();
  const [a, b, c] = [
    await makePart(`Set a ${t}`, 60 * 24 * 10),
    await makePart(`Set b ${t}`, 60 * 24 * 11),
    await makePart(`Set c ${t}`, 60 * 24 * 12),
  ] as const;
  const made = await linkEvents(
    getDb(),
    { memberId: exec },
    {
      eventIds: [a.id, b.id, c.id],
      name: `Set ${t}`,
    },
  );
  expect(made.ok).toBe(true);
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${a.id}/edit`);
  await expect(MAIN(page).getByText(b.title)).toBeVisible();
  await expect(MAIN(page).getByText(c.title)).toBeVisible();
  await click(MAIN(page).getByRole("button", { name: `Remove ${c.title}` }));
  await expect(MAIN(page).getByText(c.title)).toHaveCount(0);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect
    .poll(async () => {
      const [row] = await getDb()
        .select({ linkId: events.linkId })
        .from(events)
        .where(eq(events.id, c.id));
      return row!.linkId;
    })
    .toBeNull();
});

test("Confirm the event page says which part of the set it is, opens a sheet listing the parts, and marks the ones the member attended", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const exec = { memberId: await execMemberId() };
  const first = await makePart(`Phase one ${t}`, -600);
  const second = await makePart(`Phase two ${t}`, 60 * 24 * 2);
  const third = await makePart(`Phase three ${t}`, 60 * 24 * 3);
  const member = await makeMember({ lastName: `Linked${t}`, signIn: true });
  for (const p of [first, second, third]) {
    await db
      .insert(eventSignUps)
      .values({ eventId: p.id, memberId: member.id });
  }
  const made = await linkEvents(db, exec, {
    eventIds: [first.id, second.id, third.id],
    name: `Phases ${t}`,
  });
  expect(made.ok).toBe(true);
  // The member attended the first part, which has ended and been closed.
  const saved = await saveDecisions(db, exec, {
    eventId: first.id,
    decisions: [{ memberId: member.id, decision: "approved", drove: false }],
  });
  expect(saved.ok).toBe(true);
  expect((await closeEvent(db, exec, { eventId: first.id })).ok).toBe(true);

  const context = await browser.newContext();
  await signIn(context, member.email);
  const page = await context.newPage();
  await page.goto(`/events/${second.id}`);
  const facts = visible(
    MAIN(page).getByRole("button", { name: /Part 2 of 3 linked events/ }),
  );
  await expect(facts).toBeVisible();
  await expect(facts).toContainText("Credit comes after you attend all 3");
  await click(facts);

  const sheet = page.getByRole("dialog", { name: "Linked events" });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByText("Credit comes after you attend all 3."),
  ).toBeVisible();
  const row = (p: { title: string }) =>
    sheet.getByRole("link", { name: new RegExp(p.title) });
  await expect(row(first)).toContainText("Attended");
  await expect(row(second)).toContainText("This event");
  await expect(row(second)).not.toContainText("Attended");
  await expect(row(third)).not.toContainText("Attended");
  await expect(row(third)).not.toContainText("This event");
  await shot(page, testInfo, "linked-events-sheet");

  await click(row(third));
  await expect(page).toHaveURL(new RegExp(`/events/${third.id}$`));
  await expect(
    visible(
      MAIN(page).getByRole("button", { name: /Part 3 of 3 linked events/ }),
    ),
  ).toBeVisible();
  await context.close();
});

test("Confirm an event that isn't linked shows no linked event row on its page", async ({
  context,
  page,
}) => {
  const solo = await makePart(`Alone ${tag()}`, 60 * 24 * 5);
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${solo.id}`);
  await expect(
    MAIN(page).getByRole("heading", { name: solo.title }),
  ).toBeVisible();
  await expect(MAIN(page).getByText(/linked events?/i)).toHaveCount(0);
});
