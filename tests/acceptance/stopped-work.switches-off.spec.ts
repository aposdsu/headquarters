import { offURL } from "../support/ports";
import { tag } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";
import { expect, test } from "../support/test";

// The second server has no sending account, as before anyone has set one up.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm before any sending account is set up the page that sends a password link says the app can't send email, and never says to check it", async ({
  page,
}) => {
  const read = page.waitForResponse((r) =>
    r.url().includes("/api/email-state"),
  );
  await page.goto("/forgot-password");
  await read;
  await expect(
    page.getByText("The app can't send email right now.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Until it's working again, a link may not come. Try again later, or ask an officer for help.",
      { exact: true },
    ),
  ).toBeVisible();

  // An address with no account, so no email is left waiting for other tests.
  await page.getByLabel("Email").fill(`nobody-${tag()}@example.test`);
  await click(page.getByRole("button", { name: "Email me a link" }));
  await expect(
    page.getByRole("heading", {
      name: "The app can't send email right now",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toHaveCount(0);
});
