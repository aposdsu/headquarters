// With every feature switch off (second server): nothing shows who a member
// blocked, even when there's a block saved.
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Privacy settings has no list of blocked people while the switch is off", async ({
  context,
  page,
}) => {
  const lastName = `Off${tag()}`;
  const email = `${lastName.toLowerCase()}@example.test`;
  const me = await makeMember({ lastName, email, signIn: true });
  const other = await makeMember({ lastName: `Off${tag()}` });
  await getDb().$client.query(
    `insert into message_blocks (blocker_member_id, blocked_member_id, created_at)
     values ($1, $2, now())`,
    [me.id, other.id],
  );
  await signIn(context, email);
  await page.goto("/settings/privacy");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("People you blocked")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Unblock/ })).toHaveCount(0);
});
