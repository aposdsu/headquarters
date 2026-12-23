// The Profiles tab where a chapter-wide setting decides what it shows: the
// graduation order, which fields the chapter asks for, and a chapter with
// nothing to fix. These run apart from the rest and put everything back.
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  PHONE,
  PROFILES,
  bounce,
  bouncesBox,
  chooseField,
  fieldOptions,
  main,
  missingBox,
  rowFor,
  showAll,
} from "./missing-fields-helpers";
import { TABLE, officerWith, query, row } from "./officer-table-helpers";
import { answer, cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  makeAccountType,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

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

/** Replaces the graduation order with these statuses, for one test. */
async function graduationOrder(...typeIds: string[]) {
  const before = await query<{ id: string; graduation_place: number }>(
    "select id, graduation_place from account_types where graduation_place is not null",
  );
  restore.push(async () => {
    await query("update account_types set graduation_place = null");
    for (const t of before) {
      await query(
        "update account_types set graduation_place = $2 where id = $1",
        [t.id, t.graduation_place],
      );
    }
  });
  await query("update account_types set graduation_place = null");
  for (const [place, id] of typeIds.entries()) {
    await query(
      "update account_types set graduation_place = $2 where id = $1",
      [id, place],
    );
  }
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

test("Confirm members in the last status of the graduation order are left out of Missing fields, which says so, but not out of Email bounces", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const first = await status("Current");
  const last = await status("Graduate");
  await graduationOrder(first.id, last.id);
  const t = tag();
  const current = await makeMember({ lastName: `Now${t}`, typeId: first.id });
  const graduate = await makeMember({ lastName: `Past${t}`, typeId: last.id });
  await bounce(graduate.id);
  await signIn(context, officer.email);
  await openProfiles(page);
  const box = missingBox(page);
  const note = box.getByText(`${last.plural} aren't included.`, {
    exact: true,
  });

  await expect(note).toBeVisible();
  await showAll(page, box);
  await expect(rowFor(page, box, current)).toHaveCount(1);
  await expect(rowFor(page, box, graduate)).toHaveCount(0);
  await showAll(page, bouncesBox(page));
  await expect(rowFor(page, bouncesBox(page), graduate)).toHaveCount(1);
  await shot(page, testInfo, "last-status-left-out");

  // Membership lists the same people.
  await click(box.getByRole("link", { name: "Fix in Membership" }));
  await expect(
    page.getByRole("button", { name: "Missing any field, remove" }),
  ).toBeVisible();
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${current.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${graduate.lastName}`)).toHaveCount(0);

  // With one status in the order, nobody is left out.
  await query(
    "update account_types set graduation_place = null where id = $1",
    [first.id],
  );
  await openProfiles(page);
  await expect(main(page).getByText(/aren't included\./)).toHaveCount(0);
  await showAll(page, box);
  await expect(rowFor(page, box, graduate)).toHaveCount(1);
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
  const any = (await fieldOptions(page))[0]!.match(/\(([\d,]+)\)/)![1]!;
  const bounced = (
    await query<{ n: string }>(
      "select count(*) as n from members where removed_at is null and email_bounced_at is not null",
    )
  )[0]!.n;
  await expect(
    bouncesBox(page).getByText(bounced, { exact: true }).first(),
  ).toBeVisible();

  await page.goto("/reports");
  const box = main(page).getByRole("region", { name: /^Profiles/ });
  await expect(box).toContainText(
    new RegExp(`Missing fields\\s*${any}(?!\\d)`),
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
