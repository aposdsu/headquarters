import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { SEEDED, isPhone, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server, port 3101), Sign in with Google
// looks like it doesn't exist: no box on Settings > Account, no Google button
// on the sign-in page, no link to it, and Better Auth's link and sign-in
// endpoints for Google answer not found. The actions refusing is in
// google-sign-in.test.ts.
//
// The sign-in page is built once and served to everyone, so it can't read a
// switch from the database: whatever hides its Google button must have done
// so by the time the page has settled.

needsDatabase();
test.use({ baseURL: offURL });

const headers = { origin: offURL, "x-forwarded-for": "10.77.7.7" };

test("Confirm Settings, Account has no Sign in with Google box and nothing links to it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  for (const path of ["/", "/settings", "/settings/account"]) {
    await page.goto(path);
    // Nested pages at phone width show a back link instead of the menu button.
    const hasMenu =
      !isPhone(page) ||
      (await page.getByRole("button", { name: "Open menu" }).count()) > 0;
    const menu = hasMenu ? await openMenu(page) : page.locator("body");
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    for (const href of hrefs)
      expect(href, `${path} links to ${href}`).not.toMatch(/google/i);
  }

  await page.goto("/settings/account");
  await expect(
    page.getByRole("heading", { name: "Email and password" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Sign in with Google" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Sign in with Google" }),
  ).toHaveCount(0);
  await expect(page.getByText("Continue with Google")).toHaveCount(0);
  await expect(page.getByText("Connect your Google account")).toHaveCount(0);
});

test("Confirm the sign-in page has no Sign in with Google button or divider", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Sign in to APO App" }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(
    page
      .getByRole("button", { name: "Sign in with Google" })
      .or(page.getByRole("link", { name: "Sign in with Google" })),
  ).toHaveCount(0);
  await expect(page.getByText(/google/i)).toHaveCount(0);
  await expect(page.getByText("or", { exact: true })).toHaveCount(0);
});

test("Confirm the page to set a new password says nothing about Google", async ({
  page,
}) => {
  const answered = page.waitForResponse((res) =>
    res.url().includes("/api/google-sign-in"),
  );
  await page.goto("/reset-password?token=made-up");
  await answered;
  await expect(
    page.getByRole("heading", { name: "Set a new password" }),
  ).toBeVisible();
  await expect(page.getByText(/google/i)).toHaveCount(0);
});

test("Confirm Better Auth's Google link and sign-in endpoints answer not found", async ({
  context,
  request,
}) => {
  await signIn(context, SEEDED.plain);
  // Better Auth's own Google provider, or its generic one: neither answers.
  const attempts: [string, Record<string, string>][] = [
    ["/link-social", { provider: "google", callbackURL: "/settings/account" }],
    [
      "/oauth2/link",
      { providerId: "google", callbackURL: "/settings/account" },
    ],
    ["/sign-in/social", { provider: "google", callbackURL: "/" }],
    ["/sign-in/oauth2", { providerId: "google", callbackURL: "/" }],
  ];
  for (const [path, data] of attempts) {
    const res = await context.request.post(`${offURL}/api/auth${path}`, {
      headers,
      data,
    });
    expect(res.status(), `${path} while signed in`).toBe(404);
    expect(await res.text(), path).not.toContain("accounts.google.com");
  }
  // Not signed in, as someone on the sign-in page.
  for (const [path, data] of attempts.slice(2)) {
    const res = await request.post(`${offURL}/api/auth${path}`, {
      headers,
      data,
    });
    expect(res.status(), `${path} signed out`).toBe(404);
  }
});
