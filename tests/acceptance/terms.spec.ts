import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { addDays, shortDate, termRange } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { makeMember, tag } from "./roster-helpers";
import { seededTerms } from "./seeded-terms-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { enlarge } from "./large-text-helpers";
import {
  expectAddOnHeadingLine,
  expectAddUnderBox,
  expectBoxTitledOnce,
} from "./settings-box-helpers";
import { whileChangingPermissions } from "./two-step-reset-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Terms, screens. Making a term current, saving a new last day and the permission
// rules are in terms.test.ts (Vitest): every spec shares one seeded
// database, and other specs rely on Fall 2026 staying the current term. So
// the browser tests here never save a change to a seeded term; a term a test
// creates is deleted again at the end of the same test.
//
// Assumed: the dates are native date inputs (filled as YYYY-MM-DD), labelled
// "First day" and "Last day"; the confirmations are a dialog (or alert
// dialog) with a confirm button and a "Cancel" button.
//
// Seeded terms: Spring 2026, Fall 2026 (current) and Spring 2027, with the
// dates the seed gives them today. Fall 2026 and Spring 2027 both have records
// (position holders, grants).

needsDatabase();

const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");

const TERMS = "/settings/chapter/terms";
const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

/** The list's row for a term: its link. */
const row = (page: Page, name: string) =>
  main(page).getByRole("link", { name: new RegExp(name) });

async function openTerm(page: Page, name: string) {
  await page.goto(TERMS);
  await click(row(page, name).first());
  await expect(page).toHaveURL(new RegExp(`${TERMS}/[^/]+$`));
}

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("First day")).toHaveCount(0);
}

test("Confirm the Terms list shows the seeded terms newest first with their dates, and 'Current' only on Fall 2026", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026, spring2027 } = await seededTerms();
  await signIn(context, SEEDED.admin);
  await page.goto(TERMS);
  await expect(
    page.getByRole("heading", { name: "Terms" }).first(),
  ).toBeVisible();
  const m = main(page);
  await expect(m.getByRole("link", { name: /Fall 2026/ })).toContainText(
    termRange(fall2026.startsOn, fall2026.endsOn),
  );
  await expect(m.getByRole("link", { name: /Spring 2027/ })).toContainText(
    termRange(spring2027.startsOn, spring2027.endsOn),
  );
  await expect(m.getByRole("link", { name: /Spring 2026/ })).toContainText(
    "Jan 20 – May 15, 2026",
  );
  const y = async (name: string) =>
    (await m.getByRole("link", { name: new RegExp(name) }).boundingBox())!.y;
  expect(await y("Spring 2027")).toBeLessThan(await y("Fall 2026"));
  expect(await y("Fall 2026")).toBeLessThan(await y("Spring 2026"));

  await expect(m.getByText("Current", { exact: true })).toHaveCount(1);
  await expect(m.getByRole("link", { name: /Fall 2026/ })).toContainText(
    "Current",
  );
  await expect(
    m
      .getByRole("button", { name: "New term" })
      .or(m.getByRole("link", { name: "New term" }))
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "terms-list");
});

test("Confirm Terms is titled once and its box keeps the name, with New term on the group's heading line on tablet and desktop and under the box on a phone or with large text", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(TERMS);
  const box = await expectBoxTitledOnce(page, "Terms");
  if (isPhone(page)) {
    await expectAddUnderBox(page, box, "Terms", "New term");
    await shot(page, testInfo, "terms-titled-once");
    return;
  }
  await expectAddOnHeadingLine(page, box, "Terms", "New term");
  await shot(page, testInfo, "terms-titled-once");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectAddOnHeadingLine(page, box, "Terms", "New term");
  // Twice the text size leaves no room for the settings menu, and with it
  // goes the group's heading line.
  await enlarge(page, "page");
  await expectAddUnderBox(page, box, "Terms", "New term");
  await shot(page, testInfo, "terms-large-text");
});

test("Confirm Settings lists Terms for an admin, with a summary line, and it opens the list", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  const terms = main(page)
    .getByRole("link", { name: /^Terms/ })
    .first();
  await expect(terms).toBeVisible();
  if (isPhone(page)) await expect(terms).toContainText("Fall 2026 is current");
  await click(terms);
  await expect(page).toHaveURL(/\/settings\/chapter\/terms$/);
});

test("Confirm a member without the permissions gets no access to the Terms addresses and no Terms group", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec); // exec board: no Change chapter settings
  await page.goto("/settings");
  await expect(main(page).getByRole("link", { name: /^Terms/ })).toHaveCount(0);
  await expectNoAccess(page, TERMS);
  await expectNoAccess(page, `${TERMS}/new`);

  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await expectNoAccess(page, TERMS);
  await expectNoAccess(page, `${TERMS}/new`);
});

