import { baseURL, offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { invitePerson } from "./onboarding-helpers";
import { makeMember, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";
import { expectGonePage } from "./title-helpers";

// With the invitations switch off (the second server) an invitation link and
// the onboarding pages answer not found. Each test first opens the same page
// on the switched-on server, so the 404 is the switch's doing.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm a working invitation link answers not found while the invitations switch is off", async ({
  page,
}) => {
  const { link } = await invitePerson();
  expect((await page.goto(`${baseURL}${link}`))?.status()).toBe(200);
  expect((await page.goto(link))?.status()).toBe(404);
  await expectGonePage(page);
  await expect(
    page.getByRole("button", { name: "Create account" }),
  ).toHaveCount(0);
});

test("Confirm the onboarding pages answer not found while the invitations switch is off", async ({
  context,
  page,
}) => {
  const member = await makeMember({
    lastName: `Halfway${tag()}`,
    signIn: true,
  });
  await getDb().$client.query(
    "update members set onboarding_step = 1 where id = $1",
    [member.id],
  );
  await signIn(context, member.email);
  expect((await page.goto(`${baseURL}/welcome/about`))?.status()).toBe(200);
  for (const path of [
    "/welcome",
    "/welcome/about",
    "/welcome/contact",
    "/welcome/details",
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
    await expectGonePage(page);
  }
});
