import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { back, expectNoDialog } from "./discard-helpers";
import { followLinkAway, keepEditing } from "./leaving-helpers";
import { optionTexts } from "./select-helpers";
import {
  LAST_TERM,
  THIS_TERM,
  bodyText,
  choose,
  expectNoStage,
  givePosition,
  main,
  makeAccountType,
  makeMany,
  makeMember,
  makeOfficer,
  memberEntry,
  openTab,
  pickedColumn,
  searchField,
  tag,
  viewChoice,
} from "./roster-helpers";
import { applyFilter, chooseMany } from "./member-filters-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Member profiles and the roster, screens: tabs per account type with this
// term's count, "Officers" second, and the desktop's picked-member box holding
// the member's basics with "View profile" and "Close". The server side (name function, actions,
// permission) is in member-names-and-actions.test.ts; the switched-off
// server is in roster.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own members, account type and officers (roster-
// helpers.ts) and looks only at them. Seeded data is never changed.
//
// Not automated (QA checks by eye): the 96px photo circle on cards and the
// 128px avatar on desktop profiles, the 24px table avatar, the layout of
// the profile's columns, and the look of the marked row.
import {
  answers,
  closeAgain,
  openWithoutScripts,
  topOf,
} from "./first-drawing-helpers";

needsDatabase();

const profilePath = (id: string) => `/members/${id}`;

/** True when the row, card or an ancestor of the text is marked as the open one. */
async function isMarked(page: Page, name: string) {
  return page
    .getByText(name, { exact: false })
    .first()
    .evaluate((el) => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (
          node.hasAttribute("aria-current") ||
          node.getAttribute("aria-selected") === "true" ||
          node.getAttribute("aria-pressed") === "true" ||
          node.getAttribute("data-state") === "selected" ||
          node.getAttribute("data-selected") === "true"
        )
          return true;
        if (node.tagName === "MAIN") break;
      }
      return false;
    });
}

async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await bodyText(page)).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel(/preferred first name/i)).toHaveCount(0);
  await expect(page.getByLabel("First name", { exact: true })).toHaveCount(0);
}