test("Confirm an admin creates a term with a start and end date, sees it listed with its dates, and can delete it again", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  // A far-away year and a name no other run uses, so parallel runs and the
  // seeded terms never overlap it.
  const year = 3000 + Math.floor(Math.random() * 6000);
  const name = `Test term ${year}-${testInfo.project.name}`;

  await page.goto(TERMS);
  await click(
    main(page)
      .getByRole("link", { name: "New term" })
      .or(main(page).getByRole("button", { name: "New term" }))
      .first(),
  );
  await expect(page).toHaveURL(/\/settings\/chapter\/terms\/new$/);
  await expect(
    page.getByRole("heading", { name: "New term" }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Officers have their permissions from the first day to the end of the last, unless a hand-over moves them sooner. Between terms, only admins have theirs.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "This is the current term" }),
  ).not.toBeChecked();

  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("First day").fill(`${year}-01-10`);
  await page.getByLabel("Last day").fill(`${year}-05-20`);
  await shot(page, testInfo, "terms-form");
  await click(page.getByRole("button", { name: "Create term" }));

  // A term that starts later opens its review of what carries over.
  if (switchOn("start-a-term")) {
    await expect(page).toHaveURL(/\/settings\/chapter\/terms\/[^/]+\/start$/);
    await page.goto(TERMS);
  }
  await expect(page).toHaveURL(/\/settings\/chapter\/terms$/);
  const created = row(page, name);
  await expect(created).toContainText(`Jan 10 – May 20, ${year}`);
  await expect(created).not.toContainText("Current");
  await shot(page, testInfo, "terms-list-with-new-term");

  // Nothing uses it, so it can be deleted (and the shared database stays as it was).
  await click(created);
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();
  await click(page.getByRole("button", { name: "Delete term…" }));
  const confirm = dialog(page);
  await expect(confirm.getByText(`Delete ${name}?`)).toBeVisible();
  await expect(confirm.getByText("It has no records yet.")).toBeVisible();
  await click(confirm.getByRole("button", { name: "Delete term" }));
  await expect(page).toHaveURL(/\/settings\/chapter\/terms$/);
  await expect(row(page, name)).toHaveCount(0);
});

test("Confirm the term form saves the day requirements start and shows it again", async ({
  context,
  page,
}) => {
  const { $client } = getDb();
  const year = 3000 + Math.floor(Math.random() * 6000);
  const termId = randomUUID();
  try {
    await $client.query(
      "insert into terms (id, name, starts_on, ends_on) values ($1, $2, $3, $4)",
      [termId, `Start day term ${termId}`, `${year}-06-10`, `${year}-08-20`],
    );
    await signIn(context, SEEDED.admin);
    await page.goto(`${TERMS}/${termId}`);
    // Only the field on screen: the page just left stays in the document,
    // hidden, still holding what was typed into it.
    const day = page
      .getByLabel("Requirements start on")
      .filter({ visible: true });
    await expect(day).toHaveValue("");
    await day.fill(`${year}-06-24`);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.")).toBeVisible();
    // Saving goes back to the list. Opening the term from there catches the app
    // showing a copy it kept from before the save.
    await expect(page).toHaveURL(/\/settings\/chapter\/terms$/);
    await click(row(page, `Start day term ${termId}`));
    await expect(page).toHaveURL(new RegExp(`${TERMS}/${termId}$`));
    await expect(day).toHaveValue(`${year}-06-24`);
    // Loading the page afresh shows what's stored.
    await page.reload();
    await expect(day).toHaveValue(`${year}-06-24`);
  } finally {
    await $client.query("delete from terms where id = $1", [termId]);
  }
});

test("Confirm the term form refuses a last day before the first, dates that overlap Fall 2026, and a name already taken, saying why", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026 } = await seededTerms();
  const fallRange = termRange(fall2026.startsOn, fall2026.endsOn);
  await signIn(context, SEEDED.admin);
  await page.goto(`${TERMS}/new`);
  const create = page.getByRole("button", { name: "Create term" });
  const name = page.getByLabel("Name", { exact: true });
  const first = page.getByLabel("First day");
  const last = page.getByLabel("Last day");

  await name.fill("Test term never saved");
  await first.fill("3500-06-20");
  await last.fill("3500-06-01");
  await click(create);
  await expect(
    page.getByText("Enter a last day after the first day."),
  ).toBeVisible();

  await first.fill("2026-10-01");
  await last.fill("2026-11-01");
  await click(create);
  await expect(
    page.getByText(
      `These dates overlap Fall 2026 (${fallRange}). Choose dates outside it.`,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "terms-form-overlap");

  await name.fill("Spring 2027");
  await first.fill("3500-01-01");
  await last.fill("3500-05-01");
  await click(create);
  await expect(
    page.getByText("There's already a term called Spring 2027."),
  ).toBeVisible();

  // Nothing was saved: still on the form, and the list has no such term.
  await expect(page.getByText("Saved.")).toHaveCount(0);
  await page.goto(TERMS);
  await expect(row(page, "Test term never saved")).toHaveCount(0);
});

