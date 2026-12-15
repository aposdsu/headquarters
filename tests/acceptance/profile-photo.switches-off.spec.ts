import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With the roster switch off (second server) the page that holds the photo
// buttons answers not found, and no photo button is on the page. The actions
// refusing is in profile-photo.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

// Seeded member (server/db/seed.ts): Avery.
const AVERY = "00000000-0000-4000-8000-000000000001";

test("Confirm Edit profile, and its photo buttons, answer not found while the roster is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const res = await page.goto(`/members/${AVERY}/edit`);
  expect(res?.status()).toBe(404);
  for (const name of ["Add photo", "Change photo", "Remove photo"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
});
