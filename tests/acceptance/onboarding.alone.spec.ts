import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import {
  acceptInvitation,
  askForBirthday,
  button,
  buttonOrLink,
  changingFieldsTest,
  checkBothModes,
  email,
  expectStep,
  field,
  firstName,
  goToAppButton,
  heading,
  invitePerson,
  memberState,
  phone,
} from "./onboarding-helpers";
import { makeField, uncovered } from "./profile-fields-helpers";
import { click, isPhone, shot } from "./shell-helpers";

// A field asked during onboarding adds a step for every new member, so this runs
// apart from all other specs. The rest of onboarding is in onboarding.spec.ts.

// Sign-in limits are per client address; each test sends its own.
changingFieldsTest.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

const lowerFirst = (name: string) => name[0]!.toLowerCase() + name.slice(1);

changingFieldsTest(
  "Confirm onboarding asks for every field the chapter asks during onboarding, with a birthday as Month and Day, and won't finish until each is filled in, naming each empty one",
  async ({ page }, testInfo) => {
    const major = await makeField("Major", { askDuringOnboarding: true });
    const sdsuId = await makeField("SDSU ID", { askDuringOnboarding: true });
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
    const sdsuIdField = field(page, new RegExp(`^${sdsuId.name}`));
    const month = page.getByLabel("Month", { exact: true });
    const day = page.getByLabel("Day", { exact: true });
    // Asked on the earlier steps, so not again here.
    for (const asked of [firstName(page), phone(page), email(page)])
      await expect(asked).toHaveCount(0);

    await click(await goToAppButton(page));
    await expect(majorField).toHaveAttribute("aria-invalid", "true");
    await expect(month).toHaveAttribute("aria-invalid", "true");
    // An ordinary first word is lowercased; a name in capitals is kept as it is.
    await expect(
      page.getByText(`Enter your ${lowerFirst(major.name)}.`, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(`Enter your ${sdsuId.name}.`, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Choose the month and day of your birthday.", {
        exact: true,
      }),
    ).toBeVisible();
    await expectStep(page, "details");

    await majorField.fill("Marine biology");
    await sdsuIdField.fill("825000111");
    await click(await goToAppButton(page));
    await expect(month).toHaveAttribute("aria-invalid", "true");
    await expectStep(page, "details");
    expect((await memberState(invited.memberId)).onboarding_step).toBe(3);

    await month.selectOption({ label: "March" });
    await day.selectOption({ label: "18" });
    await shot(page, testInfo, "onboarding-chapter-details");
    await click(await goToAppButton(page));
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

changingFieldsTest(
  "Confirm a required field left empty behind the button bar on onboarding's last step is brought on screen with its message",
  async ({ page }, testInfo) => {
    const major = await makeField("Major", { askDuringOnboarding: true });
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    await click(button(page, "Add contact details"));
    await expectStep(page, "contact");
    await phone(page).fill("(619) 555-0134");
    await click(button(page, "Add chapter details"));
    await expectStep(page, "details");

    // A window that ends where the field does, so the field is inside it, where
    // focusing alone doesn't scroll, but under the bar fixed there on phones.
    const input = field(page, new RegExp(`^${major.name}`));
    const bottom = await input.evaluate(
      (el) => el.getBoundingClientRect().bottom + window.scrollY,
    );
    await page.setViewportSize({
      width: page.viewportSize()!.width,
      height: Math.round(bottom),
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    if (isPhone(page)) {
      expect(await uncovered(input), "hidden before saving").toBe(false);
    }
    await click(await goToAppButton(page));

    const message = page.getByText(`Enter your ${lowerFirst(major.name)}.`);
    await expect
      .poll(() => uncovered(message), { message: "the message is on screen" })
      .toBe(true);
    expect(await uncovered(input), "the field is on screen").toBe(true);
    await expect(input).toBeFocused();
    await expectStep(page, "details");
    await shot(page, testInfo, "onboarding-refused-field");
  },
);
