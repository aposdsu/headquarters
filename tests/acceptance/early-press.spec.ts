// A form's button pressed before the page's scripts have loaded: the press is
// held, and the form submits what was typed, once, when they have.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { outbox } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { formHasStarted, pressEarly } from "./early-press-helpers";
import {
  PASSWORD as INVITEE_PASSWORD,
  acceptInvitation,
  accountsFor,
  createAccountButton,
  expectStep,
  firstName,
  invitePerson,
  lastName,
  memberState,
  middleName,
  passwordField,
  preferredName,
  pronouns,
  test as onboardingTest,
} from "./onboarding-helpers";
import { click, needsDatabase } from "./shell-helpers";
import { PASSWORD, makeWithPassword } from "./sign-in-email-change-helpers";

needsDatabase();
test.use({ serviceWorkers: "block" });
// Sign-in limits are per client address; each test sends its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

const NEW_PASSWORD = "another-long-made-up-password";
const WRONG = "Incorrect email or password.";

const makeMember = () => makeWithPassword(`Early ${randomUUID().slice(0, 8)}`);

const signInButton = (page: Page) =>
  page.getByRole("button", { name: "Sign in", exact: true });

const fillSignIn =
  (page: Page, email: string, password: string) => async () => {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
  };

/** The path of the reset link queued for this account. */
async function resetPathFor(accountId: string): Promise<string> {
  let path = "";
  await expect
    .poll(
      async () => {
        const rows = await getDb()
          .select({ payload: sql<string>`${outbox.payload}::text` })
          .from(outbox)
          .where(sql`${outbox.payload}::text ilike ${"%" + accountId + "%"}`);
        const link = rows
          .flatMap(
            (r) =>
              r.payload
                .replace(/\\\//g, "/")
                .match(/https?:\/\/[^"\s\\<>]+/g) ?? [],
          )
          .find((url) => /reset-password|token=/.test(url));
        if (!link) return false;
        const url = new URL(link.replace(/&amp;/g, "&"));
        path = url.pathname + url.search;
        return true;
      },
      { message: "a reset link is queued" },
    )
    .toBe(true);
  return path;
}

test("Confirm Sign in pressed before the page's scripts load signs the member in once and opens the page they were going to", async ({
  page,
  browser,
  baseURL,
}) => {
  const member = await makeMember();
  // Opened once beforehand, so a server that builds a page on its first visit
  // doesn't do that while the press is waited on.
  const earlier = await browser.newContext({ baseURL });
  await signIn(earlier, member.email);
  await (await earlier.newPage()).goto("/events");
  await earlier.close();
  const press = await pressEarly(page, {
    path: "/?next=%2Fevents",
    button: signInButton(page),
    fill: fillSignIn(page, member.email, PASSWORD),
  });
  await expect(page).toHaveURL(/\/events$/);
  await expect(
    page.getByRole("heading", { name: "Events", level: 1 }),
  ).toBeVisible();
  expect(press.sent(PASSWORD).map((r) => new URL(r.url()).pathname)).toEqual([
    "/api/auth/sign-in/email",
  ]);
  expect(press.pagePosts()).toHaveLength(0);
});

test("Confirm a wrong password sent with an early press gets the usual message and keeps the email", async ({
  page,
}) => {
  const member = await makeMember();
  const press = await pressEarly(page, {
    path: "/",
    button: signInButton(page),
    fill: fillSignIn(page, member.email, "not-the-password"),
  });
  await expect(page.getByText(WRONG)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(member.email);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  expect(press.sent("not-the-password")).toHaveLength(1);
  expect(press.pagePosts()).toHaveLength(0);
  // The check made before every early press does see a form that has started.
  expect(await formHasStarted(signInButton(page))).toBe(true);
});

test("Confirm the system sign-in sends what was typed, once, after an early press", async ({
  page,
}) => {
  const email = `nobody-${randomUUID().slice(0, 8)}@example.test`;
  const press = await pressEarly(page, {
    path: "/system/sign-in",
    button: signInButton(page),
    fill: fillSignIn(page, email, "not-the-password"),
  });
  await expect(page.getByText(WRONG)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(email);
  expect(press.sent(email).map((r) => r.postDataJSON())).toEqual([
    { email, password: "not-the-password" },
  ]);
  expect(press.pagePosts()).toHaveLength(0);
});

test("Confirm Email me a link pressed before the page's scripts load sends the link once", async ({
  page,
}) => {
  const email = `nobody-${randomUUID().slice(0, 8)}@example.test`;
  const press = await pressEarly(page, {
    path: "/forgot-password",
    button: page.getByRole("button", { name: "Email me a link" }),
    fill: () => page.getByLabel("Email").fill(email),
  });
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  expect(press.sent(email)).toHaveLength(1);
  expect(press.pagePosts()).toHaveLength(0);
});

test("Confirm Set password on a reset link, pressed before the page's scripts load, sets the new password once", async ({
  page,
}) => {
  const member = await makeMember();
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(member.email);
  await click(page.getByRole("button", { name: "Email me a link" }));
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  const press = await pressEarly(page, {
    path: await resetPathFor(member.accountId),
    button: page.getByRole("button", { name: "Set password" }),
    fill: async () => {
      await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
      await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    },
  });
  await expect(
    page.getByText("Your password is set. Sign in with it now."),
  ).toBeVisible();
  expect(press.sent(NEW_PASSWORD)).toHaveLength(1);
  expect(press.pagePosts()).toHaveLength(0);
});

onboardingTest(
  "Confirm Create account on an invitation, pressed before the page's scripts load, makes the account once and starts onboarding",
  async ({ page }) => {
    const invited = await invitePerson();
    const press = await pressEarly(page, {
      path: invited.link,
      button: createAccountButton(page),
      fill: () => passwordField(page).fill(INVITEE_PASSWORD),
    });
    await expectStep(page, "about");
    expect(await accountsFor(invited.email)).toHaveLength(1);
    expect(press.sent(INVITEE_PASSWORD)).toHaveLength(1);
    expect(press.pagePosts()).toHaveLength(0);
  },
);

onboardingTest(
  "Confirm the first welcome step, pressed before the page's scripts load, saves what was typed once and moves on",
  async ({ page }) => {
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    const typed = `Early${randomUUID().slice(0, 8)}`;
    const press = await pressEarly(page, {
      path: "/welcome/about",
      button: page.getByRole("button", { name: "Add contact details" }),
      fill: async () => {
        await firstName(page).fill(typed);
        await pronouns(page).selectOption("They/them");
      },
    });
    await expectStep(page, "contact");
    const saved = await memberState(invited.memberId);
    expect(saved.first_name).toBe(typed);
    expect(saved.pronouns).toBe("they/them");
    expect(press.sent(typed)).toHaveLength(1);
    expect(press.pagePosts()).toHaveLength(0);
  },
);

onboardingTest(
  "Confirm saved names emptied before the page's scripts load are saved empty by an early press",
  async ({ page }) => {
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    await getDb().$client.query(
      "update members set middle_name = 'Quinn', preferred_first_name = 'Lex', pronouns = 'they/them' where id = $1",
      [invited.memberId],
    );
    const press = await pressEarly(page, {
      path: "/welcome/about",
      button: page.getByRole("button", { name: "Add contact details" }),
      fill: async () => {
        await expect(middleName(page)).toHaveValue("Quinn");
        await middleName(page).fill("");
        await expect(preferredName(page)).toHaveValue("Lex");
        await preferredName(page).fill("");
      },
    });
    await expectStep(page, "contact");
    const saved = await memberState(invited.memberId);
    expect(saved.middle_name || null).toBeNull();
    expect(saved.preferred_first_name || null).toBeNull();
    expect(press.sent(invited.lastName)).toHaveLength(1);
    expect(press.pagePosts()).toHaveLength(0);
  },
);

onboardingTest(
  "Confirm an early press that's refused keeps the pronouns chosen, and they're saved once the last name is filled in",
  async ({ page }) => {
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    const button = page.getByRole("button", { name: "Add contact details" });
    const press = await pressEarly(page, {
      path: "/welcome/about",
      button,
      fill: async () => {
        await pronouns(page).selectOption("they/them");
        await lastName(page).fill("");
      },
    });
    await expect(
      page.getByText("Enter your last name.", { exact: true }),
    ).toBeVisible();
    // The choice must also stay, so it's read on each of the next frames.
    const shown = await pronouns(page).evaluate(async (select) => {
      const values = new Set<string>();
      for (let frame = 0; frame < 30; frame++) {
        await new Promise(requestAnimationFrame);
        values.add((select as HTMLSelectElement).value);
      }
      return [...values];
    });
    expect(shown).toEqual(["they/them"]);

    const typed = `Early${randomUUID().slice(0, 8)}`;
    await lastName(page).fill(typed);
    await click(button);
    await expectStep(page, "contact");
    const saved = await memberState(invited.memberId);
    expect(saved.last_name).toBe(typed);
    expect(saved.pronouns).toBe("they/them");
    expect(press.sent(typed)).toHaveLength(1);
    expect(press.pagePosts()).toHaveLength(0);
  },
);

test("Confirm Change password pressed before the page's scripts load changes it once", async ({
  page,
  context,
}) => {
  const member = await makeMember();
  await signIn(context, member.email);
  const press = await pressEarly(page, {
    path: "/settings/account/password",
    button: page.getByRole("button", { name: "Change password" }),
    fill: async () => {
      await page.getByLabel("Current password").fill(PASSWORD);
      await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
      await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    },
  });
  await expect(
    page.getByText(
      "Password changed. You're signed out on your other devices.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/account$/);
  expect(press.sent(NEW_PASSWORD)).toHaveLength(1);
  expect(press.pagePosts()).toHaveLength(0);
});

test("Confirm Send link on Change email, pressed before the page's scripts load, sends the link once", async ({
  page,
  context,
}) => {
  const member = await makeMember();
  await signIn(context, member.email);
  const address = `new-${randomUUID().slice(0, 8)}@example.test`;
  const press = await pressEarly(page, {
    path: "/settings/account/email",
    button: page.getByRole("button", { name: "Send link" }),
    fill: async () => {
      await page.getByLabel("New email").fill(address);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    },
  });
  await expect(page.getByText("Link sent.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/account$/);
  expect(press.sent(address)).toHaveLength(1);
  expect(press.pagePosts()).toHaveLength(0);
});

for (const path of ["/", "/system/sign-in"]) {
  test(`Confirm that without JavaScript, pressing Sign in at ${path} sends the email and password nowhere and keeps them out of the address`, async ({
    browser,
    baseURL,
    viewport,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport,
      javaScriptEnabled: false,
    });
    try {
      const page = await context.newPage();
      await page.goto(path);
      const tag = randomUUID().slice(0, 8);
      const secrets = [`nojs-${tag}`, `secret-${tag}-password`];
      const carried: string[] = [];
      context.on("request", (request) => {
        const all = `${request.url()} ${request.postData() ?? ""}`;
        if (secrets.some((secret) => all.includes(secret))) carried.push(all);
      });
      await fillSignIn(page, `${secrets[0]}@example.test`, secrets[1]!)();
      await click(signInButton(page));
      expect(new URL(page.url()).pathname).toBe(path);
      expect(new URL(page.url()).search).toBe("");
      // Anything the press had started sending is on record before this loads.
      await page.goto("/about");
      expect(carried).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
