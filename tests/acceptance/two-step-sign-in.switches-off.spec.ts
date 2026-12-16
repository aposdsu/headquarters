import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMember } from "./google-sign-in-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";
import { ACCOUNT, PASSWORD, SYSTEM_SETTINGS } from "./two-step-sign-in-helpers";

// With every feature switch off (second server, port 3101), two-step sign-in
// for members looks like it doesn't exist: no box on Settings > Account, no
// link to one, Better Auth's two-step endpoints answer not found, and the
// system admin's Two-step sign-in settings say it isn't switched on and can't
// be changed. The system admin's own two-step sign-in stays on.
needsDatabase();
test.use({ baseURL: offURL });
test.setTimeout(120_000);

const headers = { origin: offURL, "x-forwarded-for": "10.77.7.8" };

test("Confirm Settings, Account has no Two-step sign-in box and nothing links to it", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await signIn(context, member.email);
  for (const path of ["/", "/settings", ACCOUNT]) {
    await page.goto(path);
    const hasMenu =
      !isPhone(page) ||
      (await page.getByRole("button", { name: "Open menu" }).count()) > 0;
    const menu = hasMenu ? await openMenu(page) : page.locator("body");
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toMatch(
        /two-step|two-factor/i,
      );
  }
  await page.goto(ACCOUNT);
  await expect(
    page.getByRole("heading", { name: "Email and password" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Two-step sign-in" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Two-step sign-in" }),
  ).toHaveCount(0);
  await expect(page.getByText("Set up two-step sign-in")).toHaveCount(0);
  await shot(page, testInfo, "account-without-two-step");
});

test("Confirm Better Auth's two-step endpoints answer not found for a member", async ({
  context,
}) => {
  const member = await makeMember({ password: true });
  await signIn(context, member.email);
  for (const [path, data] of [
    ["/two-factor/enable", { password: PASSWORD }],
    ["/two-factor/disable", { password: PASSWORD }],
    ["/two-factor/generate-backup-codes", { password: PASSWORD }],
    ["/two-factor/send-otp", {}],
  ] as const) {
    const res = await context.request.post(`${offURL}/api/auth${path}`, {
      headers,
      data,
    });
    expect(res.status(), path).toBe(404);
  }
});

test("Confirm the system admin's Two-step sign-in settings say it isn't switched on yet and can't be changed", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(SYSTEM_SETTINGS);
    const entry = page
      .getByRole("main")
      .getByRole("link", { name: /Two-step sign-in/ });
    if (await entry.count()) await entry.first().click();
    await expect(
      page.getByText(
        "Two-step sign-in for members isn't switched on yet. HQ's developers turn it on once it's ready.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "For everyone" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("combobox", { name: "For admins" }),
    ).toBeDisabled();
    await shot(page, testInfo, "system-settings-switch-off");
  });
});