test("Confirm the Members page groups members under a tab per status with this term's count, each by preferred first name or first name and last name with pronouns, and Officers second", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Zeta${t}`);
  const other = await makeAccountType(`Omega${t}`);
  await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    typeId: type.id,
  });
  await makeMember({ lastName: `Plain${t}`, typeId: type.id });
  // Last term's only: not in this term's count or list.
  await makeMember({
    lastName: `Past${t}`,
    typeId: type.id,
    termId: LAST_TERM,
  });
  await makeMember({ lastName: `Elsewhere${t}`, typeId: other.id });

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await expect(
    page.getByRole("heading", { name: "Members", level: 1 }),
  ).toBeVisible();

  // Officers is the second tab, after the first account type's.
  await expect(page.getByRole("tab").nth(1)).toHaveAccessibleName(/^Officers/);

  await openTab(page, new RegExp(`^Zeta${t}\\s*2$`));
  await expect(memberEntry(page, `Lex Quill${t}`)).toBeVisible();
  await expect(memberEntry(page, `Lex Quill${t}`)).toContainText("she/her");
  await expect(memberEntry(page, `Pat Plain${t}`)).toBeVisible();
  await expect(page.getByText(`Past${t}`)).toHaveCount(0);
  await expect(page.getByText(`Elsewhere${t}`)).toHaveCount(0);
  // The full first name is for the member and the roster's officers.
  await expect(page.getByText("Alexandra")).toHaveCount(0);
  await shot(page, testInfo, "members-by-status");

  await openTab(page, new RegExp(`^Omega${t}\\s*1$`));
  await expect(memberEntry(page, `Pat Elsewhere${t}`)).toBeVisible();
  await expect(page.getByText(`Lex Quill${t}`)).toHaveCount(0);
  expectNoStage(await bodyText(page));
});

test("Confirm a member finds someone by searching their name when 150 members are on the roster, on phones and desktop", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Crowd${t}`);
  await makeMany(`Many${t}`, 150, type.id);

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Crowd${t}\\s*150$`));
  await searchField(page).fill(`many${t}149`);
  await expect(memberEntry(page, `Pat Many${t}149`)).toBeVisible();
  await expect(page.getByText(`Many${t}148`)).toHaveCount(0);
  await expect(page.getByText(`Many${t}000`)).toHaveCount(0);
  await shot(page, testInfo, "members-search-150");

  await searchField(page).fill("");
  await searchField(page).fill(`Pat Many${t}075`);
  await expect(memberEntry(page, `Pat Many${t}075`)).toBeVisible();
});

test("Confirm switching to Cards shows each member as a card with name, pronouns and position and no phone or email, HQ remembers the choice, and a card opens the profile on phones or the picked box on desktop", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Cards${t}`);
  const lex = await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    phone: "555-0150",
    typeId: type.id,
  });
  await givePosition(lex.id, `Secretary ${t}`);
  await makeMember({ lastName: `Second${t}`, typeId: type.id });

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Cards${t}\\s*2$`));
  // List to start.
  await expect(viewChoice(page, "List")).toBeChecked();

  await click(viewChoice(page, "Cards"));
  await expect(viewChoice(page, "Cards")).toBeChecked();
  const card = page.getByRole("link", { name: new RegExp(`Lex Quill${t}`) });
  await expect(card).toBeVisible();
  await expect(card).toContainText("she/her");
  await expect(card).toContainText(`Secretary ${t}`);
  await expect(card).toContainText("LQ"); // the photo's initials
  const text = await card.innerText();
  expect(text).not.toContain("555-0150");
  expect(text).not.toContain(lex.email);
  // The tab says how many, so nothing over the cards repeats it.
  await expect(page.getByText("2 members", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "members-cards");

  // Remembered across a reload.
  await page.reload();
  await expect(viewChoice(page, "Cards")).toBeChecked();
  await openTab(page, new RegExp(`^Cards${t}\\s*2$`));
  await expect(card).toBeVisible();

  await click(card);
  if (isPhone(page)) {
    await expect(page).toHaveURL(new RegExp(`${profilePath(lex.id)}$`));
  } else {
    await expect(page).toHaveURL(/\/members(\?.*)?$/);
    await expect(pickedColumn(page)).toContainText(`Lex Quill${t}`);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  // And back to List, remembered too.
  await page.goto("/members");
  await click(viewChoice(page, "List"));
  await page.reload();
  await expect(viewChoice(page, "List")).toBeChecked();
});

test("Confirm clicking a row or a card on desktop marks it and opens a box with only the member's photo, name and pronouns, View profile and Close, with no drawer and no family details, and on phones a row opens the profile", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Pick${t}`);
  const lex = await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    typeId: type.id,
  });
  const sam = await makeMember({
    lastName: `Rowe${t}`,
    pronouns: "he/him",
    typeId: type.id,
  });

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Pick${t}\\s*2$`));

  if (isPhone(page)) {
    await click(page.getByText(`Lex Quill${t}`).first());
    await expect(page).toHaveURL(new RegExp(`${profilePath(lex.id)}$`));
    await expect(pickedColumn(page)).toHaveCount(0);
    return;
  }

  expect(await isMarked(page, `Lex Quill${t}`)).toBe(false);
  await click(page.getByText(`Lex Quill${t}`).first());
  const column = pickedColumn(page);
  await expect(column).toBeVisible();
  await expect(column).toContainText(`Lex Quill${t}`);
  await expect(column).toContainText("she/her");
  await expect(column.getByText("LQ")).toBeVisible(); // photo (initials)
  await expect(
    column
      .getByRole("link", { name: "View profile" })
      .or(column.getByRole("button", { name: "View profile" })),
  ).toBeVisible();
  await expect(column.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const boxText = await column.innerText();
  expect(boxText).not.toMatch(/famil|\bbig\b|\blittle\b|\blittles\b|\bline\b/i);
  expectNoStage(boxText);
  expect(boxText).not.toContain("Alexandra");
  expect(await isMarked(page, `Lex Quill${t}`)).toBe(true);
  await shot(page, testInfo, "members-picked");

  // Another row changes the box.
  await click(page.getByText(`Pat Rowe${t}`).first());
  await expect(column).toContainText(`Pat Rowe${t}`);
  await expect(column).toContainText("he/him");
  await expect(column).not.toContainText(`Lex Quill${t}`);
  expect(await isMarked(page, `Lex Quill${t}`)).toBe(false);
  expect(await isMarked(page, `Pat Rowe${t}`)).toBe(true);

  // View profile opens the member's own page.
  await click(
    column
      .getByRole("link", { name: "View profile" })
      .or(column.getByRole("button", { name: "View profile" })),
  );
  await expect(page).toHaveURL(new RegExp(`${profilePath(sam.id)}$`));

  // Close closes the box.
  await page.goto("/members");
  await openTab(page, new RegExp(`^Pick${t}\\s*2$`));
  await click(page.getByText(`Lex Quill${t}`).first());
  await click(pickedColumn(page).getByRole("button", { name: "Close" }));
  await expect(pickedColumn(page)).toHaveCount(0);
  expect(await isMarked(page, `Lex Quill${t}`)).toBe(false);

  // A card picks the member in the same way.
  await click(viewChoice(page, "Cards"));
  await click(page.getByRole("link", { name: new RegExp(`Pat Rowe${t}`) }));
  await expect(pickedColumn(page)).toContainText(`Pat Rowe${t}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Confirm Rows per page offers 25, 50, 100 and All on desktop, and All shows the whole list on one page; phones don't paginate", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Long${t}`);
  await makeMany(`Pager${t}`, 60, type.id);

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Long${t}\\s*60$`));

  if (isPhone(page)) {
    await expect(page.getByText("Rows per page")).toHaveCount(0);
    return;
  }

  const field = page.getByRole("combobox", { name: "Rows per page" });
  await expect(field).toBeVisible();
  expect(await optionTexts(field)).toEqual(["25", "50", "100", "All"]);

  const rows = page.getByRole("row", { name: new RegExp(`Pager${t}`) });
  await choose(page, "Rows per page", "25");
  await expect(rows).toHaveCount(25);
  await expect(page.getByText(/1.25 of 60/)).toBeVisible();

  await choose(page, "Rows per page", "All");
  await expect(rows).toHaveCount(60);
  await expect(page.getByText(/1.60 of 60/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
  await shot(page, testInfo, "members-rows-all");
});

test("Confirm another member's profile shows their name, pronouns, status and positions as labels, phone, email and birthday month and day, but not the full first name, no Stage and no lines about who can see a field", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Status${t}`);
  const lex = await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    phone: "555-0143",
    birthday: [3, 18],
    typeId: type.id,
  });
  await givePosition(lex.id, `Historian ${t}`);
  const plain = await makeMember({
    firstName: "Rowan",
    lastName: `Plain${t}`,
    typeId: type.id,
  });

  await signIn(context, SEEDED.plain);
  await page.goto(profilePath(lex.id));
  await expect(
    page.getByRole("heading", { name: `Lex Quill${t}`, level: 1 }),
  ).toBeVisible();
  const m = main(page);
  await expect(m.getByText("she/her").first()).toBeVisible();
  // The status is the label under the name, next to the positions.
  await expect(m.getByText(`Status${t}`).first()).toBeVisible();
  await expect(m.getByText(`Historian ${t}`).first()).toBeVisible();
  await expect(m.getByText("555-0143").first()).toBeVisible();
  await expect(m.getByText(lex.email).first()).toBeVisible();
  await expect(m.getByText("March 18").first()).toBeVisible();
  await shot(page, testInfo, "profile-of-another-member");

  const text = await bodyText(page);
  expect(text).not.toContain("Alexandra");
  expect(text).not.toContain("Full first name");
  expectNoStage(text);
  expect(text).not.toMatch(/Potential New Member,? then Active/i);
  // No eye icon and no line saying who can see a field, for anyone but the member.
  await expect(page.getByLabel(/can see this/)).toHaveCount(0);
  await expect(m.getByText(/can see this/)).toHaveCount(0);
  await expect(m.getByText("Officers", { exact: true })).toHaveCount(0);

  // A member with no preferred first name shows their first name.
  await page.goto(profilePath(plain.id));
  await expect(
    page.getByRole("heading", { name: `Rowan Plain${t}`, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Full first name")).toHaveCount(0);

  // Another member can't edit it.
  await expect(control(m, /^Edit profile$/)).toHaveCount(0);
  await expectRefused(page, `${profilePath(lex.id)}/edit`);
});

test("Confirm an officer with Manage the roster also sees the full first name on a profile, and nobody sees a line saying who can see a field", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Roster${t}`);
  const lex = await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    phone: "555-0144",
    birthday: [3, 18],
    typeId: type.id,
  });
  const officer = await makeOfficer(`Officer${t}`);

  await signIn(context, officer.email);
  await page.goto(profilePath(lex.id));
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: `Lex Quill${t}`, level: 1 }),
  ).toBeVisible();
  await expect(m.getByText("Full first name")).toBeVisible();
  await expect(m.getByText("Alexandra")).toBeVisible();
  await expect(m.getByText("March 18").first()).toBeVisible();
  await expect(m.getByText("555-0144").first()).toBeVisible();
  await shot(page, testInfo, "profile-as-officer");

  // No line under a field and no eye icon, officers included.
  await expect(page.getByLabel(/can see this/)).toHaveCount(0);
  await expect(m.getByText(/can see this/)).toHaveCount(0);
  await expect(m.getByText(/roster officers/)).toHaveCount(0);
  await expect(m.getByText("Officers", { exact: true })).toHaveCount(0);
  expectNoStage(await bodyText(page));

  // The officer can edit someone else's profile.
  await click(control(m, /^Edit .*profile$/).first());
  await expect(page).toHaveURL(new RegExp(`${profilePath(lex.id)}/edit$`));
  await expect(page.getByLabel(/preferred first name/i)).toHaveValue("Lex");
});

test("Confirm on their own profile a member sees a small eye icon after the full first name that says who can see it, as a tooltip and as its accessible name", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Own${t}`);
  const me = await makeMember({
    firstName: "Alexandra",
    preferredFirstName: "Lex",
    lastName: `Quill${t}`,
    pronouns: "she/her",
    signIn: true,
    typeId: type.id,
  });

  await signIn(context, me.email);
  await page.goto(profilePath(me.id));
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: `Lex Quill${t}`, level: 1 }),
  ).toBeVisible();
  await expect(m.getByText("Full first name")).toBeVisible();
  await expect(m.getByText("Alexandra")).toBeVisible();

  const eye = page.getByLabel("Only you and roster officers can see this");
  await expect(eye).toHaveCount(1);
  await expect(eye).toBeVisible();
  await eye.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "Only you and roster officers can see this",
  );
  await shot(page, testInfo, "profile-own-eye");

  // The member's own profile offers Edit profile, and no line about Officers.
  await expect(control(m, /^Edit profile$/).first()).toBeVisible();
  await expect(m.getByText("Officers", { exact: true })).toHaveCount(0);
  expectNoStage(await bodyText(page));
});

