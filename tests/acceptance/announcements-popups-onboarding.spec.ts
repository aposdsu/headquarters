import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import {
  acceptInvitation,
  button,
  email,
  expectStep,
  invitePerson,
  phone,
  test,
} from "./onboarding-helpers";
import { makePoster, tag, toAccountTypes } from "./announcements-helpers";
import {
  popupFor,
  popupWindow,
  seed,
  settle,
} from "./announcements-banners-helpers";
import { click } from "./shell-helpers";

// The pop-up window waits past onboarding: a newly invited member in a pop-up's
// audience sees nothing on the onboarding steps and gets the window on the
// first page after them. The test walks onboarding, so it uses the onboarding
// helpers' `test`, which takes the shared lock that keeps a test that turns an
// onboarding question on from running beside it.

const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
// Sign-in limits are per client address; each test sends its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

test("Confirm a new member's pop-up waits past the onboarding steps and opens on the first page after them", async ({
  page,
}) => {
  const poster = await makePoster();
  const invited = await invitePerson();
  const { rows } = await getDb().$client.query(
    "select account_type_id from member_account_types where member_id = $1",
    [invited.memberId],
  );
  expect(rows, "the invited member has an account type").toHaveLength(1);
  const title = `Welcome pop-up ${tag()}`;
  await seed(poster, {
    text: `Welcome news ${tag()}`,
    audience: toAccountTypes({ id: rows[0].account_type_id as string }),
    ...popupFor(title, "Welcome to the chapter."),
  });

  await acceptInvitation(page, invited.link);
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);

  await click(button(page, "Add contact details"));
  await expectStep(page, "contact");
  await settle(page);
  await expect(popupWindow(page)).toHaveCount(0);

  await phone(page).fill("(619) 555-0134");
  await email(page).fill(`contact-${invited.email}`);
  await click(button(page, "Go to HQ"));
  await expect(
    popupWindow(page).getByRole("heading", { name: title }),
  ).toBeVisible();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
});
