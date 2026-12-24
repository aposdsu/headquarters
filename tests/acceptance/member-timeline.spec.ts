import type { Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  memberAccountTypes,
  positionHolders,
  positions,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import {
  LAST_TERM,
  THIS_TERM,
  makeAccountType,
  makeMember,
  makeOfficer,
  tag,
} from "./roster-helpers";

// The timeline box on a member's profile. The notes' rules and the feature
// switch are in member-timeline.test.ts.
//
// Every test makes its own members, account types and officers. The seeded
// chapter is on Pacific time, with Spring 2026 (from Jan 20) and Fall 2026
// (from Aug 24).

needsDatabase();

const ZONE = "America/Los_Angeles";

const timeline = (page: Page) =>
  page.getByRole("region", { name: "Timeline", exact: true });

async function openProfile(page: Page, id: string) {
  await page.goto(`/members/${id}`);
  await expect(timeline(page)).toBeVisible();
}

/** Each text appears in the timeline, after the one before it. */
async function expectInOrder(page: Page, texts: string[]) {
  const last = texts[texts.length - 1]!;
  await expect(timeline(page)).toContainText(last);
  const shown = await timeline(page).innerText();
  let from = 0;
  for (const text of texts) {
    const at = shown.indexOf(text, from);
    expect(at, `"${text}" in its place in:\n${shown}`).toBeGreaterThan(-1);
    from = at + text.length;
  }
}

/** A note added by the officer, through the same action the screen calls. */
async function seedNote(
  officerId: string,
  memberId: string,
  date: string,
  note: string,
) {
  const specifier = "../../server/actions/timeline.ts";
  const { addTimelineNote } = await import(specifier);
  const result = await addTimelineNote(
    getDb(),
    { memberId: officerId },
    { memberId, date, note },
  );
  expect(result.ok, JSON.stringify(result)).toBe(true);
}

/** A screenshot named after the test. */
const proof = (page: Page, testInfo: TestInfo) =>
  shot(page, testInfo, testInfo.title.replace(/\W+/g, "-").slice(0, 100));

test("Confirm a member's timeline shows when they joined and their status in each term, newest first, in the chapter's time zone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const earlier = await makeAccountType(`Earlier${t}`);
  const later = await makeAccountType(`Later${t}`);
  const member = await makeMember({ lastName: `Line${t}`, typeId: later.id });
  await getDb().insert(memberAccountTypes).values({
    memberId: member.id,
    termId: LAST_TERM,
    accountTypeId: earlier.id,
  });
  // 7 PM on January 24 in the chapter's zone, already January 25 in UTC.
  await getDb().$client.query(
    "update members set created_at = $2 where id = $1",
    [member.id, "2026-01-25T03:00:00Z"],
  );

  await signIn(context, SEEDED.plain);
  await openProfile(page, member.id);
  await expectInOrder(page, [
    "Fall 2026",
    later.name,
    "From Aug 24, 2026",
    "Spring 2026",
    earlier.name,
    "From Jan 20, 2026",
    "Joined the chapter",
    "Jan 24, 2026 · Spring 2026 PNM class",
  ]);
  await proof(page, testInfo);
});

test("Confirm the timeline lists each position a member held, with its group, under its term", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Held${t}`);
  const member = await makeMember({ lastName: `Posts${t}`, typeId: type.id });
  for (const [name, termId] of [
    [`Historian ${t}`, LAST_TERM],
    [`Webmaster ${t}`, THIS_TERM],
  ] as const) {
    const [position] = await getDb()
      .insert(positions)
      .values({ groupId: seedGroups.service.id, name })
      .returning({ id: positions.id });
    await getDb()
      .insert(positionHolders)
      .values({ positionId: position!.id, memberId: member.id, termId });
  }

  await signIn(context, SEEDED.plain);
  await openProfile(page, member.id);
  await expectInOrder(page, [
    "Fall 2026",
    `Webmaster ${t}`,
    seedGroups.service.name,
    type.name,
    "Spring 2026",
    `Historian ${t}`,
    seedGroups.service.name,
    "Joined the chapter",
  ]);
  await proof(page, testInfo);
});

test("Confirm an officer with Manage the roster adds a dated note that shows on the timeline as private, in a note box that shows all 4 of its lines", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Note${t}`,
  });
  const officer = await makeOfficer(`Writer${t}`);
  const note = `Moving to the evening section ${t}`;

  await signIn(context, officer.email);
  await openProfile(page, member.id);
  await click(timeline(page).getByRole("button", { name: "Add note" }));
  const dialog = page.getByRole("dialog", {
    name: "Add a note to Jordan's timeline",
  });
  await expect(dialog).toContainText(
    "Only officers who manage the roster see notes.",
  );
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  // The date starts on today, whether the field is typed or picked.
  const date = await dialog
    .getByLabel(/^Date\b/)
    .first()
    .evaluate((el) => (el as HTMLInputElement).value || el.textContent || "");
  const now = new Date();
  const today = formatChapterTime(now, ZONE, "MMM d");
  expect(
    date.includes(today) ||
      date.includes(formatChapterTime(now, ZONE, "yyyy-MM-dd")),
    `the Date field starts on today, not "${date}"`,
  ).toBe(true);
  const box = dialog.getByRole("textbox", { name: "Note" });
  // Every line shows, with nothing to scroll inside the box.
  await box.fill("One\nTwo\nThree\nFour");
  const heights = await box.evaluate(({ scrollHeight, clientHeight }) => ({
    scrollHeight,
    clientHeight,
  }));
  expect(
    heights.scrollHeight,
    `4 lines take ${heights.scrollHeight}px and the box shows ${heights.clientHeight}px`,
  ).toBeLessThanOrEqual(heights.clientHeight);
  await box.fill(note);
  await click(dialog.getByRole("button", { name: "Add note" }));

  await expect(page.getByText("Note added.")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expectInOrder(page, [note]);
  await expect(timeline(page)).toContainText(`${today} · Pat Writer${t}`);
  await expect(timeline(page).getByText("Private")).toBeVisible();
  await page.reload();
  await expect(timeline(page)).toContainText(note);

  // A date from years ago is typed into the field.
  const old = `Transferred in ${t}`;
  await click(timeline(page).getByRole("button", { name: "Add note" }));
  await dialog.getByLabel("Date", { exact: true }).fill("2019-03-12");
  await box.fill(old);
  await click(dialog.getByRole("button", { name: "Add note" }));
  await expect(dialog).toBeHidden();
  await expectInOrder(page, [note, old, "Mar 12"]);
  await proof(page, testInfo);
});