test("Confirm a member changes their own preferred first name, pronouns and phone on Edit profile and the new values show on the roster and their profile", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Edit${t}`);
  const me = await makeMember({
    firstName: "Alexandra",
    lastName: `Quill${t}`,
    signIn: true,
    typeId: type.id,
  });

  await signIn(context, me.email);
  await page.goto(profilePath(me.id));
  await click(control(main(page), /^Edit profile$/).first());
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}/edit$`));
  await expect(
    page.getByRole("heading", { name: /^Edit profile$/ }),
  ).toBeVisible();

  await page.getByLabel(/preferred first name/i).fill("Rowan");
  await choose(page, "Pronouns", "they/them");
  await page.getByLabel(/phone/i).fill("+1 (619) 555-0177");
  await shot(page, testInfo, "edit-profile");
  await click(page.getByRole("button", { name: /^Save/ }));
  // Edit profile opens the profile once it has saved; leaving earlier aborts the save.
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}$`));

  await page.goto(profilePath(me.id));
  await expect(
    page.getByRole("heading", { name: `Rowan Quill${t}`, level: 1 }),
  ).toBeVisible();
  await expect(main(page).getByText("they/them").first()).toBeVisible();
  await expect(main(page).getByText("+1 (619) 555-0177").first()).toBeVisible();
  // The full first name stays on file and on their own profile.
  await expect(main(page).getByText("Alexandra")).toBeVisible();

  await page.goto("/members");
  await openTab(page, new RegExp(`^Edit${t}\\s*1$`));
  await expect(memberEntry(page, `Rowan Quill${t}`)).toBeVisible();
  await expect(memberEntry(page, `Rowan Quill${t}`)).toContainText("they/them");
  await expect(page.getByText(`Alexandra Quill${t}`)).toHaveCount(0);

  const { rows } = await getDb().$client.query(
    "select first_name, preferred_first_name from members where id = $1",
    [me.id],
  );
  expect(rows[0]).toEqual({
    first_name: "Alexandra",
    preferred_first_name: "Rowan",
  });
});

test("Confirm an officer corrects a member's PNM class on Edit profile, and undoes it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's correction; one width shows it.");
  const t = tag();
  const type = await makeAccountType(`Class${t}`);
  const member = await makeMember({
    lastName: `Cl${t}`,
    typeId: type.id,
    termId: LAST_TERM,
  });
  const officer = await makeOfficer(`Fix${t}`);
  const workedOut = "Worked out by the app (Spring 2026)";
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const setClass = async (option: string) => {
    await page.goto(`${profilePath(member.id)}/edit`);
    await choose(page, "PNM class", option);
    await click(
      page.getByRole("button", { name: "Save changes", exact: true }),
    );
    await expect(page).toHaveURL(new RegExp(`${profilePath(member.id)}$`));
  };

  await signIn(context, officer.email);
  await page.goto(`${profilePath(member.id)}/edit`);
  const select = page.getByRole("combobox", { name: "PNM class" });
  await expect(select.locator("option:checked")).toHaveText(workedOut);
  expect((await optionTexts(select)).slice(0, 2)).toEqual([
    workedOut,
    "No PNM class",
  ]);

  await setClass("Fall 2026");
  await expect(timeline).toContainText("Fall 2026 PNM class");
  await shot(page, testInfo, "pnm-class-corrected");

  await setClass(workedOut);
  await expect(timeline).toContainText("Spring 2026 PNM class");
});

test("Confirm a member can save Edit profile again in the same visit, opened from their profile and gone back to", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "A member's screen; one width shows it.");
  const me = await makeMember({ lastName: `Twice${tag()}`, signIn: true });
  const profile = new RegExp(`${profilePath(me.id)}$`);
  const edit = new RegExp(`${profilePath(me.id)}/edit$`);
  const phone = page.getByRole("textbox", { name: /phone/i });
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  const openEdit = async () => {
    await click(control(main(page), /^Edit profile$/).first());
    await expect(page).toHaveURL(edit);
  };
  const saveNumber = async (number: string) => {
    await phone.fill(number);
    await click(save);
    await expect(page).toHaveURL(profile);
    await expect(main(page).getByText(number).first()).toBeVisible();
  };

  await signIn(context, me.email);
  await page.goto(profilePath(me.id));
  // From here on only links and Back, so what the app keeps of a page stays.
  await openEdit();
  await saveNumber("+1 (619) 555-0101");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await openEdit();
  await expect(phone).toHaveValue("+1 (619) 555-0101");
  await expect(save).toBeEnabled();
  // Nothing changed, so Cancel goes to the profile without asking.
  await click(
    page
      .getByRole("button", { name: "Cancel", exact: true })
      .filter({ visible: true }),
  );
  await expect(page).toHaveURL(profile);
  await expectNoDialog(page);

  await openEdit();
  await saveNumber("+1 (619) 555-0102");

  await back(page);
  await expect(page).toHaveURL(edit);
  await expect(save).toBeEnabled();
  await phone.fill("+1 (619) 555-0103");
  await followLinkAway(page);
  await keepEditing(page);
  await expect(page).toHaveURL(edit);
  await saveNumber("+1 (619) 555-0103");
});

test("Confirm an officer with Manage the roster adds a member by hand with a name and no email and a status for this term, and the member appears on the Members page", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Added${t}`);
  const officer = await makeOfficer(`Officer${t}`);

  await signIn(context, officer.email);
  await page.goto("/members");
  await click(control(page, /^Add member$/).first());
  await expect(page).toHaveURL(/\/members\/new$/);
  await expect(
    page.getByRole("heading", { name: "Add member" }).first(),
  ).toBeVisible();

  // Nothing is added until the name is there.
  await click(page.getByRole("button", { name: "Add member" }));
  await expect(page).toHaveURL(/\/members\/new$/);

  await page.getByLabel("First name", { exact: true }).fill("Robin");
  await page.getByLabel("Last name", { exact: true }).fill(`Vale${t}`);
  await choose(page, "Status", type.name);
  await shot(page, testInfo, "add-member");
  await click(page.getByRole("button", { name: "Add member" }));
  await expect(page).not.toHaveURL(/\/members\/new$/);

  await page.goto("/members");
  await openTab(page, new RegExp(`^Added${t}\\s*1$`));
  await expect(memberEntry(page, `Robin Vale${t}`)).toBeVisible();

  const { rows } = await getDb().$client.query(
    `select m.email, mat.term_id, mat.account_type_id from members m
       join member_account_types mat on mat.member_id = m.id
      where m.last_name = $1`,
    [`Vale${t}`],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].email).toBeNull();
  expect(rows[0].term_id).toBe(THIS_TERM);
  expect(rows[0].account_type_id).toBe(type.id);
});

