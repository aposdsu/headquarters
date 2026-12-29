import { randomInt } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  acceptInvitation,
  button,
  expectStep,
  goToAppButton,
  invitePerson,
  memberState,
  phone as contactPhone,
  test as onboardingTest,
} from "./onboarding-helpers";
import {
  TABLE,
  main,
  officerWith,
  query,
  signInAndOpen,
  cell,
  openText,
  row,
  saveButton,
  startEditing,
} from "./officer-table-helpers";
import { makeMember, searchField, tag } from "./roster-helpers";
import { click, control, isPhone, shot } from "./shell-helpers";

// A member's phone has one standard form, +1 (619) 555-0134, wherever it's
// typed or read. These are the screens; phone-numbers.test.ts has what the
// server accepts, refuses and hands out.

const STANDARD = "+1 (619) 555-0134";
const HELP = `Format: ${STANDARD}`;
const REFUSED = `Use 10 digits, like ${STANDARD}. Outside the US, start with + and the country code.`;

/** A US number no other test has, as digits and in the standard form. */
function ownNumber() {
  const local = String(randomInt(10_000_000)).padStart(7, "0");
  const [exchange, line] = [local.slice(0, 3), local.slice(3)];
  return {
    digits: `619${local}`,
    dotted: `619.${exchange}.${line}`,
    standard: `+1 (619) ${exchange}-${line}`,
  };
}

const storedPhone = async (id: string) =>
  (
    await query<{ phone: string | null }>(
      "select phone from members where id = $1",
      [id],
    )
  )[0]!.phone;

/**
 * The field explains the format and asks for the telephone keypad. It offers
 * the browser's own number only where the number is the member's own: on an
 * officer's screens it is somebody else's, so autofill is off there.
 */
async function expectPhoneField(
  page: Page,
  field: Locator,
  whose: "own" | "another member's",
) {
  await expect(field).toHaveAccessibleDescription(
    /Format: \+1 \(619\) 555-0134/,
  );
  await expect(page.getByText(HELP).first()).toBeVisible();
  await expect(field).toHaveAttribute("inputmode", "tel");
  await expect(field).toHaveAttribute(
    "autocomplete",
    whose === "own" ? /(^| )tel$/ : "off",
  );
}

/** Types key by key into the emptied field, as a person would. */
async function type(field: Locator, text: string) {
  await field.fill("");
  await field.pressSequentially(text);
}

const caretAt = (field: Locator, at: number) =>
  field.evaluate((el, n) => {
    const input = el as HTMLInputElement;
    input.focus();
    input.setSelectionRange(n, n);
  }, at);

onboardingTest(
  "Confirm the Contact step explains the phone format, formats a typed or pasted number as it goes in, refuses one that's too short and saves the standard form",
  async ({ page, context }, testInfo) => {
    onboardingTest.skip(
      !isPhone(page),
      "A member's screen; one width shows it.",
    );
    // Sign-in limits are per client address; each test sends its own.
    await context.setExtraHTTPHeaders({
      "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`,
    });
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    await click(button(page, "Add contact details"));
    await expectStep(page, "contact");
    const field = contactPhone(page);

    await expectPhoneField(page, field, "own");
    await expect(field).toHaveAccessibleDescription(
      /Every member can see it\./,
    );
    await expect(field).toHaveValue("");

    for (const typed of ["6195550134", "619-555-0134", "1 619 555 0134"]) {
      await type(field, typed);
      await expect(field, `typing ${typed}`).toHaveValue(STANDARD);
    }
    // All at once, as a paste or the browser's own autofill puts it in.
    for (const pasted of [
      "6195550134",
      "619.555.0134",
      "(619) 555-0134",
      "16195550134",
      "+16195550134",
      "+1 619 555 0134",
    ]) {
      await field.fill("");
      await field.fill(pasted);
      await expect(field, `pasting ${pasted}`).toHaveValue(STANDARD);
    }
    // Another country's number stays as it was typed.
    await type(field, "+44 20 7946 0958");
    await expect(field).toHaveValue("+44 20 7946 0958");

    await type(field, "5550134");
    await click(await goToAppButton(page));
    await expect(page.getByText(REFUSED)).toBeVisible();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    expect((await memberState(invited.memberId)).phone).toBeNull();

    await type(field, "619.555.0134");
    await shot(page, testInfo, "phone-on-contact-step");
    await click(await goToAppButton(page));
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
    expect((await memberState(invited.memberId)).phone).toBe(STANDARD);
  },
);

