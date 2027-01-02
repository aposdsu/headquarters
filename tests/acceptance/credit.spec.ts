import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { addCredit } from "../../server/actions/credit.ts";
import { choose } from "./requirement-targets-helpers";
import { closeEvent, saveDecisions } from "../../server/actions/closing.ts";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  events,
  grants,
  requirementParts,
  requirements,
  requirementTerms,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { endedEvent } from "./closing-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  answerDiscard,
  discardQuestion,
  expectNoDialog,
} from "./discard-helpers";

// Credit added by hand, screens: a requirement's page (/requirements/{id}) with
// its Credit tab, one member's page for it (/requirements/{id}/members/{member}),
// the "Add credit" dialog and "Delete credit…". The server
// rules (who may, the cap, the audit log) are in credit.test.ts. With the
// switch off the requirement pages answer not found (requirements.switches-off.spec.ts).
//
// Every test makes its own officer, member and requirement with unique names,
// so parallel tests share nothing. The officer holds "Add credit by hand" and
// "Set requirements" (the requirement's page is an officer page). The e2e
// database's current term is the seeded Fall 2026.
//
// What the tests expect on screen (assumed, from the design): a "Credit" tab on
// the requirement's page; a button "Add credit" opening a dialog titled "Add
// credit" with a "Search members" picker, one "Amount" field, a "Note" field and
// a "Part" select (only when the requirement has parts); "Delete credit…" on a
// credit, then "Delete this credit?" with a "Delete credit" button.

needsDatabase();

