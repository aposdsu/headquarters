import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { sessions } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { markExpired } from "./invitations-helpers";
import {
  PASSWORD,
  acceptInvitation,
  acceptedAt,
  accountsFor,
  askForBirthday,
  button,
  buttonOrLink,
  changingFieldsTest,
  createAccountButton,
  email,
  expectStep,
  field,
  firstName,
  invitePerson,
  lastName,
  memberState,
  middleName,
  newLinkFor,
  openLink,
  ownPronouns,
  passwordField,
  phone,
  preferredName,
  pronouns,
  test,
} from "./onboarding-helpers";
import { makeField } from "./profile-fields-helpers";
import { click, shot } from "./shell-helpers";

// Accepting an invitation and onboarding, screens. The link is /invite/<token>;
// onboarding is /welcome/about, /welcome/contact and /welcome/details, with
// /welcome going to the step reached. `members.onboarding_step` is 1 (About
// you), 2 (Contact), 3 (Chapter details), or null for anyone not onboarding.
// The switched-off server is in onboarding.switches-off.spec.ts.

const EXPIRED = "This invitation has expired";
const USED = "This invitation was already used";
const ASK_AGAIN = "Ask an officer to send you a new one.";

const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
// Sign-in limits are per client address; each test sends its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

/** Loads the page in dark and then light mode; every load is checked with axe. */
async function checkBothModes(page: Page, path: string) {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(path);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(path);
}

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { name });

test("Confirm opening an invitation link and setting a password makes the person's account, links it to their member record, signs them in and starts onboarding", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await checkBothModes(page, invited.link);
  await expect(heading(page, /^Join .*HQ$/)).toBeVisible();
  await expect(page.getByText(invited.email)).toBeVisible();
  await expect(passwordField(page)).toHaveAccessibleDescription(/8/);
  await shot(page, testInfo, "invitation");

  await passwordField(page).fill(PASSWORD);
  await click(createAccountButton(page));
  await expectStep(page, "about");
  await shot(page, testInfo, "invitation-accepted");

  const made = await accountsFor(invited.email);
  expect(made).toHaveLength(1);
  const member = await memberState(invited.memberId);
  expect(member.account_id).toBe(made[0]!.id);
  expect(member.onboarding_step).toBe(1);
  expect(await acceptedAt(invited.memberId)).not.toBeNull();
  expect(
    await getDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, made[0]!.id)),
  ).not.toHaveLength(0);
});

