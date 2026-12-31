// The Profiles tab where a chapter-wide setting decides what it shows: the
// Alumni status, which fields the chapter asks for, and a chapter with
// nothing to fix. These run apart from the rest and put everything back.
import type { Page } from "@playwright/test";
import { seedAccountTypes } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  PHONE,
  PROFILES,
  bounce,
  bouncesBox,
  chooseField,
  fieldId,
  fieldOptions,
  main,
  memberWithoutPhone,
  missingBox,
  rowFor,
  showAll,
} from "./missing-fields-helpers";
import {
  TABLE,
  closePanel,
  officerWith,
  openPanel,
  openTable,
  pick,
  query,
  row,
} from "./officer-table-helpers";
import { answer, cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  makeAccountType,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

test.beforeEach(() => {
  test.slow();
});

// What to put back after each test, however it ended.
const restore: (() => Promise<unknown>)[] = [];
test.afterEach(async () => {
  while (restore.length) await restore.pop()!();
  if (process.env.DATABASE_URL) await cleanUpFields();
});

const VIEWS = ["view-reports", "edit-member-details"] as const;

/** The seeded Alumni status, whose members are the former ones. */
const ALUMNI = {
  id: seedAccountTypes.alumni.id,
  plural: seedAccountTypes.alumni.pluralName,
  name: seedAccountTypes.alumni.name,
};

/** Leaves the chapter with no status called Alumni, for one test. */
async function noAlumniStatus() {
  const rename = (name: string, plural: string) =>
    query(
      "update account_types set name = $2, plural_name = $3 where id = $1",
      [ALUMNI.id, name, plural],
    );
  restore.push(() =>
    rename(seedAccountTypes.alumni.name, seedAccountTypes.alumni.pluralName),
  );
  await rename(`Emeritus ${tag()}`, `Emeriti ${tag()}`);
}

async function status(label: string) {
  const type = await makeAccountType(`${label} ${tag()}`);
  const plural = `${label}s ${tag()}`;
  await query("update account_types set plural_name = $2 where id = $1", [
    type.id,
    plural,
  ]);
  return { ...type, plural };
}

const setAsked = (id: string, asked: boolean) =>
  query("update profile_fields set ask_during_onboarding = $2 where id = $1", [
    id,
    asked,
  ]);

const openProfiles = async (page: Page) => {
  await page.goto(PROFILES);
  await expect(missingBox(page)).toBeVisible();
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const option = (name: string) => new RegExp(`^${escaped(name)} \\([\\d,]+\\)$`);

test("Confirm Alumni are left out of Missing fields, which says so, but not out of Email bounces", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const first = await status("Current");
  const last = ALUMNI;
  const t = tag();
  const current = await makeMember({ lastName: `Now${t}`, typeId: first.id });
  const alum = await makeMember({ lastName: `Past${t}`, typeId: last.id });
  await bounce(alum.id);
  await signIn(context, officer.email);
  await openProfiles(page);
  const box = missingBox(page);
  const note = box.getByText(`${last.plural} aren't included.`, {
    exact: true,
  });

  await expect(note).toBeVisible();
  // The box's first line: above "Show" where that is inside the box, and above
  // the table where "Show" is in the box's header.
  const below = isPhone(page)
    ? box.getByRole("combobox", { name: "Show" })
    : box.getByRole("table");
  await expect(below).toBeVisible();
  expect((await note.boundingBox())!.y).toBeLessThan(
    (await below.boundingBox())!.y,
  );
  await showAll(page, box);
  await expect(rowFor(page, box, current)).toHaveCount(1);
  await expect(rowFor(page, box, alum)).toHaveCount(0);
  await showAll(page, bouncesBox(page));
  await expect(rowFor(page, bouncesBox(page), alum)).toHaveCount(1);
  await shot(page, testInfo, "last-status-left-out");

  // Membership lists the same people.
  await click(box.getByRole("link", { name: "Fix in Membership" }));
  await expect(
    page.getByRole("button", { name: "Missing any field, remove" }),
  ).toBeVisible();
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${current.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${alum.lastName}`)).toHaveCount(0);

  // With no status called Alumni, nobody is left out.
  await noAlumniStatus();
  await openProfiles(page);
  await expect(main(page).getByText(/aren't included\./)).toHaveCount(0);
  await showAll(page, box);
  await expect(rowFor(page, box, alum)).toHaveCount(1);
});

test("Confirm Show and Membership count a field from when the chapter asks for it until it stops, with the most missed first", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  // Made in the other order to the one they're offered in, by name and by
  // place on the profile.
  const fewer = await makeField("A fewer", { askDuringOnboarding: true });
  const more = await makeField("Z more", { askDuringOnboarding: false });
  const t = tag();
  const answered = await makeMember({
    lastName: `Answered${t}`,
    phone: PHONE,
  });
  await answer(answered.id, { [fewer.id]: "Yes" });
  const blank = await makeMember({ lastName: `Blank${t}`, phone: PHONE });
  await signIn(context, officer.email);

  await openProfiles(page);
  const names = async () =>
    (await fieldOptions(page)).map((o) => o.replace(/ \([\d,]+\)$/, ""));
  expect(await names()).toContain(fewer.name);
  expect(await names()).not.toContain(more.name);

  await setAsked(more.id, true);
  await openProfiles(page);
  const offered = await names();
  expect(offered.indexOf(more.name)).toBeGreaterThan(0);
  expect(offered.indexOf(more.name)).toBeLessThan(offered.indexOf(fewer.name));

  await chooseField(page, option(fewer.name));
  const box = missingBox(page);
  await showAll(page, box);
  await expect(rowFor(page, box, blank)).toHaveCount(1);
  await expect(rowFor(page, box, answered)).toHaveCount(0);
  const link = box.getByRole("link", { name: "Fix in Membership" });
  await expect(link).toHaveAttribute("href", `${TABLE}?missing=${fewer.id}`);
  await click(link);
  const chip = page.getByRole("button", {
    name: `Missing ${fewer.name}, remove`,
    exact: true,
  });
  await expect(chip).toBeVisible();
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${blank.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${answered.lastName}`)).toHaveCount(0);
  await shot(page, testInfo, "membership-missing-field");
  await click(chip);
  await expect(row(page, `Pat ${answered.lastName}`)).toBeVisible();

  await setAsked(more.id, false);
  await openProfiles(page);
  expect(await names()).not.toContain(more.name);
});

