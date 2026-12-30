import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { sessions } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { staticAppName } from "../../lib/reading-page.ts";
import { markExpired } from "./invitations-helpers";
import { expectGonePage, expectOnlyTitle } from "./title-helpers";
import {
  PASSWORD,
  acceptInvitation,
  acceptedAt,
  accountsFor,
  button,
  buttonOrLink,
  checkBothModes,
  createAccountButton,
  email,
  expectStep,
  goToAppButton,
  firstName,
  heading,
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
import { click, isPhone, shot } from "./shell-helpers";
import { clickReady } from "./events-calendar-helpers";
import { expectGone, plantDrafts, signOut } from "./sign-out-helpers";

// Accepting an invitation and onboarding, screens. The link is /invite/<token>;
// onboarding is /welcome/about, /welcome/contact and /welcome/details, with
// /welcome going to the step reached. `members.onboarding_step` is 1 (About
// you), 2 (Contact), 3 (Chapter details), or null for anyone not onboarding.
// The switched-off server is in onboarding.switches-off.spec.ts, and the fields
// the chapter asks for during onboarding are in onboarding.alone.spec.ts.

const EXPIRED = "This invitation has expired";
const USED = "You already have an account";
const USED_LINE =
  "Sign in with your email. It's the one your invitation went to, unless you've changed it since.";
const OPEN_NEWEST =
  "Open the newest invitation in your email. If that one doesn't work either, ask an officer to send another.";

const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
// Sign-in limits are per client address; each test sends its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

test("Confirm opening an invitation link and setting a password makes the person's account, links it to their member record, signs them in and starts onboarding", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await checkBothModes(page, invited.link);
  await expect(heading(page, /^Join .*App$/)).toBeVisible();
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

test("Confirm the invitation page refuses a password shorter than 8 or longer than 128 characters, saying which, and makes no account until it fits", async ({
  page,
}) => {
  const invited = await invitePerson();
  await openLink(page, invited.link);
  for (const [bad, says] of [
    ["seven77", "Use at least 8 characters."],
    ["x".repeat(129), "Keep the password to 128 characters or fewer."],
  ] as const) {
    await passwordField(page).fill(bad);
    await click(createAccountButton(page));
    await expect(passwordField(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(says, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${invited.link}$`));
    expect(await accountsFor(invited.email)).toHaveLength(0);
  }
  await passwordField(page).fill("eight888");
  await click(createAccountButton(page));
  await expectStep(page, "about");
});

test("Confirm onboarding asks for names and pronouns, then phone, saves them with the email left as invited, and only then opens home", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await checkBothModes(page, "/welcome/about");

  // No menu: only the app's name and a way out.
  const header = page.getByRole("banner");
  await expect(header.getByText(/App$/)).toBeVisible();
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

  await expect(email(page)).toBeDisabled();
  await phone(page).fill("(619) 555-0134");
  await shot(page, testInfo, "onboarding-contact");
  await click(await goToAppButton(page));

  await expect(heading(page, "Home")).toBeVisible();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
  await shot(page, testInfo, "onboarding-done");
  expect(await memberState(invited.memberId)).toMatchObject({
    phone: "+1 (619) 555-0134",
    email: invited.email,
    onboarding_step: null,
  });
  // Finished for good: home stays home.
  await page.goto("/");
  await expect(heading(page, "Home")).toBeVisible();
});

test("Confirm the Contact step shows the invited email read only, as the one to sign in with, and the new member can sign out and sign in with it", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await click(button(page, "Add contact details"));
  await expectStep(page, "contact");

  await expect(email(page)).toHaveAccessibleName("Email");
  await expect(email(page)).toBeDisabled();
  await expect(email(page)).toHaveValue(invited.email);
  await expect(email(page)).toHaveAccessibleDescription(
    "You sign in with this, and every member can see it. You can change it later in Settings, under Account.",
  );
  // The seed lets every member see phone numbers.
  await expect(phone(page)).toHaveAccessibleDescription(
    /Every member can see it\./,
  );
  const shown = await email(page).inputValue();
  await shot(page, testInfo, "onboarding-contact-email");

  await phone(page).fill("(619) 555-0134");
  await click(await goToAppButton(page));
  await expect(heading(page, "Home")).toBeVisible();
  expect((await memberState(invited.memberId)).email).toBe(shown);

  await signOut(page, "the account menu", invited.lastName);
  // Signing out loads the screen afresh: what's typed before it's ready is lost.
  await clickReady(page.getByLabel("Email"));
  await page.getByLabel("Email").fill(shown);
  await passwordField(page).fill(PASSWORD);
  await click(button(page, "Sign in"));
  await expect(heading(page, "Home")).toBeVisible();
});

test("Confirm middle name, preferred first name and pronouns can be left empty, but onboarding won't continue while a first name, last name or phone is empty", async ({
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
  await click(await goToAppButton(page));
  await expect(phone(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, testInfo, "onboarding-required-empty");
  await expectStep(page, "contact");

  expect((await memberState(invited.memberId)).onboarding_step).toBe(2);

  await phone(page).fill("(619) 555-0134");
  await click(await goToAppButton(page));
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
  await expect(heading(page, "Sign in to APO App")).toBeVisible();
  // Signing out loads the screen afresh: what's typed before it's ready is lost.
  await clickReady(page.getByLabel("Email"));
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

test("Confirm an expired, replaced or unknown invitation link says it has expired and to open the newest invitation", async ({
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
    await expect(page.getByText(OPEN_NEWEST)).toBeVisible();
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

test("Confirm a used invitation link says you already have an account and offers Sign in and Forgot password?, without sending you to an officer", async ({
  context,
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  await context.clearCookies();

  await page.goto(invited.link);
  await expect(heading(page, USED)).toBeVisible();
  await expect(page.getByText(USED_LINE)).toBeVisible();
  await expect(buttonOrLink(page, "Forgot password?")).toBeVisible();
  await expect(page.getByText(/officer/i)).toHaveCount(0);
  await expect(passwordField(page)).toHaveCount(0);
  await shot(page, testInfo, "invitation-used");
  await click(buttonOrLink(page, "Sign in"));
  await expect(heading(page, "Sign in to APO App")).toBeVisible();
  expect(await accountsFor(invited.email)).toHaveLength(1);
});

test("Confirm signing out during onboarding removes the drafts already in the browser", async ({
  page,
}, testInfo) => {
  const invited = await invitePerson();
  await acceptInvitation(page, invited.link);
  const typed = await plantDrafts(page, invited.memberId);

  await click(buttonOrLink(page, "Sign out"));
  await expect(heading(page, /^Sign in to /)).toBeVisible();
  await shot(page, testInfo, "onboarding-signed-out");
  await expectGone(page, typed);
});

test("Confirm an invitation link, open or unknown, and an onboarding step each have one tab title of their own", async ({
  page,
}) => {
  // The invitation page goes by the built-in name, not the saved one.
  const join = `Join ${staticAppName()}`;
  await page.goto("/invite/nobody-made-this-link");
  await expect(heading(page, EXPIRED)).toBeVisible();
  await expectOnlyTitle(page, join);

  const invited = await invitePerson();
  await openLink(page, invited.link);
  await expect(heading(page, join)).toBeVisible();
  await expectOnlyTitle(page, join);

  await acceptInvitation(page, invited.link);
  await expectOnlyTitle(page, "About you");

  await page.goto("/welcome/not-a-step");
  await expectGonePage(page);
});

test.describe("while the first onboarding step is on its way", () => {
  // The service worker would keep the held request from page.route.
  test.use({ serviceWorkers: "block" });

  test("Confirm after Create account the form stays up, busy, until About you opens, with no other screen flashing first", async ({
    page,
  }, testInfo) => {
    test.skip(
      !isPhone(page),
      "A member's screen, and nothing here depends on width; the phone shows it.",
    );
    const invited = await invitePerson();
    await openLink(page, invited.link);
    await passwordField(page).fill(PASSWORD);

    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/welcome",
      async (route) => {
        await released;
        await route.continue();
      },
    );

    // While a page load is held back, the test can't ask the page anything, so
    // the page reports what it shows: at each change, however brief, and once
    // more when it has had time to draw after starting to leave.
    const shown: { headings: string[]; buttons: string[] }[] = [];
    let settled = false;
    await page.exposeFunction(
      "reportScreen",
      (screen: (typeof shown)[number], last: boolean) => {
        shown.push(screen);
        settled ||= last;
      },
    );
    await page.evaluate(() => {
      const report = (last = false) => {
        const texts = (selector: string) =>
          [...document.querySelectorAll<HTMLElement>(selector)]
            .filter((element) => element.checkVisibility())
            .map((element) => element.innerText.trim());
        void (
          window as unknown as {
            reportScreen: (screen: object, last: boolean) => void;
          }
        ).reportScreen(
          { headings: texts("h1"), buttons: texts("main button") },
          last,
        );
      };
      new MutationObserver(() => report()).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      (
        window as unknown as { navigation: EventTarget }
      ).navigation.addEventListener("navigate", () =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestIdleCallback(() => report(true))),
        ),
      );
    });

    await click(createAccountButton(page));
    await expect.poll(() => settled).toBe(true);

    const headings = [...new Set(shown.flatMap((screen) => screen.headings))];
    expect(headings).not.toContain(USED);
    expect(headings).toEqual([expect.stringMatching(/^Join .*App$/)]);
    expect(shown.at(-1)!.buttons).toEqual(["Creating account…"]);

    release();
    await expectStep(page, "about");
    await shot(page, testInfo, "invitation-accepted-no-flash");
  });
});
