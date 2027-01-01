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
import { enlarge } from "./large-text-helpers";
import {
  expectAddOnHeadingLine,
  expectAddUnderBox,
  expectBoxTitledOnce,
} from "./settings-box-helpers";
import { bodyText, main, makeMember, makeOfficer, tag } from "./roster-helpers";
import {
  LIST,
  answer,
  cleanUpFields,
  fieldRow,
  makeBoardOfficer,
  makeField,
  profileBody,
  uncovered,
} from "./profile-fields-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Profile fields, screens: the settings list and form, how fields show on
// profiles, and Edit profile. What the actions do (permissions, audit, edit
// rules, who may read an answer, the onboarding list) is in
// profile-fields.test.ts (Vitest); the switched-off server is in
// profile-fields.switches-off.spec.ts. The test that asks a new field during
// onboarding is in profile-fields.alone.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own fields (names with a random tag), members and officers
// and looks only at those. Fields a test made are deleted afterwards.
//
// Assumed on the screens, because no wording is approved for them: a field's
// row on the list is a link or button named by the field's name; its form has
// the labels "Name", "Kind", "Visibility", the radio groups "Who decides"
// ("The chapter", "Each member") and "Edit access", the checkbox "Ask for it
// during onboarding", and the buttons "Add field" / "Save field" and "Delete
// field…". The select on Edit profile is a button named "Who can see your
// <field name in lower case>", opening a menu of menu items.
//
// Manual checks: the 12px eye icon's size and colour, the select button's
// 8px gap and its height, the look of the list and form.

needsDatabase();
test.afterAll(cleanUpFields);

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await bodyText(page)).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
}

const profilePath = (id: string) => `/members/${id}`;
const editPath = (id: string) => `/members/${id}/edit`;

/** True when the field can't be typed in: no such control, or a disabled or read-only one. */
async function notEditable(page: Page, label: string) {
  const c = page.getByLabel(label, { exact: true });
  if ((await c.count()) === 0) return true;
  return c.first().evaluate((el) => {
    const e = el as HTMLInputElement;
    return (
      e.disabled || e.readOnly || e.getAttribute("aria-disabled") === "true"
    );
  });
}

test("Confirm the Profile fields list shows the built-in fields in order, each with its kind, who sees it, who decides and who edits it, and Name, Contact phone and Contact email marked Required", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await expect(
    page.getByRole("heading", { name: "Profile fields" }).first(),
  ).toBeVisible();
  await expect(control(main(page), "Add field").first()).toBeVisible();
  await shot(page, testInfo, "profile-fields-list");

  const text = await main(page).innerText();
  let at = -1;
  for (const name of [
    "Name",
    "Pronouns",
    "Contact phone",
    "Contact email",
    "Birthday",
    "Birth year",
    "Home address",
    "National ID",
    "Graduation class",
  ]) {
    const next = text.indexOf(name, at + 1);
    expect(next, `${name} comes after the one before it`).toBeGreaterThan(at);
    at = next;
  }
  // The fields taken from APOonline follow Graduation class.
  for (const name of [
    "Nickname",
    "Suffix",
    "Maiden name",
    "Chapter ID number",
    "Registered",
  ]) {
    expect(
      text.indexOf(name, at),
      `${name} is listed after Graduation class`,
    ).toBeGreaterThan(at);
  }
  expect(text).not.toMatch(/APOonline ID/);
  expect(text).not.toMatch(
    /Last signed in to APOonline|Registered on APOonline/,
  );

  const pronouns = main(page).getByText(
    "Short text · Every member · Each member chooses · The member and officers edit it",
  );
  await expect(pronouns.first()).toBeVisible();
  for (const name of ["Name", "Contact phone", "Contact email"]) {
    await expect(fieldRow(page, name).getByText("Required")).toBeVisible();
  }
  await expect(fieldRow(page, "Pronouns").getByText("Required")).toHaveCount(0);
});