test("Confirm the invitation page refuses a password shorter than 8 or longer than 128 characters and makes no account until it fits", async ({
  page,
}) => {
  const invited = await invitePerson();
  await openLink(page, invited.link);
  for (const bad of ["seven77", "x".repeat(129)]) {
    await passwordField(page).fill(bad);
    await click(createAccountButton(page));
    await expect(passwordField(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(new RegExp(`${invited.link}$`));
    expect(await accountsFor(invited.email)).toHaveLength(0);
  }
  await passwordField(page).fill("eight888");
  await click(createAccountButton(page));
  await expectStep(page, "about");
});

test("Confirm onboarding asks for names and pronouns, then phone and email, saves them, and only then opens home", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await checkBothModes(page, "/welcome/about");

  // No menu: only the app's name and a way out.
  const header = page.getByRole("banner");
  await expect(header.getByText(/HQ$/)).toBeVisible();
  await expect(buttonOrLink(page, "Sign out")).toBeVisible();
  await expect(button(page, "Open menu")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Events", exact: true }),
  ).toHaveCount(0);

  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await expect(firstName(page)).toHaveValue(invited.firstName);
  await expect(middleName(page)).toHaveValue("");
  await expect(lastName(page)).toHaveValue(invited.lastName);
  await expect(preferredName(page)).toHaveValue("");
  await expect(pronouns(page).locator("option")).toHaveText([
    "Choose your pronouns",
    "He/him",
    "She/her",
    "They/them",
    "Something else",
  ]);
  await expect(buttonOrLink(page, "Back")).toHaveCount(0);

  await firstName(page).fill("Alexandra");
  await middleName(page).fill("Quinn");
  await lastName(page).fill(`${invited.lastName}-Ray`);
  await preferredName(page).fill("Sasha");
  await expect(ownPronouns(page)).toHaveCount(0);
  await pronouns(page).selectOption({ label: "They/them" });
  await shot(page, testInfo, "onboarding-about");
  await click(button(page, "Add contact details"));

  await expectStep(page, "contact");
  await checkBothModes(page, "/welcome/contact");
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  await expect(email(page)).toHaveValue(invited.email);
  await expect(buttonOrLink(page, "Back")).toBeVisible();
  expect(await memberState(invited.memberId)).toMatchObject({
    first_name: "Alexandra",
    middle_name: "Quinn",
    last_name: `${invited.lastName}-Ray`,
    preferred_first_name: "Sasha",
    pronouns: "they/them",
    onboarding_step: 2,
  });

  const contactEmail = `contact-${invited.email}`;
  await phone(page).fill("(619) 555-0134");
  await email(page).fill(contactEmail);
  await shot(page, testInfo, "onboarding-contact");
  await click(button(page, "Go to HQ"));

  await expect(heading(page, "Home")).toBeVisible();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await shot(page, testInfo, "onboarding-done");
  expect(await memberState(invited.memberId)).toMatchObject({
    phone: "(619) 555-0134",
    email: contactEmail,
    onboarding_step: null,
  });
  // Finished for good: home stays home.
  await page.goto("/");
  await expect(heading(page, "Home")).toBeVisible();
});

test("Confirm middle name, preferred first name and pronouns can be left empty, but onboarding won't continue while a first name, last name, phone or email is empty", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);

  for (const required of [firstName(page), lastName(page)]) {
    const saved = await required.inputValue();
    await required.fill("");
    await click(button(page, "Add contact details"));
    await expect(required).toHaveAttribute("aria-invalid", "true");
    await expectStep(page, "about");
    expect((await memberState(invited.memberId)).onboarding_step).toBe(1);
    await required.fill(saved);
  }
  await click(button(page, "Add contact details"));
  await expectStep(page, "contact");

  await phone(page).fill("");
  await click(button(page, "Go to HQ"));
  await expect(phone(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, testInfo, "onboarding-required-empty");
  await expectStep(page, "contact");

  await phone(page).fill("(619) 555-0134");
  await email(page).fill("");
  await click(button(page, "Go to HQ"));
  await expect(email(page)).toHaveAttribute("aria-invalid", "true");
  await expectStep(page, "contact");
  expect((await memberState(invited.memberId)).onboarding_step).toBe(2);

  await email(page).fill(invited.email);
  await click(button(page, "Go to HQ"));
  await expect(heading(page, "Home")).toBeVisible();
  expect(await memberState(invited.memberId)).toMatchObject({
    middle_name: null,
    preferred_first_name: null,
    pronouns: null,
    onboarding_step: null,
  });
});

test("Confirm home and every other signed-in page send a new member to the onboarding step they've reached, and a later step can't be opened early", async ({
  page,
}) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  for (const path of [
    "/",
    "/events",
    "/settings/account",
    "/welcome",
    "/welcome/contact",
    "/welcome/details",
  ]) {
    await page.goto(path);
    await expectStep(page, "about");
  }

  await click(button(page, "Add contact details"));
  await expectStep(page, "contact");
  for (const path of ["/", "/events", "/welcome", "/welcome/details"]) {
    await page.goto(path);
    await expectStep(page, "contact");
  }
  // An earlier step stays open.
  await page.goto("/welcome/about");
  await expectStep(page, "about");
});

test("Confirm a member who signs out halfway through onboarding returns to the step they reached, with what they saved filled in, when they sign in again", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await middleName(page).fill("Quinn");
  await preferredName(page).fill("Sky");
  await pronouns(page).selectOption({ label: "Something else" });
  await ownPronouns(page).fill("ze/zir");
  await click(button(page, "Add contact details"));
  await expectStep(page, "contact");
  expect((await memberState(invited.memberId)).pronouns).toBe("ze/zir");

  await click(buttonOrLink(page, "Sign out"));
  await expect(heading(page, "Sign in to APO HQ")).toBeVisible();
  await page.getByLabel("Email").fill(invited.email);
  await passwordField(page).fill(PASSWORD);
  await click(button(page, "Sign in"));
  await expectStep(page, "contact");
  await expect(email(page)).toHaveValue(invited.email);

  await click(buttonOrLink(page, "Back"));
  await expectStep(page, "about");
  await expect(firstName(page)).toHaveValue(invited.firstName);
  await expect(middleName(page)).toHaveValue("Quinn");
  await expect(lastName(page)).toHaveValue(invited.lastName);
  await expect(preferredName(page)).toHaveValue("Sky");
  await expect(pronouns(page).locator("option:checked")).toHaveText(
    "Something else",
  );
  await expect(ownPronouns(page)).toHaveValue("ze/zir");
  await shot(page, testInfo, "onboarding-returned");
});