test("Confirm editing inside a formatted phone number keeps the caret in place, Backspace over a bracket, space or dash deletes the digit before it, and an emptied field stays empty", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "A member's screen; one width shows it.");
  const me = await makeMember({ lastName: `Caret${tag()}`, signIn: true });
  await signIn(context, me.email);
  await page.goto(`/members/${me.id}/edit`);
  const field = page.getByRole("textbox", { name: /phone/i });
  await field.pressSequentially("6195550134");
  await expect(field).toHaveValue(STANDARD);

  // Where the caret goes, then the digit typed after one Backspace there. The
  // new digit lands in the old one's place only if the caret stayed.
  for (const [at, typed, then] of [
    [11, "7", "+1 (619) 575-0134"], // after a digit in the middle
    [8, "8", "+1 (618) 575-0134"], // after the closing bracket
    [9, "3", "+1 (613) 575-0134"], // after the space
    [13, "9", "+1 (613) 579-0134"], // after the dash
  ] as const) {
    await caretAt(field, at);
    await page.keyboard.press("Backspace");
    await page.keyboard.type(typed);
    await expect(field, `editing at ${at}`).toHaveValue(then);
  }

  await field.press("End");
  for (let i = 0; i < 10; i++) await field.press("Backspace");
  await expect(field).toHaveValue("");
});

test("Confirm a phone saved another way shows in the standard form with a call link, and Edit profile formats and saves a new one the same way", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "A member's screen; one width shows it.");
  const me = await makeMember({
    lastName: `Old${tag()}`,
    phone: "619.555.0134",
    signIn: true,
  });
  await signIn(context, me.email);
  await page.goto(`/members/${me.id}`);
  await expect(
    main(page).getByRole("link", { name: STANDARD, exact: true }),
  ).toHaveAttribute("href", "tel:+16195550134");
  await expect(main(page)).not.toContainText("619.555.0134");

  await click(control(main(page), /^Edit profile$/).first());
  const field = page.getByRole("textbox", { name: /phone/i });
  await expect(field).toHaveValue(STANDARD);
  await expectPhoneField(page, field, "own");
  await type(field, "8585550199");
  await expect(field).toHaveValue("+1 (858) 555-0199");
  await shot(page, testInfo, "phone-on-edit-profile");
  await click(page.getByRole("button", { name: "Save changes", exact: true }));
  await expect(page).toHaveURL(new RegExp(`/members/${me.id}$`));
  await expect(
    main(page).getByRole("link", { name: "+1 (858) 555-0199", exact: true }),
  ).toHaveAttribute("href", "tel:+18585550199");
  expect(await storedPhone(me.id)).toBe("+1 (858) 555-0199");
});

test("Confirm the officer table shows phones in the standard form, finds a member by the digits typed any way, and formats a number edited in a cell", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The table is edited in place on desktop only.");
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const number = ownNumber();
  const member = await makeMember({
    lastName: `Cell${t}`,
    phone: number.dotted,
  });
  const name = `Pat Cell${t}`;
  await signInAndOpen(page, officer, t);
  await expect(await cell(page, name, "Phone")).toContainText(number.standard);

  for (const search of [number.digits, number.dotted, number.standard]) {
    await page.goto(TABLE);
    await searchField(page).fill(search);
    await expect(row(page, name), `searching ${search}`).toBeVisible();
  }

  await startEditing(page);
  const field = await openText(page, name, "Phone");
  await expect(field).toHaveValue(number.standard);
  await expectPhoneField(page, field, "another member's");
  const next = ownNumber();
  await type(field, next.digits);
  await expect(field).toHaveValue(next.standard);
  await shot(page, testInfo, "phone-in-table-cell");
  await field.press("Enter");
  await expect(await cell(page, name, "Phone")).toHaveAccessibleName(
    new RegExp(`^${next.standard.replace(/[+()]/g, "\\$&")},? changed$`),
  );
  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await storedPhone(member.id)).toBe(next.standard);
});

test("Confirm the phone-width member edit page explains the format, formats the number as it's typed and saves the standard form", async ({
  page,
}) => {
  test.skip(!isPhone(page), "Desktop edits inside the table.");
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const member = await makeMember({ lastName: `Page${t}` });
  await signInAndOpen(page, officer, t);
  await page.goto(`${TABLE}/${member.id}`);
  const field = page.getByRole("textbox", { name: "Phone" });
  await expectPhoneField(page, field, "another member's");
  await type(field, "619-555-0134");
  await expect(field).toHaveValue(STANDARD);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`${TABLE}([?].*)?$`));
  expect(await storedPhone(member.id)).toBe(STANDARD);
});