test("Confirm Profile fields is titled once and its box keeps the name, with Add field on the group's heading line on tablet and desktop and under the box on a phone or with large text", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  const box = await expectBoxTitledOnce(page, "Profile fields");
  if (isPhone(page)) {
    await expectAddUnderBox(page, box, "Profile fields", "Add field");
    await shot(page, testInfo, "profile-fields-titled-once");
    return;
  }
  await expectAddOnHeadingLine(page, box, "Profile fields", "Add field");
  await shot(page, testInfo, "profile-fields-titled-once");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectAddOnHeadingLine(page, box, "Profile fields", "Add field");
  // Twice the text size leaves no room for the settings menu, and with it
  // goes the group's heading line.
  await enlarge(page, "page");
  await expectAddUnderBox(page, box, "Profile fields", "Add field");
  await shot(page, testInfo, "profile-fields-large-text");
});

test("Confirm a member without Change chapter settings can't open the Profile fields settings", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer(`NoSettings${tag()}`);
  await signIn(context, officer.email);
  await expectNoAccess(page, LIST);
});

test("Confirm a built-in field's form shows its name read only, and Name, Contact phone and Contact email always ask in onboarding", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(control(main(page), /^Contact phone/).first());
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Contact phone",
  );
  expect(await notEditable(page, "Name")).toBe(true);
  await expect(
    page.getByText(
      "This field comes with the app, so it can't be renamed or deleted.",
    ),
  ).toBeVisible();
  await expect(page.getByText("The app always asks for this.")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Ask for it during onboarding" }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete field…" })).toHaveCount(
    0,
  );
});

test("Confirm a profile shows another member only the fields set to Every member, officers also see an Officers field, nobody but the member and roster officers sees a private one, and no line or icon says who can see a field", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const open = await makeField("Open");
  const board = await makeField("Board", { visibility: "officers" });
  const secret = await makeField("Secret", { visibility: "private" });
  const subject = await makeMember({ lastName: `Subject${t}`, signIn: true });
  const plain = await makeMember({ lastName: `Plain${t}`, signIn: true });
  const boardOfficer = await makeBoardOfficer(`Board${t}`);
  const roster = await makeOfficer(`Roster${t}`);
  await answer(subject.id, {
    [open.id]: `open-${t}`,
    [board.id]: `board-${t}`,
    [secret.id]: `secret-${t}`,
  });

  // Another member: the open field only. The private and officers answers aren't in
  // the page or its data at all.
  await signIn(context, plain.email);
  let body = await profileBody(page, profilePath(subject.id));
  await expect(main(page).getByText(`open-${t}`)).toBeVisible();
  expect(body).toContain(`open-${t}`);
  expect(body).not.toContain(`board-${t}`);
  expect(body).not.toContain(`secret-${t}`);
  expect(body).not.toContain(board.name);
  expect(body).not.toContain(secret.name);
  await shot(page, testInfo, "profile-fields-another-member");
  await expect(page.getByLabel(/can see this/)).toHaveCount(0);

  // An officer: the officers field too, still not the private one, and no line about it.
  await context.clearCookies();
  await signIn(context, boardOfficer.email);
  body = await profileBody(page, profilePath(subject.id));
  expect(body).toContain(`board-${t}`);
  expect(body).not.toContain(`secret-${t}`);
  await expect(main(page).getByText(`board-${t}`)).toBeVisible();
  await expect(page.getByLabel(/can see this/)).toHaveCount(0);
  await expect(main(page).getByText(/can see this/)).toHaveCount(0);

  // An officer who manages the roster sees every field, with no line either.
  await context.clearCookies();
  await signIn(context, roster.email);
  body = await profileBody(page, profilePath(subject.id));
  for (const v of ["open", "board", "secret"])
    expect(body).toContain(`${v}-${t}`);
  await expect(main(page).getByText(`secret-${t}`)).toBeVisible();
  await expect(page.getByLabel(/can see this/)).toHaveCount(0);
  await expect(main(page).getByText(/can see this/)).toHaveCount(0);
});

