// The invitation list's "Not sent" filter with nothing in it. It runs alone:
// any invitation another test left unsent would be listed.
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  invitationRows,
  makeInviter,
  openInvitations,
  showOnly,
  tag,
} from "./invitations-helpers";
import { needsDatabase } from "./shell-helpers";

needsDatabase();

test("Confirm the Not sent filter with nothing in it says every invitation went out", async ({
  context,
  page,
}) => {
  const officer = await makeInviter(`Inviter${tag()}`);
  await signIn(context, officer.email);
  await openInvitations(page);
  await showOnly(page, /^Not sent \(0\)/);
  await expect(page.getByText("Every invitation went out.")).toBeVisible();
  await expect(invitationRows(page)).toHaveCount(0);
});