test("Confirm a member without Manage the roster sees no Add member button and gets no access to the Add member address", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await expect(
    page.getByRole("heading", { name: "Members", level: 1 }),
  ).toBeVisible();
  await expect(control(page, /^Add member$/)).toHaveCount(0);
  await expectRefused(page, "/members/new");

  // A member who has a sign-in but no grants is refused the same way.
  await context.clearCookies();
  const t = tag();
  const other = await makeMember({ lastName: `Other${t}`, signIn: true });
  await signIn(context, other.email);
  await page.goto("/members");
  await expect(control(page, /^Add member$/)).toHaveCount(0);
  await expectRefused(page, "/members/new");
});

test("Confirm searching the Members page finds people on other tabs under In other tabs, after the open tab's matches, and offers Clear search when nobody matches", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const here = await makeAccountType(`Here${t}`);
  const there = await makeAccountType(`There${t}`);
  await makeMember({ lastName: `Seek${t}Near`, typeId: here.id });
  await makeMember({
    lastName: `Seek${t}Far`,
    pronouns: "she/her",
    typeId: there.id,
  });
  await makeMany(`Seek${t}Many`, 12, there.id);
  const near = `Pat Seek${t}Near`;
  const far = `Pat Seek${t}Far`;

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Here${t}\\s*1$`));

  const others = page.getByRole("heading", { name: "In other tabs" });
  const statusColumn = page.getByRole("columnheader", {
    name: "Status",
    exact: true,
  });
  const top = async (name: string) =>
    (await memberEntry(page, name).boundingBox())!.y;
  const headingTop = async () => (await others.boundingBox())!.y;
  // Searching leaves the open tab's count as it was.
  const tabUnchanged = () =>
    expect(
      page.getByRole("tab", { name: new RegExp(`^Here${t}\\s*1$`) }),
    ).toHaveAttribute("aria-selected", "true");
  const tables = main(page).getByRole("table");
  // Desktop: only the other tabs' table, the last one, has Status, after Name.
  const expectStatusColumn = async (count: number) => {
    await expect(tables).toHaveCount(count);
    await expect(statusColumn).toHaveCount(1);
    const columns = tables.last().getByRole("columnheader");
    await expect(columns.nth(0)).toHaveText("Name");
    await expect(columns.nth(1)).toHaveText("Status");
  };
  const expectUnderOthers = async () => {
    await expect(others).toBeVisible();
    await expect(memberEntry(page, far)).toBeVisible();
    expect(await top(far)).toBeGreaterThan(await headingTop());
    if (isPhone(page)) {
      await expect(
        memberEntry(page, far).getByText(new RegExp(`^${there.name} · `)),
      ).toBeVisible();
    } else {
      await expect(memberEntry(page, far)).toContainText(there.name);
    }
  };

  // Only someone on another tab matches.
  await searchField(page).fill(`Seek${t}Far`);
  await expectUnderOthers();
  await tabUnchanged();
  // Nobody in the open tab matches, so only the second box shows.
  await expect(memberEntry(page, near)).toHaveCount(0);
  await expect(
    page.getByText(/^No .* this term\.|^No members match/),
  ).toHaveCount(0);
  if (!isPhone(page)) await expectStatusColumn(1);
  await shot(page, testInfo, "members-search-other-tab");

  // The open tab's match comes first.
  await searchField(page).fill(`Seek${t}`);
  await expect(memberEntry(page, near)).toBeVisible();
  await expectUnderOthers();
  expect(await top(near)).toBeLessThan(await headingTop());
  if (!isPhone(page)) await expectStatusColumn(2);

  // Twelve on another tab: ten, then the rest added in place.
  await searchField(page).fill(`Seek${t}Many`);
  const found = main(page).getByRole("link", {
    name: new RegExp(`Seek${t}Many`),
  });
  await expect(found).toHaveCount(10);
  await expect(others.locator("..")).toContainText("12");
  await tabUnchanged();
  await click(main(page).getByRole("button", { name: "Show 2 more" }));
  await expect(found).toHaveCount(12);
  await expect(
    main(page).getByRole("button", { name: /^Show \d+ more$/ }),
  ).toHaveCount(0);

  await searchField(page).fill("");
  await expect(memberEntry(page, near)).toBeVisible();
  await expect(others).toHaveCount(0);
  await expect(statusColumn).toHaveCount(0);
  await expect(page.getByText(far)).toHaveCount(0);

  await searchField(page).fill(`Nobody${t}`);
  await expect(page.getByText(`No members match “Nobody${t}”.`)).toBeVisible();
  await expect(others).toHaveCount(0);
  await shot(page, testInfo, "members-search-nobody");
  await click(page.getByRole("button", { name: "Clear search" }));
  await expect(searchField(page)).toHaveValue("");
  // The pressed button is gone, so focus goes to the field, not the page.
  await expect(searchField(page)).toBeFocused();
  await expect(memberEntry(page, near)).toBeVisible();
});

/** The name boxes on Edit profile. */
const nameBoxes = (page: Page) => ({
  first: page.getByRole("textbox", { name: /^First name/ }),
  middle: page.getByRole("textbox", { name: /^Middle name/ }),
  last: page.getByRole("textbox", { name: /^Last name/ }),
  preferred: page.getByRole("textbox", { name: /^Preferred first name/ }),
});

const editProfilePath = (id: string) => `${profilePath(id)}/edit`;

const saveProfile = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes", exact: true }));

async function savedNames(id: string) {
  const { rows } = await getDb().$client.query(
    "select first_name, middle_name, last_name from members where id = $1",
    [id],
  );
  return rows[0] as {
    first_name: string;
    middle_name: string | null;
    last_name: string;
  };
}

/**
 * How many times these words show with one box: a line counts when its middle
 * is at or below the box's top and above the next box's top. That holds beside
 * the box on wider screens, where a wrapped line can start above it, and under
 * it on phones. Counted by place, since other fields further down say the same
 * words.
 */
async function linesBetween(
  page: Page,
  words: string | RegExp,
  above: Locator,
  below: Locator,
) {
  const from = (await above.boundingBox())!;
  const to = (await below.boundingBox())!;
  let found = 0;
  const matches = page
    .getByText(words, { exact: true })
    .filter({ visible: true });
  for (const line of await matches.all()) {
    const at = (await line.boundingBox())!;
    const middle = at.y + at.height / 2;
    if (middle >= from.y && middle < to.y) found++;
  }
  return found;
}

test("Confirm Edit profile starts with a Name section after the photo: first, middle, last and preferred first name, then pronouns", async ({
  context,
  page,
}, testInfo) => {
  const me = await makeMember({ lastName: `Order${tag()}`, signIn: true });
  await signIn(context, me.email);
  await page.goto(editProfilePath(me.id));

  const boxes = nameBoxes(page);
  const inOrder = [
    page.getByRole("button", { name: /^(Add|Change) photo/ }),
    page.getByRole("heading", { name: "Name", exact: true }),
    boxes.first,
    boxes.middle,
    boxes.last,
    boxes.preferred,
    page.getByRole("combobox", { name: /^Pronouns/ }),
    page.getByRole("heading", { name: "Contact", exact: true }),
  ];
  let y = 0;
  for (const part of inOrder) {
    await expect(part).toBeVisible();
    const at = (await part.boundingBox())!;
    expect(at.y, String(part)).toBeGreaterThan(y);
    y = at.y;
  }
  await expect(
    page.getByText("Shown everywhere in APO App.", { exact: true }),
  ).toBeVisible();
  await expect(boxes.first).toHaveValue("Pat");
  await expect(boxes.middle).toHaveValue("");
  await shot(page, testInfo, "edit profile name section");
});

test("Confirm a member corrects their own misspelled first and last name, and their profile and the member list show the new name", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Spelled${t}`);
  const me = await makeMember({
    firstName: "Jonh",
    lastName: `Smiht${t}`,
    signIn: true,
    typeId: type.id,
  });
  await signIn(context, me.email);
  await page.goto(editProfilePath(me.id));

  const boxes = nameBoxes(page);
  await boxes.first.fill("John");
  await boxes.last.fill(`Smith${t}`);
  await saveProfile(page);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}$`));
  await expect(
    page.getByRole("heading", { name: `John Smith${t}`, level: 1 }),
  ).toBeVisible();
  await shot(page, testInfo, "own name corrected");

  await page.goto("/members");
  await openTab(page, new RegExp(`^Spelled${t}\\s*1$`));
  await expect(memberEntry(page, `John Smith${t}`)).toBeVisible();
  await expect(page.getByText(`Jonh Smiht${t}`)).toHaveCount(0);
  expect(await savedNames(me.id)).toEqual({
    first_name: "John",
    middle_name: null,
    last_name: `Smith${t}`,
  });
});

test("Confirm an officer who manages members corrects someone else's name", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Fixer${t}`);
  const them = await makeMember({
    firstName: "Mraia",
    lastName: `Lopze${t}`,
  });
  await signIn(context, officer.email);
  await page.goto(editProfilePath(them.id));

  const boxes = nameBoxes(page);
  await boxes.first.fill("Maria");
  await boxes.middle.fill("Elena");
  await boxes.last.fill(`Lopez${t}`);
  await saveProfile(page);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `Maria Lopez${t}`, level: 1 }),
  ).toBeVisible();
  expect(await savedNames(them.id)).toEqual({
    first_name: "Maria",
    middle_name: "Elena",
    last_name: `Lopez${t}`,
  });
});