test("Confirm notes sit under their term by their date, newest first", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Dated${t}`);
  const member = await makeMember({ lastName: `Dates${t}`, typeId: type.id });
  const officer = await makeOfficer(`Dater${t}`);
  await seedNote(officer.id, member.id, "2026-03-03", `Spring note ${t}`);
  await seedNote(officer.id, member.id, "2026-09-02", `Older note ${t}`);
  await seedNote(officer.id, member.id, "2026-10-05", `Newer note ${t}`);

  await signIn(context, officer.email);
  await openProfile(page, member.id);
  await expectInOrder(page, [
    "Fall 2026",
    `Newer note ${t}`,
    "Oct 5",
    `Older note ${t}`,
    "Sep 2",
    type.name,
    "Spring 2026",
    `Spring note ${t}`,
    "Mar 3",
    "Joined the chapter",
  ]);
  await proof(page, testInfo);
});

test("Confirm members without Manage the roster see the timeline with no notes and no way to add one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const member = await makeMember({ lastName: `Hidden${t}`, signIn: true });
  const officer = await makeOfficer(`Keeper${t}`);
  const note = `Officers only ${t}`;
  await seedNote(officer.id, member.id, "2026-10-05", note);

  // Another member, then the member the note is about.
  for (const email of [SEEDED.plain, member.email]) {
    await context.clearCookies();
    await signIn(context, email);
    await openProfile(page, member.id);
    await expect(timeline(page)).toContainText("Joined the chapter");
    await expect(timeline(page).getByText("Private")).toHaveCount(0);
    await expect(
      timeline(page).getByRole("button", { name: "Add note" }),
    ).toHaveCount(0);
    // Never sent to the browser, not just hidden.
    expect(await page.content()).not.toContain(note);
  }
  await proof(page, testInfo);
});

test("Confirm an officer deletes their own note, and nobody else is offered to", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Gone${t}`,
  });
  const author = await makeOfficer(`Author${t}`);
  const other = await makeOfficer(`Other${t}`);
  const note = `Written by mistake ${t}`;
  await seedNote(author.id, member.id, "2026-10-05", note);
  const deleteButton = () =>
    timeline(page).getByRole("button", { name: "Delete note" });

  for (const email of [other.email, SEEDED.admin]) {
    await context.clearCookies();
    await signIn(context, email);
    await openProfile(page, member.id);
    await expect(timeline(page)).toContainText(note);
    await expect(deleteButton()).toHaveCount(0);
  }

  await context.clearCookies();
  await signIn(context, author.email);
  await openProfile(page, member.id);
  await click(deleteButton());
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(dialog).toContainText("Delete this note?");
  await expect(dialog).toContainText(
    "It comes off Jordan's timeline for everyone. The audit log keeps a record that you deleted it.",
  );
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await click(dialog.getByRole("button", { name: "Delete note" }));

  await expect(page.getByText("Note deleted.")).toBeVisible();
  await expect(timeline(page)).not.toContainText(note);
  await page.reload();
  await expect(timeline(page)).toContainText("Joined the chapter");
  await expect(timeline(page)).not.toContainText(note);
  await proof(page, testInfo);
});

test("Confirm a long timeline shows its newest 12 entries and a way to see the earlier ones", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const member = await makeMember({ lastName: `Long${t}` });
  const officer = await makeOfficer(`Busy${t}`);
  // 13 notes and joining make 14 entries.
  for (let day = 1; day <= 13; day++) {
    const dd = String(day).padStart(2, "0");
    await seedNote(officer.id, member.id, `2026-10-${dd}`, `Entry ${dd} ${t}`);
  }

  await signIn(context, officer.email);
  await openProfile(page, member.id);
  await expect(timeline(page)).toContainText(`Entry 13 ${t}`);
  await expect(timeline(page)).toContainText(`Entry 02 ${t}`);
  await expect(timeline(page)).not.toContainText(`Entry 01 ${t}`);
  await click(control(timeline(page), "Show earlier entries"));
  await expect(timeline(page)).toContainText(`Entry 01 ${t}`);
  await expect(timeline(page)).toContainText("Joined the chapter");
  await proof(page, testInfo);
});