test("Confirm Overview's Profiles box counts the same members as the tab's two lists", async ({
  context,
  page,
}) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  const officer = await officerWith(...VIEWS);
  const member = await makeMember({ lastName: `Counted${tag()}` });
  await bounce(member.id);
  await signIn(context, officer.email);
  await openProfiles(page);
  // Each list's count stands beside its box's title.
  await expect(missingBox(page)).toContainText(/^\s*Missing fields\s*[\d,]+/);
  const missing = (await missingBox(page).textContent())!.match(
    /^\s*Missing fields\s*([\d,]+)/,
  )![1]!;
  const bounced = (
    await query<{ n: string }>(
      "select count(*) as n from members where removed_at is null and email_bounced_at is not null",
    )
  )[0]!.n;
  await expect(bouncesBox(page)).toContainText(
    new RegExp(`^\\s*Email bounces\\s*${bounced}(?!\\d)`),
  );

  await page.goto("/reports");
  const box = main(page).getByRole("region", { name: /^Profiles/ });
  await expect(box).toContainText(
    new RegExp(`Missing fields\\s*${missing}(?!\\d)`),
  );
  await expect(box).toContainText(
    new RegExp(`Email bounces\\s*${bounced}(?!\\d)`),
  );
});

// Fills in every phone and email, clears every bounce and asks for nothing
// more, so that the chapter has nothing to fix.
async function nothingToFix() {
  for (const [column, value] of [
    ["phone", `'${PHONE}'`],
    ["email", "'filled-' || id || '@example.test'"],
  ] as const) {
    const blank = await query<{ id: string; was: string | null }>(
      `select id, ${column} as was from members
         where coalesce(trim(${column}), '') = ''`,
    );
    restore.push(async () => {
      for (const m of blank) {
        await query(`update members set ${column} = $2 where id = $1`, [
          m.id,
          m.was,
        ]);
      }
    });
    await query(
      `update members set ${column} = ${value}
         where coalesce(trim(${column}), '') = ''`,
    );
  }
  const asked = await query<{ id: string }>(
    `select id from profile_fields where ask_during_onboarding
       and coalesce(key, '') not in ('name', 'phone', 'email')`,
  );
  restore.push(async () => {
    for (const f of asked) await setAsked(f.id, true);
  });
  for (const f of asked) await setAsked(f.id, false);
  const bounced = await query<{ id: string; at: string }>(
    "select id, email_bounced_at::text as at from members where email_bounced_at is not null",
  );
  restore.push(async () => {
    for (const m of bounced) await bounce(m.id, m.at);
  });
  await query("update members set email_bounced_at = null");
}