test("Confirm an emptied first or last name is refused with its message, the first one gets focus and nothing is saved", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const me = await makeMember({ lastName: `Blank${t}`, signIn: true });
  await signIn(context, me.email);
  await page.goto(editProfilePath(me.id));

  const boxes = nameBoxes(page);
  await boxes.first.fill("");
  await boxes.last.fill("");
  await saveProfile(page);
  await expect(
    page.getByText("Enter a first name.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Enter a last name.", { exact: true }),
  ).toBeVisible();
  await expect(boxes.first).toBeFocused();
  await shot(page, testInfo, "names left empty");
  await expect(page).toHaveURL(new RegExp(`${editProfilePath(me.id)}$`));
  expect(await savedNames(me.id)).toEqual({
    first_name: "Pat",
    middle_name: null,
    last_name: `Blank${t}`,
  });
});

test("Confirm who sees the middle name is always said under it, and under First name only while a preferred first name is filled in", async ({
  context,
  page,
}, testInfo) => {
  const me = await makeMember({ lastName: `Seen${tag()}`, signIn: true });
  await signIn(context, me.email);
  await page.goto(editProfilePath(me.id));

  const boxes = nameBoxes(page);
  await expect(boxes.preferred).toHaveValue("");
  const words = "Only you and officers who manage members see this.";
  const underFirst = () => linesBetween(page, words, boxes.first, boxes.middle);
  const underMiddle = () => linesBetween(page, words, boxes.middle, boxes.last);

  // The line is also read out with its box, as the box's description.
  const line = /Only you and officers who manage members see this\./;

  await expect.poll(underMiddle).toBe(1);
  expect(await underFirst()).toBe(0);
  await expect(boxes.middle).toHaveAccessibleDescription(line);
  await expect(boxes.first).not.toHaveAccessibleDescription(line);
  await boxes.preferred.fill("Jo");
  await expect.poll(underFirst).toBe(1);
  expect(await underMiddle()).toBe(1);
  await expect(boxes.first).toHaveAccessibleDescription(line);
  await expect(boxes.middle).toHaveAccessibleDescription(line);
  await shot(page, testInfo, "who sees the first name");
  await boxes.preferred.fill("");
  await expect.poll(underFirst).toBe(0);
  expect(await underMiddle()).toBe(1);
  await expect(boxes.first).not.toHaveAccessibleDescription(line);
  await expect(boxes.middle).toHaveAccessibleDescription(line);

  // A refused box is described by its error as well as the line.
  await boxes.middle.fill("a".repeat(51));
  await saveProfile(page);
  const error = "Keep the middle name to 50 characters or fewer.";
  await expect(page.getByText(error, { exact: true })).toBeVisible();
  await expect(boxes.middle).toHaveAccessibleDescription(line);
  await expect(boxes.middle).toHaveAccessibleDescription(
    /Keep the middle name to 50 characters or fewer\./,
  );
});