test("Confirm making a term current asks first, naming the term that stops being current, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const { spring2027 } = await seededTerms();
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Spring 2027");
  const current = page.getByRole("checkbox", {
    name: "This is the current term",
  });
  await expect(current).not.toBeChecked();
  await expect(
    page.getByText(
      "Only one term is current. Requirements use it, and so does everything else between terms.",
    ),
  ).toBeVisible();
  await current.check();
  await click(page.getByRole("button", { name: "Save changes" }));

  const confirm = dialog(page);
  await expect(
    confirm.getByText("Make Spring 2027 the current term?"),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      `Fall 2026 stops being current. Requirements switch to Spring 2027 now. Everything else follows the dates, so it switches on ${monthDay(spring2027.startsOn)}.`,
    ),
  ).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "Make current" }),
  ).toBeVisible();
  await shot(page, testInfo, "terms-make-current-confirmation");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  // Nothing saved: Fall 2026 is still the only current term.
  await page.goto(TERMS);
  await expect(main(page).getByText("Current", { exact: true })).toHaveCount(1);
  await expect(row(page, "Fall 2026")).toContainText("Current");
});

test("Confirm making a term that's over current asks first, saying when it ended and that only requirements switch back, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const { rows } = await getDb().$client.query(
    "select ends_on::text as day from terms where id = $1",
    [seedTerms.spring2026.id],
  );
  const ended = monthDay((rows as { day: string }[])[0]!.day);

  await signIn(context, SEEDED.admin);
  await openTerm(page, "Spring 2026");
  const current = page.getByRole("checkbox", {
    name: "This is the current term",
  });
  await expect(current).not.toBeChecked();
  await current.check();
  await click(page.getByRole("button", { name: "Save changes" }));

  const confirm = dialog(page);
  await expect(
    confirm.getByText("Make Spring 2026 the current term?"),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      `Spring 2026 ended on ${ended}. Fall 2026 stops being current. Requirements switch back to Spring 2026 now. Everything else follows the dates, so it stays on Fall 2026.`,
    ),
  ).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "Make current" }),
  ).toBeVisible();
  await shot(page, testInfo, "terms-make-current-over-confirmation");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  // Nothing saved: Fall 2026 is still the only current term.
  await page.goto(TERMS);
  await expect(main(page).getByText("Current", { exact: true })).toHaveCount(1);
  await expect(row(page, "Fall 2026")).toContainText("Current");
});

test("Confirm changing the current term's last day asks first, saying officers lose permissions at the end of the new day, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026, spring2027 } = await seededTerms();
  const fallRange = termRange(fall2026.startsOn, fall2026.endsOn);
  // A few days before the current term's last day, and still after today even
  // if the run passes midnight: the seed leaves at least a week.
  const earlierEnd = addDays(fall2026.endsOn, -3);
  // With no day between the two terms there's no time without permissions.
  const gap =
    spring2027.startsOn === addDays(earlierEnd, 1)
      ? ""
      : ` After that, only admins have theirs until Spring 2027 starts on ${monthDay(spring2027.startsOn)}.`;
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Fall 2026");
  await expect(page.getByLabel("First day")).toHaveValue("2026-08-24");
  await expect(page.getByLabel("Last day")).toHaveValue(fall2026.endsOn);
  await page.getByLabel("Last day").fill(earlierEnd);
  await click(page.getByRole("button", { name: "Save changes" }));

  const confirm = dialog(page);
  await expect(
    confirm.getByText(
      `Change Fall 2026's last day to ${monthDay(earlierEnd)}?`,
    ),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      `Officers whose position has no hand-over lose their permissions at the end of ${monthDay(earlierEnd)}, not ${monthDay(fall2026.endsOn)}.${gap}`,
    ),
  ).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "Change last day" }),
  ).toBeVisible();
  await shot(page, testInfo, "terms-change-last-day-confirmation");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  await page.goto(TERMS);
  await expect(row(page, "Fall 2026")).toContainText(fallRange);
});