test("Confirm with nobody missing anything and no bounces, each box says so", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  await noAlumniStatus();
  await nothingToFix();
  await signIn(context, officer.email);
  await openProfiles(page);

  await expect(
    missingBox(page).getByText(
      "Every profile has the fields your chapter asks for.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    bouncesBox(page).getByText("No emails are bouncing.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await shot(page, testInfo, "nothing-to-fix");
});

const chips = (page: Page) => page.getByRole("button", { name: /, remove$/ });
const chipNamed = (page: Page, name: string) =>
  page.getByRole("button", { name: `${name}, remove`, exact: true });

/**
 * A chapter that leaves a status out, with three members told apart by a
 * shared search word: one missing a phone, one missing nothing that the link
 * would show them for, and one missing a phone in the left-out status.
 */
async function leftOutScene() {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const first = await status("Current");
  const last = ALUMNI;
  const t = tag();
  const gap = await makeMember({
    lastName: `Gap${t}`,
    typeId: first.id,
    birthday: [3, 18],
  });
  const whole = await makeMember({
    lastName: `Whole${t}`,
    typeId: first.id,
    phone: PHONE,
    birthday: [3, 18],
  });
  const past = await makeMember({
    lastName: `Past${t}`,
    typeId: last.id,
    birthday: [3, 18],
  });
  /** Of the three, exactly these have a row. */
  const listed = async (page: Page, ...shown: { lastName: string }[]) => {
    for (const m of [gap, whole, past]) {
      await expect(row(page, `Pat ${m.lastName}`)).toHaveCount(
        shown.includes(m) ? 1 : 0,
      );
    }
  };
  const fixFromProfiles = async (page: Page) => {
    await openProfiles(page);
    await click(
      missingBox(page).getByRole("link", { name: "Fix in Membership" }),
    );
    await expect(chips(page).first()).toBeVisible();
    await searchField(page).fill(t);
  };
  return { officer, last, t, gap, whole, past, listed, fixFromProfiles };
}

test("Confirm Fix in Membership from Missing fields shows a chip for the field and one for the status left out, and either comes off on its own", async ({
  context,
  page,
}, testInfo) => {
  const s = await leftOutScene();
  await signIn(context, s.officer.email);
  await s.fixFromProfiles(page);
  const missing = chipNamed(page, "Missing any field");
  const notStatus = chipNamed(page, `Status isn't ${s.last.name}`);

  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).nth(0)).toHaveText("Missing any field");
  await expect(chips(page).nth(1)).toHaveText(`Status isn't ${s.last.name}`);
  await s.listed(page, s.gap);
  await shot(page, testInfo, "membership-two-chips");

  // Alumni who are missing a field show too.
  await click(notStatus);
  await expect(chips(page)).toHaveCount(1);
  await expect(missing).toBeVisible();
  await s.listed(page, s.gap, s.past);

  // Everyone but alumni shows.
  await s.fixFromProfiles(page);
  await click(missing);
  await expect(chips(page)).toHaveCount(1);
  await expect(notStatus).toBeVisible();
  await s.listed(page, s.gap, s.whole);

  // The link for one field leaves the status out too.
  await page.goto(`${TABLE}?missing=${await fieldId("phone")}`);
  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).nth(0)).toHaveText(/^Missing (contact )?phone$/i);
  await expect(notStatus).toBeVisible();
});

