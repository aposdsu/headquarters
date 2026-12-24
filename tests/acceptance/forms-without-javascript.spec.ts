// The signed-out forms with JavaScript off and on. The two-step setup, which
// needs a chapter-wide setting, is in forms-without-javascript.alone.spec.ts.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect } from "../support/test";
import { NEEDS_EMAIL, test } from "./sending-account-helpers";
import { resetPathFor } from "./early-press-helpers";
import {
  NOTES,
  expectNoNote,
  expectNoteAboveForm,
  withoutJavaScript,
} from "./forms-without-javascript-helpers";
import {
  PASSWORD as INVITEE_PASSWORD,
  accountsFor,
  createAccountButton,
  expectStep,
  invitePerson,
  openLink,
  passwordField,
  test as onboardingTest,
} from "./onboarding-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { PASSWORD, makeWithPassword } from "./sign-in-email-change-helpers";

needsDatabase();
// Sign-in limits are per client address; each test sends its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

const NEW_PASSWORD = "another-long-made-up-password";

const makeMember = () => makeWithPassword(`Nojs ${randomUUID().slice(0, 8)}`);
const nobody = () => `nobody-${randomUUID().slice(0, 8)}@example.test`;

const signInButton = (page: Page) =>
  page.getByRole("button", { name: "Sign in", exact: true });
const linkButton = (page: Page) =>
  page.getByRole("button", { name: "Email me a link" });
const setButton = (page: Page) =>
  page.getByRole("button", { name: "Set password" });

/** Asks for a reset link with the form, and returns where the email's link goes. */
async function askForResetLink(page: Page) {
  const member = await makeMember();
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(member.email);
  await click(linkButton(page));
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  return resetPathFor(member.accountId);
}

const SIGNED_OUT_FORMS = [
  { path: "/sign-in", note: NOTES.signIn, button: signInButton },
  {
    path: "/system/sign-in",
    note: NOTES.systemSignIn,
    button: signInButton,
  },
  {
    path: "/forgot-password",
    note: NOTES.forgotPassword,
    button: linkButton,
  },
];

for (const form of SIGNED_OUT_FORMS) {
  test(`Confirm without JavaScript ${form.path} says above its form that it needs JavaScript`, async ({
    browser,
    baseURL,
    viewport,
  }, testInfo) => {
    const { context, page } = await withoutJavaScript(
      browser,
      baseURL,
      viewport,
    );
    try {
      await page.goto(form.path);
      await expectNoteAboveForm(page, form.button(page), form.note);
      await shot(page, testInfo, `without javascript ${form.path.slice(1)}`);
    } finally {
      await context.close();
    }
  });
}

test(
  "Confirm without JavaScript the page a reset link opens says above its form that it needs JavaScript",
  { tag: NEEDS_EMAIL },
  async ({ page, browser, baseURL, viewport }, testInfo) => {
    const path = await askForResetLink(page);
    const off = await withoutJavaScript(browser, baseURL, viewport);
    try {
      await off.page.goto(path);
      // The link is checked and passed on by the server, so no script is needed
      // to get here.
      expect(new URL(off.page.url()).pathname).toBe("/reset-password");
      await expect(
        off.page.getByRole("heading", { name: "Set a new password" }),
      ).toBeVisible();
      await expectNoteAboveForm(
        off.page,
        setButton(off.page),
        NOTES.resetPassword,
      );
      await shot(off.page, testInfo, "without javascript reset password");
    } finally {
      await off.context.close();
    }
  },
);

onboardingTest(
  "Confirm without JavaScript an invitation page says above its form that it needs JavaScript",
  async ({ browser, baseURL, viewport }, testInfo) => {
    const invited = await invitePerson();
    const { context, page } = await withoutJavaScript(
      browser,
      baseURL,
      viewport,
    );
    try {
      await page.goto(invited.link);
      await expectNoteAboveForm(
        page,
        createAccountButton(page),
        NOTES.invitation,
      );
      await shot(page, testInfo, "without javascript invitation");
    } finally {
      await context.close();
    }
  },
);

test("Confirm with JavaScript /sign-in shows no note and signs the member in", async ({
  page,
}, testInfo) => {
  const member = await makeMember();
  await page.goto("/sign-in?next=%2Fevents");
  await expect(signInButton(page)).toBeVisible();
  await expectNoNote(page);
  await shot(page, testInfo, "with javascript sign-in");
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(signInButton(page));
  await expect(page).toHaveURL(/\/events(\?.*)?$/);
});

test("Confirm with JavaScript /system/sign-in shows no note and still answers a wrong password", async ({
  page,
}, testInfo) => {
  await page.goto("/system/sign-in");
  await expect(signInButton(page)).toBeVisible();
  await expectNoNote(page);
  await shot(page, testInfo, "with javascript system sign-in");
  await page.getByLabel("Email").fill(nobody());
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await click(signInButton(page));
  await expect(page.getByText("Incorrect email or password.")).toBeVisible();
  await expectNoNote(page);
});

test(
  "Confirm with JavaScript /forgot-password shows no note and still sends the link",
  { tag: NEEDS_EMAIL },
  async ({ page }, testInfo) => {
    await page.goto("/forgot-password");
    await expect(linkButton(page)).toBeVisible();
    await expectNoNote(page);
    await shot(page, testInfo, "with javascript forgot password");
    await page.getByLabel("Email").fill(nobody());
    await click(linkButton(page));
    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await expectNoNote(page);
  },
);

test(
  "Confirm with JavaScript the page a reset link opens shows no note and still sets the password",
  { tag: NEEDS_EMAIL },
  async ({ page }, testInfo) => {
    await page.goto(await askForResetLink(page));
    await expect(setButton(page)).toBeVisible();
    await expectNoNote(page);
    await shot(page, testInfo, "with javascript reset password");
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await click(setButton(page));
    await expect(
      page.getByText("Your password is set. Sign in with it now."),
    ).toBeVisible();
  },
);

onboardingTest(
  "Confirm with JavaScript an invitation page shows no note and still makes the account",
  async ({ page }, testInfo) => {
    const invited = await invitePerson();
    await openLink(page, invited.link);
    await expectNoNote(page);
    await shot(page, testInfo, "with javascript invitation");
    await passwordField(page).fill(INVITEE_PASSWORD);
    await click(createAccountButton(page));
    await expectStep(page, "about");
    expect(await accountsFor(invited.email)).toHaveLength(1);
  },
);