test("Confirm deleting a term that records belong to is refused with a dialog saying what uses it, and the current term has no delete button", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Spring 2027");
  await click(page.getByRole("button", { name: "Delete term…" }));
  const refusal = dialog(page);
  await expect(refusal.getByText("Spring 2027 can't be deleted")).toBeVisible();
  await expect(refusal.getByText("These records belong to it:")).toBeVisible();
  // Rows with counts, such as "14 positions held".
  await expect(refusal.getByRole("listitem").first()).toHaveText(/^\d+ \S+/);
  await shot(page, testInfo, "terms-delete-refused");
  await click(refusal.getByRole("button", { name: "Close" }));
  await expect(refusal).toBeHidden();
  await page.goto(TERMS);
  await expect(row(page, "Spring 2027")).toBeVisible();

  // The current term: no button, a line in its place.
  await openTerm(page, "Fall 2026");
  await expect(page.getByRole("button", { name: "Delete term…" })).toHaveCount(
    0,
  );
  await expect(
    page.getByText("The current term can't be deleted."),
  ).toBeVisible();
});

test("Confirm dates that would leave today outside the current term ask first, saying officers lose their permissions at once, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026 } = await seededTerms();
  const { timeZone } = await getChapterSettings(getDb());
  // Yesterday stays in the past however late the run gets.
  const yesterday = addDays(chapterToday(timeZone), -1);
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Fall 2026");
  await page.getByLabel("Last day").fill(yesterday);
  await click(page.getByRole("button", { name: "Save changes" }));

  const confirm = dialog(page);
  await expect(
    confirm.getByText("Fall 2026 won't include today"),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      "Officers lose their permissions as soon as you save. Only admins have theirs until a term includes today.",
    ),
  ).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "Change dates" }),
  ).toBeVisible();
  await shot(page, testInfo, "terms-leaves-today-confirmation");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  await page.goto(TERMS);
  await expect(row(page, "Fall 2026")).toContainText(
    termRange(fall2026.startsOn, fall2026.endsOn),
  );
});

test("Confirm the current term's box is ticked and can't be unticked, and says to make another term current instead", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Fall 2026");
  const current = page.getByRole("checkbox", {
    name: "This is the current term",
  });
  await expect(current).toBeChecked();
  await expect(current).toBeDisabled();
  await expect(
    page.getByText(
      "To change it, open another term and make that one current.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "terms-current-term-box");
});

test("Confirm deleting a term with only a fee is refused, saying '1 fee' belongs to it", async ({
  context,
  page,
}, testInfo) => {
  const { $client } = getDb();
  // A far-away year and a name no other run uses, so parallel runs and the
  // seeded terms never overlap it.
  const year = 3000 + Math.floor(Math.random() * 6000);
  const name = `Fee term ${year}-${testInfo.project.name}`;
  const termId = randomUUID();
  try {
    await $client.query(
      "insert into terms (id, name, starts_on, ends_on) values ($1, $2, $3, $4)",
      [termId, name, `${year}-06-10`, `${year}-08-20`],
    );
    await $client.query(
      "insert into fees (id, term_id, name) values ($1, $2, 'Retreat')",
      [randomUUID(), termId],
    );
    await signIn(context, SEEDED.admin);
    await page.goto(`${TERMS}/${termId}`);
    await click(page.getByRole("button", { name: "Delete term…" }));
    const refusal = dialog(page);
    await expect(refusal.getByText(`${name} can't be deleted`)).toBeVisible();
    await expect(
      refusal.getByText("These records belong to it:"),
    ).toBeVisible();
    await expect(refusal.getByRole("listitem")).toHaveText(["1 fee"]);
    await shot(page, testInfo, "terms-delete-refused-fee");
    await click(refusal.getByRole("button", { name: "Close" }));
    await expect(refusal).toBeHidden();
  } finally {
    await $client.query("delete from fees where term_id = $1", [termId]);
    await $client.query("delete from terms where id = $1", [termId]);
  }
});

test("Confirm typing a first day still ahead for the current term says, before saving, that officers can't use their permissions until then", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026 } = await seededTerms();
  const { timeZone } = await getChapterSettings(getDb());
  // Still ahead if the run passes midnight, and before the term's last day.
  const ahead = addDays(chapterToday(timeZone), 3);
  await signIn(context, SEEDED.admin);
  await openTerm(page, "Fall 2026");
  const current = page.getByRole("checkbox", {
    name: "This is the current term",
  });
  await expect(current).toBeChecked();
  const warning = main(page).getByText(
    /Only admins have their permissions until/,
  );
  await expect(warning).toHaveCount(0);

  await page.getByLabel("First day").fill(ahead);
  await expect(warning).toHaveText(
    `Only admins have their permissions until ${monthDay(ahead)}, when this term starts. If it has already started, change its first day.`,
  );
  expect((await warning.boundingBox())!.y).toBeGreaterThan(
    (await current.boundingBox())!.y,
  );
  await shot(page, testInfo, "terms-current-term-starts-later");

  // Nothing was saved.
  await page.goto(TERMS);
  await expect(row(page, "Fall 2026")).toContainText(
    termRange(fall2026.startsOn, fall2026.endsOn),
  );
});