test("Confirm the two chips from Missing fields aren't counted or shown by Filter, stay through Clear all, go with Clear filters and aren't kept in a saved filter", async ({
  context,
  page,
}, testInfo) => {
  const s = await leftOutScene();
  await bounce(s.gap.id);
  await signIn(context, s.officer.email);
  await s.fixFromProfiles(page);
  const missing = chipNamed(page, "Missing any field");
  const notStatus = chipNamed(page, `Status isn't ${s.last.name}`);
  const bounces = chipNamed(page, "Email bounces");
  const filterButton = page.getByRole("button", { name: /^Filter/ });

  await expect(chips(page)).toHaveCount(2);
  await expect(filterButton).toHaveAccessibleName("Filter");

  let panel = await openPanel(page, "Filter");
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(panel.getByRole("combobox", { name: "Column" })).toHaveCount(0);
  await expect(panel.getByText(/missing/i)).toHaveCount(0);
  await expect(panel.getByText(s.last.name)).toHaveCount(0);
  await click(panel.getByRole("checkbox", { name: "Email bounces" }));
  await closePanel(page);
  await expect(bounces).toBeVisible();
  await expect(chips(page)).toHaveCount(3);
  await expect(filterButton).toHaveAccessibleName(/^Filter\s*1$/);

  const saved = `Saved ${s.t}`;
  panel = await openPanel(page, "Filter");
  await click(control(panel, "Save this filter"));
  const save = page.getByRole("dialog").last();
  await save.getByRole("textbox", { name: "Name" }).fill(saved);
  await click(save.getByRole("button", { name: "Save filter" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  panel = await openPanel(page, "Filter");
  await click(control(panel, "Clear all").first());
  await closePanel(page);
  await expect(bounces).toHaveCount(0);
  await expect(missing).toBeVisible();
  await expect(notStatus).toBeVisible();
  await s.listed(page, s.gap);

  await click(control(page, "Clear filters"));
  await expect(chips(page)).toHaveCount(0);
  await s.listed(page, s.gap, s.whole, s.past);

  await openTable(page, s.t);
  panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Saved filters" }), saved);
  await closePanel(page);
  await expect(bounces).toBeVisible();
  await expect(chips(page)).toHaveCount(1);
  await s.listed(page, s.gap);
  await shot(page, testInfo, "saved-without-link-chips");
});

test("Confirm with no status left out, Fix in Membership from Missing fields shows only the chip for the field", async ({
  context,
  page,
}) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const only = await status("Graduate");
  const member = await memberWithoutPhone("Kept", only.id);
  await signIn(context, officer.email);

  await noAlumniStatus();
  await openProfiles(page);
  await click(
    missingBox(page).getByRole("link", { name: "Fix in Membership" }),
  );
  await expect(chipNamed(page, "Missing any field")).toBeVisible();
  await expect(chips(page)).toHaveCount(1);
  await searchField(page).fill(member.lastName);
  await expect(row(page, `Pat ${member.lastName}`)).toBeVisible();
});

test("Confirm Overview's Missing fields row says how many members and who isn't counted, and is the number alone when nobody is left out", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  // Made first, so that their own blank phone is filled in with the rest.
  const officer = await officerWith(...VIEWS);
  const first = await status("Current");
  const last = ALUMNI;
  await nothingToFix();
  await memberWithoutPhone("First", first.id);
  await memberWithoutPhone("Past", last.id);
  await signIn(context, officer.email);
  const box = main(page).getByRole("region", { name: /^Profiles/ });
  const others = `not counting ${last.plural.toLowerCase()}`;

  await page.goto("/reports");
  await expect(box).toContainText(
    new RegExp(`Missing fields\\s*1 member, ${escaped(others)}`),
  );
  // Bounces count everyone, so that row stays a number alone.
  await expect(box).toContainText(/Email bounces\s*0(?!\d|\s*member)/);
  await shot(page, testInfo, "one-member");

  await memberWithoutPhone("Second", first.id);
  await page.goto("/reports");
  await expect(box).toContainText(
    new RegExp(`Missing fields\\s*2 members, ${escaped(others)}`),
  );

  await noAlumniStatus();
  await page.goto("/reports");
  // The number alone: no "members" after it and nobody said to be left out. The
  // box's own link also says "members", so only this row is read.
  await expect(box).toContainText(/Missing fields\s*3(?!\d|\s*member|,)/);
  await expect(box).not.toContainText(/not counting/);
});

test("Confirm with only members of the left-out status missing anything, Missing fields says everyone else has the fields", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  const last = ALUMNI;
  await nothingToFix();
  await memberWithoutPhone("Past", last.id);
  await signIn(context, officer.email);
  await openProfiles(page);

  await expect(
    missingBox(page).getByText(
      `Everyone except ${last.plural.toLowerCase()} has the fields your chapter asks for.`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText(/^Every profile has/)).toHaveCount(0);
  await shot(page, testInfo, "nothing-to-fix-but-left-out");
});

// The member's own profile reminds them of the fields the chapter asks for
// that they haven't filled in. The
// fields are renamed to Major and Hometown so the words are the ones on screen;
// afterEach deletes them.
async function askedFieldsNamed(...names: string[]) {
  const fields = [];
  for (const name of names) {
    const field = await makeField(name, { askDuringOnboarding: true });
    await query("update profile_fields set name = $2 where id = $1", [
      field.id,
      name,
    ]);
    fields.push({ ...field, name });
  }
  return fields;
}

const reminder = (page: Page) =>
  main(page)
    .getByRole("alert")
    .or(main(page).getByRole("status"))
    .filter({ hasText: /Add (your|\d+ details)/ });

test("Confirm a member missing one field the chapter asks for sees a flash on their own profile saying to add it, with an Edit profile link, and it goes once they fill it in", async ({
  context,
  page,
}, testInfo) => {
  const [major, hometown] = await askedFieldsNamed("Major", "Hometown");
  const me = await makeMember({
    lastName: `Reminded${tag()}`,
    phone: PHONE,
    birthday: [3, 18],
    signIn: true,
  });
  await answer(me.id, { [hometown!.id]: "Austin" });
  await signIn(context, me.email);

  await page.goto(`/members/${me.id}`);
  const flash = reminder(page);
  await expect(flash).toHaveText(
    /Add your major\. Your chapter asks every member for it\./,
  );
  await expect(flash.getByRole("link", { name: "Edit profile" })).toBeVisible();
  await shot(page, testInfo, "own-profile-one-field-missing");

  await answer(me.id, { [major!.id]: "Math" });
  await page.goto(`/members/${me.id}`);
  await expect(main(page).getByText(/Add your major/)).toHaveCount(0);
  await expect(reminder(page)).toHaveCount(0);
});

test("Confirm a member missing two fields sees one flash counting them and naming both in profile order", async ({
  context,
  page,
}, testInfo) => {
  await askedFieldsNamed("Major", "Hometown");
  const me = await makeMember({
    lastName: `Reminded${tag()}`,
    phone: PHONE,
    birthday: [3, 18],
    signIn: true,
  });
  await signIn(context, me.email);

  await page.goto(`/members/${me.id}`);
  const flash = reminder(page);
  await expect(flash).toHaveCount(1);
  await expect(flash).toHaveText(
    /Add 2 details your chapter asks for: major and hometown\./,
  );
  await expect(flash.getByRole("link", { name: "Edit profile" })).toBeVisible();
  await shot(page, testInfo, "own-profile-two-fields-missing");
});

test("Confirm another member's profile shows no such flash, even to someone who sees the same fields missing on their own", async ({
  context,
  page,
}) => {
  await askedFieldsNamed("Major", "Hometown");
  const first = await makeMember({
    lastName: `First${tag()}`,
    phone: PHONE,
    birthday: [3, 18],
    signIn: true,
  });
  const second = await makeMember({
    lastName: `Second${tag()}`,
    phone: PHONE,
    birthday: [3, 18],
  });
  await signIn(context, first.email);

  await page.goto(`/members/${first.id}`);
  await expect(reminder(page)).toHaveCount(1);

  await page.goto(`/members/${second.id}`);
  await expect(
    main(page)
      .getByRole("heading", { name: new RegExp(second.lastName) })
      .first(),
  ).toBeVisible();
  await expect(main(page).getByText(/Add (your|\d+ details)/)).toHaveCount(0);
  await expect(main(page).getByText(/Your chapter asks/)).toHaveCount(0);
});