test("Confirm on their own profile a member sees every field they filled in, a small eye icon after each field not everyone sees with a tooltip saying who can, and none after one every member sees", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const open = await makeField("Open");
  const board = await makeField("Board", { visibility: "officers" });
  const secret = await makeField("Secret", { visibility: "private" });
  const me = await makeMember({ lastName: `Own${t}`, signIn: true });
  await answer(me.id, {
    [open.id]: `open-${t}`,
    [board.id]: `board-${t}`,
    [secret.id]: `secret-${t}`,
  });

  await signIn(context, me.email);
  await page.goto(profilePath(me.id));
  const m = main(page);
  for (const v of ["open", "board", "secret"]) {
    await expect(m.getByText(`${v}-${t}`)).toBeVisible();
  }
  const officers = page.getByLabel("Only officers can see this");
  await expect(officers).toHaveCount(1);
  await officers.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "Only officers can see this",
  );
  const priv = page.getByLabel("Only you and roster officers can see this");
  // One for the private field and one for the full first name, which follows the same rule.
  await expect(priv.first()).toBeVisible();
  await shot(page, testInfo, "profile-fields-own");
  // The eye follows its value: it sits after the officers field's answer, and the open field has none.
  const openRow = m.getByText(`open-${t}`).locator("xpath=..");
  await expect(openRow.getByLabel(/can see this/)).toHaveCount(0);
});

test("Confirm a field each member decides starts from the chapter's choice on Edit profile with a Who can see select beside the field on desktop and under it on phones, and the choice made there changes who sees the answer", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const field = await makeField("Major", { whoDecides: "member" });
  const me = await makeMember({ lastName: `Chooser${t}`, signIn: true });
  const other = await makeMember({ lastName: `Other${t}`, signIn: true });
  await answer(me.id, { [field.id]: `bio-${t}` });
  const label = `Who can see your ${field.name.toLowerCase()}`;

  await signIn(context, me.email);
  await page.goto(editPath(me.id));
  const input = page.getByRole("textbox", { name: field.name, exact: true });
  await expect(input).toHaveValue(`bio-${t}`);
  const select = page.getByRole("button", { name: label });
  await expect(select).toBeVisible();
  await expect(select).toContainText("Every member");

  const a = (await input.boundingBox())!;
  const b = (await select.boundingBox())!;
  if (isPhone(page)) {
    expect(b.y, "under the field on phones").toBeGreaterThanOrEqual(
      a.y + a.height - 1,
    );
  } else {
    expect(
      b.x,
      "to the right of the field on tablet and desktop",
    ).toBeGreaterThanOrEqual(a.x + a.width - 1);
    expect(
      Math.abs(b.y + b.height / 2 - (a.y + a.height / 2)),
      "level with the field",
    ).toBeLessThan(a.height);
  }

  await click(select);
  for (const item of ["Every member", "Officers", "Only me"]) {
    await expect(page.getByRole("menuitem", { name: item })).toBeVisible();
  }
  await expect(
    page.getByText("Officers who manage the roster always see it."),
  ).toBeVisible();
  await shot(page, testInfo, "edit-profile-who-sees");
  await click(page.getByRole("menuitem", { name: "Only me" }));
  await expect(select).toContainText("Only me");
  await click(page.getByRole("button", { name: /^Save/ }));
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}$`));

  // The profile follows the choice.
  await page.goto(editPath(me.id));
  await expect(page.getByRole("button", { name: label })).toContainText(
    "Only me",
  );
  await context.clearCookies();
  await signIn(context, other.email);
  const body = await profileBody(page, profilePath(me.id));
  expect(body).not.toContain(`bio-${t}`);
});

test("Confirm a field the chapter decides has no select on Edit profile and says Every member sees this, set by the chapter", async ({
  context,
  page,
}) => {
  const me = await makeMember({
    lastName: `Fixed${tag()}`,
    signIn: true,
    phone: "555-0100",
  });
  await signIn(context, me.email);
  await page.goto(editPath(me.id));
  await expect(page.getByLabel(/phone/i).first()).toBeVisible();
  await expect(
    page.getByText("Every member sees this. Set by the chapter.").first(),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: /phone/i }).first(),
  ).toHaveAccessibleDescription(
    /Every member sees this\. Set by the chapter\./,
  );
  await expect(
    page.getByRole("button", { name: /^Who can see your (contact )?phone/i }),
  ).toHaveCount(0);
  // A field each member chooses does have one.
  await expect(
    page.getByRole("button", { name: /^Who can see your pronouns/i }),
  ).toBeVisible();
});

test("Confirm a member edits a field they may edit and it is saved and audited, while a field only officers edit is disabled for them and open to an officer who manages the roster, and a long-text field shows all 3 of its lines", async ({
  context,
  page,
}) => {
  const t = tag();
  const free = await makeField("Free");
  const locked = await makeField("Locked", { whoEdits: "only-officers" });
  const long = await makeField("Story", { kind: "paragraph" });
  const me = await makeMember({ lastName: `Editor${t}`, signIn: true });
  const roster = await makeOfficer(`Keeper${t}`);

  await signIn(context, me.email);
  await page.goto(editPath(me.id));
  const box = page.getByRole("textbox", { name: long.name, exact: true });
  // Every line shows, with nothing to scroll inside the box.
  await box.fill("One\nTwo\nThree");
  const heights = await box.evaluate(({ scrollHeight, clientHeight }) => ({
    scrollHeight,
    clientHeight,
  }));
  expect(
    heights.scrollHeight,
    `3 lines take ${heights.scrollHeight}px and the box shows ${heights.clientHeight}px`,
  ).toBeLessThanOrEqual(heights.clientHeight);
  await page
    .getByRole("textbox", { name: free.name, exact: true })
    .fill(`edited-${t}`);
  expect(await notEditable(page, locked.name)).toBe(true);
  await expect(
    page.getByText("Only officers can change this.").first(),
  ).toBeVisible();
  await click(page.getByRole("button", { name: /^Save/ }));
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}$`));
  await expect(main(page).getByText(`edited-${t}`)).toBeVisible();
  const { rows } = await getDb().$client.query(
    "select actor_member_id from audit_log where action = 'members.saveProfileAnswers' and record_id = $1",
    [me.id],
  );
  // One entry for each field that changed: Free and Story.
  expect(rows).toHaveLength(2);
  for (const r of rows) expect(r.actor_member_id).toBe(me.id);

  await context.clearCookies();
  await signIn(context, roster.email);
  await page.goto(editPath(me.id));
  expect(await notEditable(page, locked.name)).toBe(false);
  await page
    .getByRole("textbox", { name: locked.name, exact: true })
    .fill(`kept-${t}`);
  await click(page.getByRole("button", { name: /^Save/ }));
  await expect(page).toHaveURL(new RegExp(`${profilePath(me.id)}$`));
  await expect(main(page).getByText(`kept-${t}`)).toBeVisible();
});