async function officerFor(
  permissions = ["add-credit-by-hand", "set-requirements"],
) {
  const officer = await makeMember({
    lastName: `Officer${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Credit ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  return officer;
}

async function makeRequirement(
  over: {
    handCreditBlocked?: boolean;
    kind?: "hours" | "count";
    outsideCap?: number;
    parts?: string[];
  } = {},
) {
  const db = getDb();
  const name = `Service ${tag()}`;
  const [r] = await db
    .insert(requirements)
    .values({
      name,
      color: "blue",
      kind: over.kind ?? "hours",
      handCreditBlocked: over.handCreditBlocked ?? false,
      outsideCap: over.outsideCap ?? null,
    })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  for (const [position, part] of (over.parts ?? []).entries()) {
    await db
      .insert(requirementParts)
      .values({ requirementId: r!.id, name: part, position });
  }
  return { id: r!.id, name };
}

async function giveCredit(
  requirementId: string,
  memberId: string,
  addedBy: string,
  minutes: number,
  note: string,
  createdAt?: Date,
) {
  const [row] = await getDb()
    .insert(credits)
    .values({
      requirementId,
      termId: THIS_TERM,
      memberId,
      amount: minutes,
      addedByMemberId: addedBy,
      note,
      createdAt,
    })
    .returning({ id: credits.id });
  return row!.id;
}

async function openCreditTab(page: Page, requirementId: string) {
  await page.goto(`/requirements/${requirementId}`);
  await click(page.getByRole("tab", { name: "Credit" }));
}

/** Opens "Add credit" and picks the member by name. */
async function startAdding(page: Page, memberName: string) {
  await click(page.getByRole("button", { name: "Add credit" }).first());
  const dialog = page.getByRole("dialog", { name: "Add credit" });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("combobox", { name: "Search members" });
  await search.fill(memberName);
  return dialog;
}

test("Confirm an officer adds 2 hours of credit with a note through one duration field, and it shows who added it", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement();
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);

  const dialog = await startAdding(page, student.lastName);
  await click(
    dialog.getByRole("option", { name: new RegExp(student.lastName) }),
  );
  // One amount field, never separate hour and minute boxes.
  await expect(dialog.getByLabel("Amount")).toHaveCount(1);
  await expect(dialog.getByLabel(/^(Hours|Minutes)$/)).toHaveCount(0);
  await dialog.getByLabel("Amount").fill("2h");
  await dialog.getByLabel("Note").fill("Tutoring at Hoover High, Mar 12");
  await shot(page, testInfo, "add-credit-filled");
  await click(dialog.getByRole("button", { name: "Add credit" }));

  await expect(
    page.getByText(new RegExp(`^Added 2h for .*${student.lastName}\\.$`)),
  ).toBeVisible();
  const main = page.getByRole("main");
  await expect(
    main
      .getByText("Tutoring at Hoover High, Mar 12")
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    main
      .getByText(new RegExp(officer.lastName))
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "credit-added");
});

test("Confirm Add credit asks before Escape, the x or the backdrop closes it over a typed note, Keep editing returning to the note, while its Cancel closes at once", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const service = await makeRequirement();
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);
  const open = () =>
    click(page.getByRole("button", { name: "Add credit" }).first());
  const dialog = page.getByRole("dialog", { name: "Add credit" });
  const note = dialog.getByLabel("Note");
  const typed = "Food drive";
  const keptEditing = async () => {
    await answerDiscard(page, "Keep editing");
    await expect(note).toBeFocused();
    await expect(note).toHaveValue(typed);
  };

  await open();
  await note.fill(typed);
  await click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect(discardQuestion(page)).toBeVisible();
  await shot(page, testInfo, "discard-credit");
  await keptEditing();
  await page.mouse.click(5, 5);
  await keptEditing();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);

  await open();
  await expect(note).toHaveValue("");
  await note.fill(typed);
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
});

test("Confirm the amount can be typed as 1:30 and 90m and is refused when it can't be read", async ({
  context,
  page,
}) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement();
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);
  const dialog = await startAdding(page, student.lastName);
  await click(
    dialog.getByRole("option", { name: new RegExp(student.lastName) }),
  );
  await dialog.getByLabel("Note").fill("Food drive");
  await dialog.getByLabel("Amount").fill("1:75");
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(
    dialog.getByText("Enter a length of time, like 1:30 or 1h 30m."),
  ).toBeVisible();
  await dialog.getByLabel("Amount").fill("1:30");
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(
    page.getByText(new RegExp(`^Added 1h 30m for .*${student.lastName}\\.$`)),
  ).toBeVisible();
});

test("Confirm typing 200000 as hand credit on a count requirement says 'Enter a whole number, like 6.' under the amount and sends nothing", async ({
  context,
  page,
}) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const pledges = await makeRequirement({ kind: "count" });
  await signIn(context, officer.email);
  await openCreditTab(page, pledges.id);
  const dialog = await startAdding(page, student.lastName);
  await click(
    dialog.getByRole("option", { name: new RegExp(student.lastName) }),
  );
  await dialog.getByLabel("Note").fill("Pledge cards");
  await dialog.getByLabel("Amount").fill("200000");
  let sent = 0;
  page.on("request", (request) => {
    if (request.headers()["next-action"]) sent += 1;
  });
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(dialog.getByText("Enter a whole number, like 6.")).toBeVisible();
  expect(sent).toBe(0);
  expect(await savedCredit(pledges.id, student.id)).toEqual([]);
});

test("Confirm a requirement with hand entry blocked offers no way to add credit and says hand entry is off", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const meetings = await makeRequirement({ handCreditBlocked: true });
  await signIn(context, officer.email);
  await openCreditTab(page, meetings.id);
  await expect(
    page.getByText("Credit comes only from events.").first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: "Add credit" })
      .filter({ visible: true })
      .and(page.locator(":enabled")),
  ).toHaveCount(0);
  await shot(page, testInfo, "hand-entry-blocked");
});

test("Confirm with a cap of 5 outside hours and 4 already added, adding 3 warns 'Only 1h of this counts.' and the saved message says why", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({
    firstName: "Jordan",
    lastName: `Lee${tag()}`,
  });
  const service = await makeRequirement({ outsideCap: 300 });
  await giveCredit(service.id, student.id, officer.id, 240, "Earlier hours");
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);

  const dialog = await startAdding(page, student.lastName);
  await click(
    dialog.getByRole("option", { name: new RegExp(student.lastName) }),
  );
  await dialog.getByLabel("Amount").fill("3");
  await dialog.getByLabel("Note").fill("More hours");
  await expect(dialog.getByText("Only 1h of this counts.")).toBeVisible();
  await expect(
    dialog.getByText(/4h of the 5h cap on outside credit/),
  ).toBeVisible();
  await shot(page, testInfo, "over-the-cap-warning");
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(
    page.getByText(
      new RegExp(
        `^Added 3h for .*${student.lastName}\\. Only 1h counts, because of the 5h cap\\.$`,
      ),
    ),
  ).toBeVisible();
});

test("Confirm the officer's own row in the member picker is disabled with 'You can't add credit for yourself.'", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const service = await makeRequirement();
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);
  const dialog = await startAdding(page, officer.lastName);
  const own = dialog.getByRole("option", {
    name: new RegExp(officer.lastName),
  });
  await expect(own).toBeVisible();
  await expect(own).toHaveAttribute("aria-disabled", "true");
  await expect(own).toContainText("You can't add credit for yourself.");
  await shot(page, testInfo, "own-row-disabled");
});

test("Confirm deleting a credit asks first, says the progress drops and the audit log keeps it, then removes it and records it", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement();
  const note = `Beach cleanup ${tag()}`;
  const id = await giveCredit(service.id, student.id, officer.id, 120, note);
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);

  const main = page.getByRole("main");
  await expect(
    main.getByText(note).filter({ visible: true }).first(),
  ).toBeVisible();
  await click(page.getByRole("button", { name: /^Delete credit/ }).first());
  const dialog = page.getByRole("dialog", { name: "Delete this credit?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("progress drops by 2h");
  await expect(dialog).toContainText("The audit log keeps a record of it.");
  await shot(page, testInfo, "delete-credit-confirmation");
  await click(dialog.getByRole("button", { name: "Delete credit" }));

  await expect(page.getByText("Deleted.")).toBeVisible();
  await expect(main.getByText(note)).toHaveCount(0);
  const { rows } = await getDb().$client.query(
    "select id from credits where id = $1",
    [id],
  );
  expect(rows).toHaveLength(0);
  const audit = await getDb().$client.query(
    "select id from audit_log where record_id = $1",
    [id],
  );
  expect(audit.rows.length).toBeGreaterThanOrEqual(1);
});

test("Confirm credit from closing an event names the event and links to it, while credit added by hand says who added it", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const ev = await endedEvent(officer.id);
  const actor = { memberId: officer.id };
  const db = getDb();
  for (const r of [
    await saveDecisions(db, actor, {
      eventId: ev.id,
      decisions: [ev.approve, ev.reject, ev.excuse].map((p, i) => ({
        memberId: p.id,
        decision: (["approved", "rejected", "excused"] as const)[i]!,
        drove: false,
      })),
    }),
    await closeEvent(db, actor, { eventId: ev.id }),
  ]) {
    expect(r.ok, JSON.stringify(r)).toBe(true);
  }

  await signIn(context, officer.email);
  await openCreditTab(page, ev.service.id);
  const main = page.getByRole("main");
  const link = main
    .getByRole("link", { name: ev.title })
    .filter({ visible: true })
    .first();
  await expect(link).toHaveAttribute("href", `/events/${ev.id}`);
  await expect(main.getByText("Added by hand")).toHaveCount(0);
  await shot(page, testInfo, "credit-from-an-event");

  await giveCredit(
    ev.service.id,
    ev.reject.id,
    officer.id,
    60,
    "Tutoring at the library",
  );
  await openCreditTab(page, ev.service.id);
  await expect(
    main
      .getByText(new RegExp(`Added by .*${officer.lastName}`))
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await click(link);
  await expect(page).toHaveURL(new RegExp(`/events/${ev.id}$`));
});

test("Confirm credit from an event the officer can't see reads From an event you can't see, never its title or a link", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement();
  const type = await makeAccountType(`Closed audience ${tag()}`);
  const title = `Private dinner ${tag()}`;
  const db = getDb();
  const startsAt = new Date("2030-03-02T18:00:00Z");
  const [event] = await db
    .insert(events)
    .values({
      title,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      whoCanSee: { accountTypeIds: [type.id], groupIds: [], positionIds: [] },
    })
    .returning({ id: events.id });
  await db.insert(credits).values({
    requirementId: service.id,
    termId: THIS_TERM,
    memberId: student.id,
    amount: 120,
    source: "event",
    eventId: event!.id,
  });
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);
  const main = page.getByRole("main");
  await expect(
    main
      .getByText(/From an event you can't see/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(main.getByText(title)).toHaveCount(0);
  await expect(
    main.getByRole("link", { name: /From an event|Private dinner/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "credit-from-unseen-event");
});

// One member's page for a requirement.

const memberPage = (requirementId: string, memberId: string) =>
  `/requirements/${requirementId}/members/${memberId}`;

/** The box under the progress that lists the member's credits. */
const creditBox = (page: Page) =>
  page
    .getByRole("main")
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Credit", exact: true }),
    });

const addButton = (page: Page) =>
  page.getByRole("button", { name: "Add credit" }).filter({ visible: true });

const deleteButtons = (page: Page) =>
  page.getByRole("button", { name: /^Delete credit/ });

/** What the Part field shows as chosen. */
const chosenPart = (dialog: Locator) =>
  dialog
    .getByLabel("Part")
    .evaluate((el) =>
      el instanceof HTMLSelectElement
        ? (el.selectedOptions[0]?.text ?? "")
        : (el.textContent ?? ""),
    );

/** The credit a member has on a requirement, with the name of each one's part. */
async function savedCredit(requirementId: string, memberId: string) {
  const { rows } = await getDb().$client.query(
    `select c.amount, c.note, p.name as part from credits c
       left join requirement_parts p on p.id = c.part_id
      where c.requirement_id = $1 and c.member_id = $2
      order by c.note`,
    [requirementId, memberId],
  );
  return rows as { amount: number; note: string; part: string | null }[];
}

test("Confirm a member's page for a requirement lists their event credit first and then hand credit newest first, and adds credit to that member on a part that has to be chosen", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const other = await makeMember({ lastName: `Other${tag()}` });
  const service = await makeRequirement({
    parts: ["On campus", "Off campus"],
  });
  const db = getDb();
  const title = `Beach cleanup ${tag()}`;
  const [event] = await db
    .insert(events)
    .values({
      title,
      startsAt: new Date("2026-09-13T17:00:00Z"),
      endsAt: new Date("2026-09-13T19:00:00Z"),
    })
    .returning({ id: events.id });
  const byHand = (note: string, day: string, memberId = student.id) => ({
    requirementId: service.id,
    termId: THIS_TERM,
    memberId,
    amount: 60,
    addedByMemberId: officer.id,
    note,
    createdAt: new Date(`${day}T20:00:00Z`),
  });
  // The event credit is the oldest, so plain newest first would put it last.
  await db
    .insert(credits)
    .values([
      byHand("Older hand entry", "2026-09-15"),
      byHand("Newer hand entry", "2026-09-20"),
      byHand("Somebody else's hours", "2026-09-21", other.id),
    ]);
  await db.insert(credits).values({
    requirementId: service.id,
    termId: THIS_TERM,
    memberId: student.id,
    amount: 120,
    source: "event",
    eventId: event!.id,
    createdAt: new Date("2026-09-13T20:00:00Z"),
  });
  await signIn(context, officer.email);
  await page.goto(memberPage(service.id, student.id));

  const box = creditBox(page);
  await expect(box).toContainText(/Credit\s*3/, { useInnerText: true });
  await expect(box).toContainText(
    new RegExp(`${title}[\\s\\S]*Newer hand entry[\\s\\S]*Older hand entry`),
    { useInnerText: true },
  );
  await expect(
    box.getByRole("link", { name: title }).filter({ visible: true }),
  ).toHaveAttribute("href", `/events/${event!.id}`);
  await expect(box).toContainText(new RegExp(`Added by .*${officer.lastName}`));
  await expect(box).not.toContainText("Somebody else's hours");
  // Only the two added by hand can be deleted.
  await expect(deleteButtons(page)).toHaveCount(2);
  await shot(page, testInfo, "member-credit");

  await click(addButton(page));
  const dialog = page.getByRole("dialog", { name: "Add credit" });
  await expect(dialog).toContainText(student.lastName);
  await expect(
    dialog.getByRole("combobox", { name: /Search members|^Member$/ }),
  ).toHaveCount(0);
  await expect.poll(() => chosenPart(dialog)).toContain("Choose a part");
  await dialog.getByLabel("Amount").fill("2h");
  await dialog.getByLabel("Note").fill("Tutoring");
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(
    dialog.getByText("Choose a part.", { exact: true }),
  ).toBeVisible();
  expect(await savedCredit(service.id, student.id)).toHaveLength(3);

  await choose(page, "Part", "Off campus");
  await click(dialog.getByRole("button", { name: "Add credit" }));
  await expect(
    page.getByText(new RegExp(`^Added 2h for .*${student.lastName}\\.$`)),
  ).toBeVisible();
  await expectNoDialog(page);
  await expect(box).toContainText("Tutoring");
  expect(await savedCredit(service.id, student.id)).toContainEqual({
    amount: 120,
    note: "Tutoring",
    part: "Off campus",
  });
});

test("Confirm on a requirement's page the part starts on 'Choose a part' every time, and each credit is saved on the part chosen", async ({
  context,
  page,
}) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement({
    parts: ["On campus", "Off campus"],
  });
  await signIn(context, officer.email);
  await openCreditTab(page, service.id);

  for (const [note, part] of [
    ["First entry", "On campus"],
    ["Second entry", "Off campus"],
  ] as const) {
    const dialog = await startAdding(page, student.lastName);
    await click(
      dialog.getByRole("option", { name: new RegExp(student.lastName) }),
    );
    await expect.poll(() => chosenPart(dialog)).toContain("Choose a part");
    await dialog.getByLabel("Amount").fill("1");
    await dialog.getByLabel("Note").fill(note);
    await click(dialog.getByRole("button", { name: "Add credit" }));
    await expect(
      dialog.getByText("Choose a part.", { exact: true }),
    ).toBeVisible();
    await choose(page, "Part", part);
    await click(dialog.getByRole("button", { name: "Add credit" }));
    await expectNoDialog(page);
  }
  await expect
    .poll(() => savedCredit(service.id, student.id))
    .toEqual([
      { amount: 60, note: "First entry", part: "On campus" },
      { amount: 60, note: "Second entry", part: "Off campus" },
    ]);
});

test("Confirm a member's page says how much hand credit the cap counts while it holds some back, and deleting a credit there lifts that", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({
    firstName: "Jordan",
    lastName: `Lee${tag()}`,
  });
  const service = await makeRequirement({ outsideCap: 300 });
  // Set times, since two rows saved in the same millisecond are listed in either
  // order. Both fall on one day in any US time zone.
  await giveCredit(
    service.id,
    student.id,
    officer.id,
    240,
    "Earlier hours",
    new Date("2026-09-15T19:00:00Z"),
  );
  const id = await giveCredit(
    service.id,
    student.id,
    officer.id,
    120,
    "Later hours",
    new Date("2026-09-15T20:00:00Z"),
  );
  await signIn(context, officer.email);
  await page.goto(memberPage(service.id, student.id));

  const capped = page
    .getByRole("main")
    .getByText("Up to 5h of hand credit counts. Jordan has 5h of it.");
  await expect(capped).toBeVisible();
  await shot(page, testInfo, "member-credit-capped");

  // The later one is listed first, and only 1h of its 2h counts.
  await click(deleteButtons(page).first());
  const dialog = page.getByRole("dialog", { name: "Delete this credit?" });
  await expect(dialog).toContainText("progress drops by 1h");
  await click(dialog.getByRole("button", { name: "Delete credit" }));
  await expect(page.getByText("Deleted.")).toBeVisible();
  await expect(creditBox(page)).not.toContainText("Later hours");
  await expect(creditBox(page)).toContainText("Earlier hours");
  await expect(capped).toHaveCount(0);
  const { rows } = await getDb().$client.query(
    "select id from credits where id = $1",
    [id],
  );
  expect(rows).toHaveLength(0);
});

test("Confirm a member's page offers no Add credit without 'Add credit by hand', with hand entry off, in a past term or on the officer's own page", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement();
  const blocked = await makeRequirement({ handCreditBlocked: true });
  const empty = (name: string) => `No credit for ${name} yet this term.`;
  await signIn(context, officer.email);

  // With nothing against it, it's offered.
  await page.goto(memberPage(service.id, student.id));
  await expect(creditBox(page)).toContainText(empty(service.name));
  await expect(addButton(page)).toBeVisible();
  await shot(page, testInfo, "member-no-credit");

  await page.goto(memberPage(blocked.id, student.id));
  await expect(creditBox(page)).toContainText(empty(blocked.name));
  await expect(addButton(page)).toHaveCount(0);

  const db = getDb();
  const past = (await db.select().from(terms)).find(
    (t) => t.name === "Spring 2026",
  )!;
  await db
    .insert(requirementTerms)
    .values({ requirementId: service.id, termId: past.id });
  await db.insert(credits).values({
    requirementId: service.id,
    termId: past.id,
    memberId: student.id,
    amount: 60,
    addedByMemberId: officer.id,
    note: "Last spring",
  });
  await page.goto(`${memberPage(service.id, student.id)}?term=${past.id}`);
  await expect(creditBox(page)).toContainText("Last spring");
  await expect(addButton(page)).toHaveCount(0);
  await expect(deleteButtons(page)).toHaveCount(0);

  const colleague = await officerFor();
  await giveCredit(service.id, officer.id, colleague.id, 60, "My own hours");
  await page.goto(memberPage(service.id, officer.id));
  await expect(creditBox(page)).toContainText("My own hours");
  await expect(addButton(page)).toHaveCount(0);
  await expect(deleteButtons(page)).toHaveCount(0);

  const setter = await officerFor(["set-requirements"]);
  await giveCredit(service.id, student.id, officer.id, 60, "Food drive");
  const theirs = await browser.newContext();
  await signIn(theirs, setter.email);
  const read = await theirs.newPage();
  await read.goto(memberPage(service.id, student.id));
  await expect(creditBox(read)).toContainText("Food drive");
  await expect(addButton(read)).toHaveCount(0);
  await expect(deleteButtons(read)).toHaveCount(0);
  await theirs.close();
  const refused = await addCredit(
    db,
    { memberId: setter.id },
    {
      requirementId: service.id,
      memberId: student.id,
      amount: "1",
      note: "Not allowed",
    },
  );
  expect(refused).toMatchObject({ ok: false, error: "forbidden" });
});

test("Confirm on a desktop window too narrow for every column beside the required amount, a member's page keeps each Delete credit button inside the Credit box", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Desktop widths.");
  const officer = await officerFor();
  const student = await makeMember({ lastName: `Student${tag()}` });
  const service = await makeRequirement({
    parts: ["On campus", "Off campus"],
  });
  const db = getDb();
  const [event] = await db
    .insert(events)
    .values({
      title: `Beach cleanup ${tag()}`,
      startsAt: new Date("2026-09-13T17:00:00Z"),
      endsAt: new Date("2026-09-13T19:00:00Z"),
    })
    .returning({ id: events.id });
  await db.insert(credits).values({
    requirementId: service.id,
    termId: THIS_TERM,
    memberId: student.id,
    amount: 120,
    source: "event",
    eventId: event!.id,
  });
  await giveCredit(service.id, student.id, officer.id, 60, "Food drive");
  const long = await giveCredit(
    service.id,
    student.id,
    officer.id,
    90,
    "Tutoring",
  );
  await signIn(context, officer.email);

  // A visibility check passes on a button the box cuts off, so compare where
  // each one is drawn with where the box is.
  const expectButtonsInside = async (width: number) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto(memberPage(service.id, student.id));
    await expect(deleteButtons(page)).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    const box = (await creditBox(page).boundingBox())!;
    for (const [i, button] of (await deleteButtons(page).all()).entries()) {
      const at = (await button.boundingBox())!;
      const which = `Delete credit button ${i + 1} at ${width}px`;
      expect
        .soft(at.x, `${which}: left edge`)
        .toBeGreaterThanOrEqual(box.x - 1);
      expect
        .soft(at.x + at.width, `${which}: right edge`)
        .toBeLessThanOrEqual(box.x + box.width + 1);
      expect.soft(at.y, `${which}: top edge`).toBeGreaterThanOrEqual(box.y - 1);
      expect
        .soft(at.y + at.height, `${which}: bottom edge`)
        .toBeLessThanOrEqual(box.y + box.height + 1);
    }
    await shot(page, testInfo, `member-credit-${width}`);
  };

  await expectButtonsInside(1024);

  await db
    .update(events)
    .set({
      title: `Intergenerational Neighborhood Revitalization Extravaganza ${tag()}`,
    })
    .where(eq(events.id, event!.id));
  await db
    .update(credits)
    .set({
      note: "Coordinated the intergenerational neighborhood revitalization orientation, registration and transportation arrangements",
    })
    .where(eq(credits.id, long));
  await expectButtonsInside(1100);
});