test("Confirm an officer is told who sees someone's middle name, and their first name once a preferred one is typed, by the member's first name", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Reader${t}`);
  const them = await makeMember({
    firstName: "Jordan",
    lastName: `Theirs${t}`,
  });
  await signIn(context, officer.email);
  await page.goto(editProfilePath(them.id));

  const boxes = nameBoxes(page);
  const words = "Only Jordan and officers who manage members see this.";
  await expect
    .poll(() => linesBetween(page, words, boxes.middle, boxes.last))
    .toBe(1);
  expect(await linesBetween(page, words, boxes.first, boxes.middle)).toBe(0);
  // Which name the line calls them by while the preferred one is unsaved
  // isn't settled, so either will do.
  await boxes.preferred.fill("Jo");
  await expect
    .poll(() =>
      linesBetween(
        page,
        /^Only (Jordan|Jo) and officers who manage members see this\.$/,
        boxes.first,
        boxes.middle,
      ),
    )
    .toBe(1);
});

test("Confirm the Members list on a phone and a tablet is drawn as rows before the page's scripts run, never as a computer's table, and the first member stays where they were drawn", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Sets the phone's and the tablet's widths itself.");
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  // More than a page of them: a computer's table pages at 50, rows don't.
  await makeMany(`Row${t}`, 55, type.id);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);

  for (const width of [390, 820]) {
    const { tab, runScripts } = await openWithoutScripts(
      context,
      `/members?tab=${type.id}&q=Row${t}`,
    );
    await tab.setViewportSize({ width, height: 900 });
    const m = main(tab);
    const first = m.getByRole("listitem").filter({ hasText: `Row${t}000` });
    // The member's link, in whichever layout is showing.
    const link = m.getByRole("link", { name: `Pat Row${t}000` });
    const expectRows = async () => {
      // Waits for the list itself before saying what it isn't.
      await expect(link).toBeVisible();
      await expect(m.getByRole("table"), `a table at ${width}px`).toHaveCount(
        0,
      );
      await expect(first, `rows at ${width}px`).toBeVisible();
      await expect(
        m.getByText("Rows per page").filter({ visible: true }),
      ).toHaveCount(0);
    };

    await expectRows();
    const drawnAt = await topOf(first);

    runScripts();
    // The running page writes the view into its address.
    await expect(tab).toHaveURL(/view=list/);

    await expectRows();
    expect(Math.abs((await topOf(first)) - drawnAt)).toBeLessThanOrEqual(1);
    await tab.close();
  }
});

test("Confirm the status tabs on a tablet are drawn with the same tabs and More before the page's scripts run as after, with none run off the page", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Sets the tablet's width itself.");
  const t = tag();
  // A long name, so the tabs can't all fit whatever else the database holds.
  await makeAccountType(`Zz honorary and visiting members ${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, reader.email);

  const { tab, runScripts } = await openWithoutScripts(context, "/members");
  await tab.setViewportSize({ width: 820, height: 1180 });
  const row = main(tab).getByRole("tablist", { name: "Members by status" });
  const names = () => row.getByRole("tab").allInnerTexts();
  const more = row.getByRole("tab", { name: "More" });

  await expect(more).toBeVisible();
  const drawn = await names();

  runScripts();
  const menu = tab.getByRole("menu");
  await answers(more, menu);
  await closeAgain(tab, menu);

  expect(await names()).toEqual(drawn);
});