test("Confirm nobody can edit Registered on Edit profile, and neither the APOonline ID nor the day someone last signed in there is on a profile or Edit profile", async ({
  context,
  page,
}) => {
  const t = tag();
  const me = await makeMember({ lastName: `Apo${t}`, signIn: true });
  const roster = await makeOfficer(`ApoKeeper${t}`);
  const apoId = `apo-id-${t}`;
  await getDb().$client.query(
    "update members set apoonline_id = $2 where id = $1",
    [me.id, apoId],
  );
  await getDb().$client.query(
    `insert into profile_answers (member_id, field_id, value)
     select $1, id, case key when 'registered-on-apoonline' then '2019-08-27' else '2011-11-30' end
     from profile_fields
     where key in ('registered-on-apoonline', 'last-signed-in-apoonline')`,
    [me.id],
  );
  for (const email of [me.email, roster.email]) {
    await context.clearCookies();
    await signIn(context, email);
    await page.goto(editPath(me.id));
    await expect(page.getByLabel(/preferred first name/i)).toBeVisible();
    expect(await notEditable(page, "Registered"), email).toBe(true);
    for (const path of [editPath(me.id), profilePath(me.id)]) {
      await page.goto(path);
      await expect(main(page).getByRole("heading").first()).toBeVisible();
      // The hint on a field only an import fills names the import, and is
      // the one place the source is named.
      const text = (await bodyText(page)).replaceAll(
        "Filled in by the APOonline import.",
        "",
      );
      expect(text, path).not.toMatch(/APOonline|\b2011\b/);
      expect(text, path).not.toContain(apoId);
    }
  }
  // The officer's view of the profile still has the day they registered.
  await expect(main(page)).toContainText("Registered");
  await expect(main(page)).toContainText("2019");
});

