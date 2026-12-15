import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./37-shell-helpers";

// Ticket 49: with the chapter-setup switch off (second server, port 3101) the
// account types addresses are switched off, even for an admin, and Settings
// lists no Account types group. /settings itself still opens.

needsDatabase();
test.use({ baseURL: offURL });

// The seed's Active (server/db/seed.ts, fixedId(2, 2)).
const ACTIVE_ID = "00000002-0000-4000-8000-000000000002";

test("Confirm the account types addresses answer not found while chapter-setup is off, and Settings lists no Account types group", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/settings/chapter/account-types",
    "/settings/chapter/account-types/new",
    `/settings/chapter/account-types/${ACTIVE_ID}`,
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(200);
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Account types/ }),
  ).toHaveCount(0);
});
