import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { expectHome } from "./google-sign-in-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { optionTexts } from "./select-helpers";
import {
  ACCOUNT,
  AUTHENTICATOR,
  EMAIL_KIND,
  SYSTEM_SETTINGS,
  makeAdminMember,
  makeMember,
  memberBrowser,
  submitPassword,
  twoStepBox,
} from "./two-step-sign-in-helpers";
import { choose } from "./roster-helpers";

// Two-step sign-in for admins and members: what the system admin's settings and
// Settings > Account show while both settings are Off, the default. Nothing here
// saves a setting, so these run beside other specs; the tests that do are in
// two-step-sign-in.alone.spec.ts, and the switch-off half is in
// two-step-sign-in.switches-off.spec.ts.
//
// Assumed markup is described in two-step-sign-in.alone.spec.ts.
needsDatabase();

test.setTimeout(120_000);

test("Confirm with both settings Off, the default, a member signs in with only their password and Settings, Account has no two-step box", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  const admin = await makeAdminMember();
  try {
    await asSystemAdmin(page, async () => {
      await page.goto(SYSTEM_SETTINGS);
      await expect(page.getByText("Off for admins and members")).toBeVisible();
      await shot(page, testInfo, "settings-off");
      await click(
        page
          .getByRole("main")
          .getByRole("link", { name: /Two-step sign-in/ })
          .first(),
      );
      await expect(
        page.getByRole("combobox", { name: "For everyone" }),
      ).toHaveText(/Off/);
      await expect(
        page.getByRole("combobox", { name: "For admins" }),
      ).toHaveText(/Off/);

      for (const who of [member, admin]) {
        const m = await memberBrowser(browser, page, baseURL!);
        await submitPassword(m.page, who.email);
        await expectHome(m.page);
        await m.page.goto(ACCOUNT);
        await expect(
          m.page.getByRole("heading", { name: "Email and password" }),
        ).toBeVisible();
        await expect(twoStepBox(m.page)).toHaveCount(0);
        await expect(m.page.getByText("Set up two-step sign-in")).toHaveCount(
          0,
        );
        await m.context.close();
      }
    });
  } finally {
    await admin.release();
  }
});

test("Confirm the admins' setting can't be set lower than the setting for everyone", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(SYSTEM_SETTINGS);
    await click(
      page
        .getByRole("main")
        .getByRole("link", { name: /Two-step sign-in/ })
        .first(),
    );
    await expect(
      page.getByText("Nobody is asked for a code, except the system admin."),
    ).toBeVisible();
    await expect(
      page.getByText("Backup codes always come with it."),
    ).toBeVisible();

    const adminsOptions = async () => {
      const select = page.getByRole("combobox", { name: "For admins" });
      if ((await select.evaluate((el) => el.tagName)) !== "SELECT")
        return optionTexts(select);
      const names = await select.locator("option").allInnerTexts();
      return names.map((n) => n.trim());
    };

    await choose(page, "For everyone", "Optional");
    await expect(
      page
        .getByText("Each member can turn it on in their own Settings.")
        .first(),
    ).toBeVisible();
    await expect(
      page.getByText("Can't be lower than Everyone's setting."),
    ).toBeVisible();
    expect(await adminsOptions()).toEqual(["Optional", "Required"]);
    await shot(page, testInfo, "admins-at-least-optional");

    await choose(page, "For everyone", "Required");
    await expect(page.getByText("Included in Everyone.")).toBeVisible();
    expect(await adminsOptions()).toEqual(["Required"]);
    await shot(page, testInfo, "admins-required");

    // With neither kind chosen, saving is refused.
    for (const name of [AUTHENTICATOR, EMAIL_KIND])
      await page.getByRole("checkbox", { name }).setChecked(false);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Choose at least one kind.")).toBeVisible();
    await page.goto(SYSTEM_SETTINGS);
    await expect(page.getByText("Off for admins and members")).toBeVisible();
  });
});

test("Confirm an admin who isn't the system admin gets not found on the system settings and can't change them", async ({
  page,
  context,
}) => {
  const admin = await makeAdminMember();
  try {
    await signIn(context, admin.email);
    for (const path of ["/system", SYSTEM_SETTINGS]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  } finally {
    await admin.release();
  }
});

test("Confirm the green button's hover color is #196C2E in dark mode and stays #1C8139 in light", async ({
  page,
}, testInfo) => {
  const hover = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--button-primary-hover")
        .trim()
        .toLowerCase(),
    );
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect.soft(await hover(), "light").toBe("#1c8139");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await hover(), "dark").toBe("#196c2e");
  await shot(page, testInfo, "dark-button-hover-color");
});

test("Confirm resting the pointer on Save changes in dark mode leaves no contrast problem", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${SYSTEM_SETTINGS}/two-step`);
    // Only hovered, never clicked, so no setting changes. Where the device has
    // no pointer to hover with, this checks the resting button.
    await page.getByRole("button", { name: "Save changes" }).hover();
    await checkAccessibility(page);
    await shot(page, testInfo, "dark-save-changes-hover");
  });
});