test("Confirm a member who saves a too-long answer from a field hidden behind the Save changes bar on Edit profile is brought to the field and its message, with what they typed kept", async ({
  context,
  page,
}, testInfo) => {
  const field = await makeField("Motto");
  const me = await makeMember({ lastName: `Long${tag()}`, signIn: true });
  const typed = "a".repeat(2001);

  await signIn(context, me.email);
  await page.goto(editPath(me.id));
  const input = page.getByRole("textbox", { name: field.name, exact: true });
  await input.fill(typed);
  // The field goes to the very bottom of the window: still inside it, so
  // focusing it alone doesn't scroll, but under the bars fixed there on phones.
  // Scrolled by distance, as a member scrolls by hand: scrollIntoView would
  // stop above the bars, which the page's scroll padding leaves room for.
  await input.evaluate((el) =>
    window.scrollBy({
      top: el.getBoundingClientRect().bottom - window.innerHeight,
      behavior: "instant",
    }),
  );
  if (isPhone(page)) {
    await expect
      .poll(
        () =>
          input.evaluate((el) =>
            Math.abs(el.getBoundingClientRect().bottom - window.innerHeight),
          ),
        { message: "the field is at the bottom of the window" },
      )
      .toBeLessThanOrEqual(1);
    expect(await uncovered(input), "hidden before saving").toBe(false);
  }
  await click(page.getByRole("button", { name: /^Save/ }));

  const message = page.getByText(
    `Keep the ${field.name.toLowerCase()} to 200 characters or fewer.`,
  );
  await expect(message).toBeVisible();
  await expect
    .poll(() => uncovered(message), { message: "the message is on screen" })
    .toBe(true);
  expect(await uncovered(input), "the field is on screen").toBe(true);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(typed);
  await shot(page, testInfo, "edit-profile-too-long");
});

test("Confirm half a birthday, or a preferred first name or own pronouns that are too long, saved from the bottom of Edit profile, brings the member to that box and its message", async ({
  context,
  page,
}) => {
  const me = await makeMember({ lastName: `Half${tag()}`, signIn: true });
  await signIn(context, me.email);
  await page.goto(editPath(me.id));

  /** Saves from the foot of the page and expects to be taken to the refusal. */
  async function refusedFromBelow(box: Locator, text: string) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    if (isPhone(page)) await expect(box).not.toBeInViewport();
    await click(page.getByRole("button", { name: /^Save/ }));
    await expect(box).toBeFocused();
    const message = page.getByText(text);
    await expect
      .poll(() => uncovered(message), { message: `"${text}" is on screen` })
      .toBe(true);
    expect(await uncovered(box), "the box is on screen").toBe(true);
  }

  // A month with no day.
  const month = page.getByLabel("Month", { exact: true });
  await month.selectOption({ index: 3 });
  const chosen = await month.inputValue();
  await refusedFromBelow(month, "Choose both the month and the day.");
  await expect(month).toHaveValue(chosen);

  await month.selectOption({ index: 0 });
  const preferred = page.getByLabel(/^Preferred first name/);
  const typed = "a".repeat(51);
  await preferred.fill(typed);
  await refusedFromBelow(
    preferred,
    "Keep the preferred first name to 50 characters or fewer.",
  );
  await expect(preferred).toHaveValue(typed);

  await preferred.fill("");
  await page.getByLabel(/^Pronouns/).selectOption({ label: "Something else" });
  const own = page.getByLabel(/^Your pronouns/);
  await own.fill("a".repeat(41));
  await refusedFromBelow(own, "Keep your pronouns to 40 characters or fewer.");
  await expect(own).toHaveValue("a".repeat(41));
});

test("Confirm a search for who sees a field that matches nothing says No results for what was typed", async ({
  context,
  page,
}, testInfo) => {
  const word = `zzqq${tag()}`;
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/profile-fields/new");
  await page
    .getByLabel("Visibility", { exact: true })
    .selectOption({ label: "Only some people…" });
  await page
    .getByRole("searchbox", {
      name: "Search account types, groups and positions",
    })
    .fill(word);
  await expect(
    page.getByText(`No results for "${word}".`, { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "no results when choosing who sees a field");
});