test("Confirm the Members box says how many it found only while a search or a filter is on, in List and in Cards, and keeps its name", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Found${t}`);
  const held = await makeMember({ lastName: `Holder${t}`, typeId: type.id });
  await givePosition(held.id, `Historian ${t}`);
  await makeMember({ lastName: `Other${t}`, typeId: type.id });

  await signIn(context, SEEDED.plain);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Found${t}\\s*2$`));
  const box = main(page).getByRole("region", { name: "Members", exact: true });
  const counts = main(page).getByRole("heading", {
    name: /^[\d,]+ members?$/,
  });
  const entry = (name: string) => memberEntry(page, `Pat ${name}${t}`);

  for (const view of ["List", "Cards"] as const) {
    await click(viewChoice(page, view));
    await expect(entry("Other")).toBeVisible();
    await expect(box).toBeVisible();
    await expect(counts).toHaveCount(0);

    await searchField(page).fill(`Holder${t}`);
    await expect(entry("Other")).toHaveCount(0);
    await expect(counts).toHaveText("1 member");
    await expect(box.getByRole("heading", { name: "1 member" })).toBeVisible();
    await searchField(page).fill("");
    await expect(entry("Other")).toBeVisible();
    await expect(counts).toHaveCount(0);
  }

  await click(viewChoice(page, "List"));
  await chooseMany(page, "Position", [`Historian ${t}`]);
  await applyFilter(page);
  await expect(entry("Other")).toHaveCount(0);
  await expect(box.getByRole("heading", { name: "1 member" })).toBeVisible();
  await expect(counts).toHaveCount(1);
  await shot(page, testInfo, "members-found-count");
});