/** The refusal sits at the top of the form, not in a toast, and asks nothing. */
async function expectNeedsAdmin(page: Page) {
  const why = main(page).getByText(
    "Only someone who can change permissions can save these dates, because they change who else can.",
  );
  await expect(why).toBeVisible();
  await expect(main(page).getByText("Ask an admin to do it.")).toBeVisible();
  expect((await why.boundingBox())!.y).toBeLessThan(
    (await page.getByLabel("First day").boundingBox())!.y,
  );
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(page.getByText(/Try again/)).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
}

test("Confirm an officer who can't change permissions is told an admin has to change a term's dates when that changes who can, and the form keeps the dates typed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const officer = await makeMember({ lastName: `Dates${t}`, signIn: true });
  await grantOnly(officer.id, "change-term-dates");
  const holder = await makeMember({ lastName: `Holds${t}` });
  // Years no other term uses: one long over, and one far ahead to move it to.
  const past = 1100 + Math.floor(Math.random() * 700);
  const ahead = 3000 + Math.floor(Math.random() * 6000);

  // Held so no test that counts who can change permissions sees the role.
  await whileChangingPermissions([], async () => {
    const [term] = await db
      .insert(terms)
      .values({
        name: `Old term ${t}`,
        startsOn: `${past}-01-10`,
        endsOn: `${past}-05-20`,
      })
      .returning();
    const [role] = await db
      .insert(roles)
      .values({ name: `Gives permissions ${t}` })
      .returning();
    try {
      await db
        .insert(rolePermissions)
        .values({ roleId: role!.id, permission: "change-permissions" });
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: holder.id });

      await signIn(context, officer.email);
      await page.goto(`${TERMS}/${term!.id}`);
      const first = page.getByLabel("First day");
      const last = page.getByLabel("Last day");
      await first.fill(`${ahead}-08-10`);
      await last.fill(`${ahead}-12-10`);
      await click(page.getByRole("button", { name: "Save changes" }));

      await expectNeedsAdmin(page);
      await expect(first).toHaveValue(`${ahead}-08-10`);
      await expect(last).toHaveValue(`${ahead}-12-10`);
      await shot(page, testInfo, "term-dates-need-an-admin");

      const [kept] = await db
        .select()
        .from(terms)
        .where(eq(terms.id, term!.id));
      expect(kept!.startsOn).toBe(`${past}-01-10`);
    } finally {
      await db.delete(grants).where(eq(grants.roleId, role!.id));
      await db
        .delete(rolePermissions)
        .where(eq(rolePermissions.roleId, role!.id));
      await db.delete(roles).where(eq(roles.id, role!.id));
      await db.delete(terms).where(eq(terms.id, term!.id));
    }
  });
});

test("Confirm an officer who can't change permissions is refused, with nothing asked first, when they give the current term an earlier last day or move it off today", async ({
  context,
  page,
}) => {
  const { fall2026 } = await seededTerms();
  const t = tag();
  const officer = await makeMember({ lastName: `Dates${t}`, signIn: true });
  await grantOnly(officer.id, "change-term-dates");
  const holder = await makeMember({ lastName: `Holds${t}` });
  const today = chapterToday((await getChapterSettings(getDb())).timeZone);

  // Someone in the current term can change permissions.
  await whileChangingPermissions([holder.id], async () => {
    await signIn(context, officer.email);
    for (const lastDay of [addDays(fall2026.endsOn, -3), addDays(today, -1)]) {
      await page.goto(`${TERMS}/${seedTerms.fall2026.id}`);
      await page.getByLabel("Last day").fill(lastDay);
      await click(page.getByRole("button", { name: "Save changes" }));
      await expectNeedsAdmin(page);
      await expect(page.getByLabel("Last day")).toHaveValue(lastDay);
    }
    const [kept] = await getDb()
      .select()
      .from(terms)
      .where(eq(terms.id, seedTerms.fall2026.id));
    expect(kept!.endsOn).toBe(fall2026.endsOn);
  });
});