changingFieldsTest(
  "Confirm onboarding asks for every field the chapter asks during onboarding, with a birthday as Month and Day, and won't finish until each is filled in",
  async ({ page }, testInfo) => {
    const major = await makeField("Major", { askDuringOnboarding: true });
    await askForBirthday();
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);

    await expect(page.getByText("Step 1 of 3")).toBeVisible();
    await click(button(page, "Add contact details"));
    await expectStep(page, "contact");
    await expect(page.getByText("Step 2 of 3")).toBeVisible();
    await phone(page).fill("(619) 555-0134");
    await click(button(page, "Add chapter details"));

    await expectStep(page, "details");
    await checkBothModes(page, "/welcome/details");
    await expect(page.getByText("Step 3 of 3")).toBeVisible();
    await expect(buttonOrLink(page, "Back")).toBeVisible();
    const majorField = field(page, new RegExp(`^${major.name}`));
    const month = page.getByLabel("Month", { exact: true });
    const day = page.getByLabel("Day", { exact: true });
    // Asked on the earlier steps, so not again here.
    for (const asked of [firstName(page), phone(page), email(page)])
      await expect(asked).toHaveCount(0);

    await click(button(page, "Go to HQ"));
    await expect(majorField).toHaveAttribute("aria-invalid", "true");
    await expect(month).toHaveAttribute("aria-invalid", "true");
    await expectStep(page, "details");

    await majorField.fill("Marine biology");
    await click(button(page, "Go to HQ"));
    await expect(month).toHaveAttribute("aria-invalid", "true");
    await expectStep(page, "details");
    expect((await memberState(invited.memberId)).onboarding_step).toBe(3);

    await month.selectOption({ label: "March" });
    await day.selectOption({ label: "18" });
    await shot(page, testInfo, "onboarding-chapter-details");
    await click(button(page, "Go to HQ"));
    await expect(heading(page, "Home")).toBeVisible();

    expect(await memberState(invited.memberId)).toMatchObject({
      birthday_month: 3,
      birthday_day: 18,
      onboarding_step: null,
    });
    const { rows } = await getDb().$client.query(
      "select value from profile_answers where member_id = $1 and field_id = $2",
      [invited.memberId, major.id],
    );
    expect(rows).toEqual([{ value: "Marine biology" }]);
  },
);

test("Confirm an expired, replaced or unknown invitation link says it has expired and to ask an officer for a new one", async ({
  page,
}, testInfo) => {
  const expired = await invitePerson();
  await markExpired(expired.memberId);
  const replaced = await invitePerson();
  await newLinkFor(replaced.memberId);

  for (const link of [
    expired.link,
    replaced.link,
    "/invite/nobody-made-this-link",
  ]) {
    await page.goto(link);
    await expect(heading(page, EXPIRED)).toBeVisible();
    await expect(page.getByText(ASK_AGAIN)).toBeVisible();
    await expect(passwordField(page)).toHaveCount(0);
    await expect(buttonOrLink(page, "Sign in")).toHaveCount(0);
  }
  await shot(page, testInfo, "invitation-expired");
  expect(await accountsFor(expired.email)).toHaveLength(0);
  expect(await accountsFor(replaced.email)).toHaveLength(0);
});

test("Confirm a link that expires while its page is open makes no account", async ({
  page,
}) => {
  const invited = await invitePerson();
  await openLink(page, invited.link);
  await passwordField(page).fill(PASSWORD);
  await markExpired(invited.memberId);
  await click(createAccountButton(page));
  await expect(page.getByText(/expired/i).first()).toBeVisible();
  expect(await accountsFor(invited.email)).toHaveLength(0);
  expect((await memberState(invited.memberId)).account_id).toBeNull();
});

test("Confirm a used invitation link says it was already used and to ask an officer for a new one, and its Sign in button opens the sign-in screen", async ({
  context,
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await context.clearCookies();

  await page.goto(invited.link);
  await expect(heading(page, USED)).toBeVisible();
  await expect(page.getByText(ASK_AGAIN)).toBeVisible();
  await expect(passwordField(page)).toHaveCount(0);
  await shot(page, testInfo, "invitation-used");
  await click(buttonOrLink(page, "Sign in"));
  await expect(heading(page, "Sign in to APO HQ")).toBeVisible();
  expect(await accountsFor(invited.email)).toHaveLength(1);
});
