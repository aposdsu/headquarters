import type { Page } from "@playwright/test";
import { changeMemberEmail } from "../../server/actions/members.ts";
import { getDb } from "../../server/db/index.ts";
import { invitations } from "../../server/db/schema.ts";
import {
  invitationExpiry,
  newInvitationToken,
} from "../../server/invitations.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  expectNotInMenu,
  link,
  needsDatabase,
  openMenu,
  shot,
  isPhone,
} from "./shell-helpers";
import { bodyText, makeOfficer, main } from "./roster-helpers";
import {
  INVITATIONS,
  chooseType,
  grantOnly,
  invitationRow,
  invitationRows,
  makeAccountType,
  makeInviter,
  makeMember,
  markAccepted,
  markBounced,
  markExpired,
  memberRow,
  namesInOrder,
  openInvitations,
  openInviteDialog,
  seedInvitation,
  shortDate,
  showOnly,
  tag,
  typeOf,
} from "./invitations-helpers";
import { sidewaysScroll } from "./layout-helpers";

// Inviting one person and the invitation list, screens: the invite dialog, the
// toasts, the list with each invitation's state and sent date, "Fix email" on
// a bouncing row, "Resend", the errors for an email that belongs to a member or
// already has an invitation, and who sees the page. The server side (the
// actions, the email, the links) is in invitations.test.ts; the switched-off
// server is in invitations.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer, account type and people (invitations-
// helpers.ts) and looks only at them. Seeded data is never changed.

needsDatabase();

async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await bodyText(page)).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(
    page.getByRole("button", { name: "Invite someone" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("First name", { exact: true })).toHaveCount(0);
}

test("Confirm an officer invites a person from the Invite someone dialog, the toast says Invitation sent to the person's name, and their new row is first in the list, waiting, with today's date", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const email = `liam-${t}@example.test`;
  await signIn(context, officer.email);
  await openInvitations(page);

  const dialog = await openInviteDialog(page);
  await dialog.getByLabel("First name", { exact: true }).fill("Liam");
  await dialog.getByLabel("Last name", { exact: true }).fill(`Patel${t}`);
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  await chooseType(dialog, `Invitee${t}`);
  await shot(page, testInfo, "invite-dialog");
  await click(dialog.getByRole("button", { name: "Send invitation" }));

  await expect(
    page.getByText(`Invitation sent to Liam Patel${t}.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("tab", { name: /^Invitations/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Listed first, as waiting, with the day it was sent.
  const first = invitationRows(page).first();
  await expect(first).toContainText(`Liam Patel${t}`);
  await expect(first).toContainText(email);
  await expect(first.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(first).toContainText(shortDate());
  await shot(page, testInfo, "invitation-sent");

  // The member record exists with the chosen account type.
  const [made] = await memberRow(email);
  expect(made, "a member record was made").toBeTruthy();
  expect(await typeOf(made!.id)).toEqual([type.id]);

  // And it is still there after a reload.
  await page.reload();
  await expect(invitationRow(page, `Liam Patel${t}`)).toBeVisible();
});

test("Confirm submitting the invite dialog empty shows each field's error under it and keeps the dialog open", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  await signIn(context, officer.email);
  await openInvitations(page);

  const dialog = await openInviteDialog(page);
  await click(dialog.getByRole("button", { name: "Send invitation" }));
  await expect(dialog.getByText("Enter a first name.")).toBeVisible();
  await expect(dialog.getByText("Enter a last name.")).toBeVisible();
  await expect(
    dialog.getByText("Enter an email address, like name@example.com."),
  ).toBeVisible();
  await expect(dialog).toBeVisible();

  // Cancel closes it without making anyone.
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
});

test("Confirm inviting an email that belongs to a member says This email belongs to that member with a View profile link to them, keeps what was typed, and invites no one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const jordan = await makeMember({ firstName: "Jordan", lastName: `Lee${t}` });
  await signIn(context, officer.email);
  await openInvitations(page);

  const dialog = await openInviteDialog(page);
  await dialog.getByLabel("First name", { exact: true }).fill("Jo");
  await dialog.getByLabel("Last name", { exact: true }).fill(`Dup${t}`);
  await dialog.getByLabel("Email", { exact: true }).fill(jordan.email);
  await chooseType(dialog, `Invitee${t}`);
  await click(dialog.getByRole("button", { name: "Send invitation" }));

  await expect(
    dialog.getByText(`This email belongs to Jordan Lee${t}.`),
  ).toBeVisible();
  const view = dialog.getByRole("link", { name: "View profile" });
  await expect(view).toHaveAttribute(
    "href",
    new RegExp(`/members/${jordan.id}$`),
  );
  await expect(dialog.getByLabel("First name", { exact: true })).toHaveValue(
    "Jo",
  );
  await expect(dialog.getByLabel("Email", { exact: true })).toHaveValue(
    jordan.email,
  );
  await shot(page, testInfo, "email-belongs-to-member");

  expect(await memberRow(jordan.email)).toHaveLength(1);
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(invitationRow(page, `Dup${t}`)).toHaveCount(0);
});

test("Confirm inviting an email that already has a waiting invitation says so, and the list keeps one row for it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const waiting = await seedInvitation(officer, {
    lastName: `Waiting${t}`,
    typeId: type.id,
  });
  await signIn(context, officer.email);
  await openInvitations(page);

  const dialog = await openInviteDialog(page);
  await dialog.getByLabel("First name", { exact: true }).fill("Again");
  await dialog.getByLabel("Last name", { exact: true }).fill(`Twice${t}`);
  await dialog.getByLabel("Email", { exact: true }).fill(waiting.email);
  await chooseType(dialog, `Invitee${t}`);
  await click(dialog.getByRole("button", { name: "Send invitation" }));

  await expect(
    dialog.getByText(/This email already has an invitation\./),
  ).toBeVisible();
  await shot(page, testInfo, "email-already-invited");
  expect(await memberRow(waiting.email)).toHaveLength(1);
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(invitationRow(page, `Twice${t}`)).toHaveCount(0);
  await expect(
    invitationRows(page).filter({ hasText: waiting.email }),
  ).toHaveCount(1);
});

test("Confirm the invitation list shows each invitation's state and when it was sent, bouncing first, then expired, then waiting, and accepted ones only when asked for", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const waiting = await seedInvitation(officer, {
    lastName: `Waiting${t}`,
    typeId: type.id,
  });
  const accepted = await seedInvitation(officer, {
    lastName: `Accepted${t}`,
    typeId: type.id,
  });
  const bouncing = await seedInvitation(officer, {
    lastName: `Bouncing${t}`,
    typeId: type.id,
  });
  const expired = await seedInvitation(officer, {
    lastName: `Expired${t}`,
    typeId: type.id,
  });
  await markAccepted(accepted.memberId);
  await markBounced(bouncing.memberId);
  await markExpired(expired.memberId);

  await signIn(context, officer.email);
  await openInvitations(page);

  // To start the list shows what's not accepted yet.
  await expect(page.getByRole("combobox", { name: /^Show/ })).toContainText(
    "Not accepted",
  );
  await expect(invitationRow(page, waiting.name)).toBeVisible();
  await expect(invitationRow(page, accepted.name)).toHaveCount(0);

  await expect(
    invitationRow(page, bouncing.name).getByText("Email bounces", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(invitationRow(page, bouncing.name)).toContainText(/Bounced/);
  await expect(
    invitationRow(page, expired.name).getByText("Expired", { exact: true }),
  ).toBeVisible();
  const waitingRow = invitationRow(page, waiting.name);
  await expect(waitingRow.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(waitingRow).toContainText(waiting.email);
  await expect(waitingRow).toContainText(shortDate());
  await expect(invitationRow(page, bouncing.name)).toContainText(shortDate());

  expect(
    await namesInOrder(page, [waiting.name, expired.name, bouncing.name]),
  ).toEqual([bouncing.name, expired.name, waiting.name]);
  await shot(page, testInfo, "invitation-list");

  // Accepted ones are one choice away.
  await showOnly(page, /^Accepted/);
  const acceptedRow = invitationRow(page, accepted.name);
  await expect(
    acceptedRow.getByText("Accepted", { exact: true }),
  ).toBeVisible();
  await expect(invitationRow(page, waiting.name)).toHaveCount(0);
  await shot(page, testInfo, "invitation-list-accepted");

  await showOnly(page, /^All/);
  for (const who of [waiting, accepted, bouncing, expired]) {
    await expect(invitationRow(page, who.name)).toBeVisible();
  }
  expect(
    await namesInOrder(page, [
      accepted.name,
      waiting.name,
      expired.name,
      bouncing.name,
    ]),
  ).toEqual([bouncing.name, expired.name, waiting.name, accepted.name]);

  // Only bouncing, only expired.
  await showOnly(page, /^Email bounces/);
  await expect(invitationRow(page, bouncing.name)).toBeVisible();
  await expect(invitationRow(page, waiting.name)).toHaveCount(0);
  await showOnly(page, /^Expired/);
  await expect(invitationRow(page, expired.name)).toBeVisible();
  await expect(invitationRow(page, bouncing.name)).toHaveCount(0);
});

test("Confirm Fix email on a bouncing row sends the invitation again to the corrected address, the bounce mark goes and the row is waiting", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const grace = await seedInvitation(officer, {
    firstName: "Grace",
    lastName: `Liu${t}`,
    typeId: type.id,
  });
  await markBounced(grace.memberId);
  const fixed = `grace-fixed-${t}@example.test`;

  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, grace.name);
  await expect(row.getByText("Email bounces", { exact: true })).toBeVisible();
  await click(row.getByRole("button", { name: "Fix email" }));

  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: `Fix the email for ${grace.name}` }),
  ).toBeVisible();
  const field = dialog.getByLabel("Email", { exact: true });
  await expect(field).toHaveValue(grace.email);
  await expect(
    dialog.getByText("HQ sends a new invitation to this address."),
  ).toBeVisible();
  await field.fill(fixed);
  await shot(page, testInfo, "fix-email");
  await click(dialog.getByRole("button", { name: "Send invitation" }));

  await expect(page.getByText(`Invitation sent to ${fixed}.`)).toBeVisible();
  await expect(dialog).toBeHidden();
  const after = invitationRow(page, grace.name);
  await expect(after).toContainText(fixed);
  await expect(after.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(after.getByText("Email bounces", { exact: true })).toHaveCount(
    0,
  );

  const [saved] = await memberRow(fixed);
  expect(saved?.id).toBe(grace.memberId);
  expect(saved?.email_bounced_at).toBeNull();
  expect(await memberRow(grace.email)).toHaveLength(0);
});

test("Confirm Fix email refuses an address that belongs to another member, and the row stays bouncing", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const other = await makeMember({ firstName: "Jordan", lastName: `Lee${t}` });
  const ben = await seedInvitation(officer, {
    lastName: `Bounce${t}`,
    typeId: type.id,
  });
  await markBounced(ben.memberId);

  await signIn(context, officer.email);
  await openInvitations(page);
  await click(
    invitationRow(page, ben.name).getByRole("button", { name: "Fix email" }),
  );
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email", { exact: true }).fill(other.email);
  await click(dialog.getByRole("button", { name: "Send invitation" }));
  await expect(
    dialog.getByText(`This email belongs to Jordan Lee${t}.`),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "View profile" }),
  ).toHaveAttribute("href", new RegExp(`/members/${other.id}$`));
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(
    invitationRow(page, ben.name).getByText("Email bounces", { exact: true }),
  ).toBeVisible();
});

test("Confirm resending a waiting invitation from its menu and an expired one from its Resend button each shows the toast Sent a new invitation, and the old link no longer works", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const waiting = await seedInvitation(officer, {
    lastName: `Waiting${t}`,
    typeId: type.id,
  });
  const expired = await seedInvitation(officer, {
    lastName: `Expired${t}`,
    typeId: type.id,
  });
  await markExpired(expired.memberId);

  await signIn(context, officer.email);
  await openInvitations(page);

  // A waiting row has no Resend button: it's in the row's menu.
  const waitingRow = invitationRow(page, waiting.name);
  await expect(
    waitingRow.getByRole("button", { name: "Resend", exact: true }),
  ).toHaveCount(0);
  await click(waitingRow.getByRole("button"));
  await shot(page, testInfo, "invitation-menu");
  await click(page.getByRole("menuitem", { name: "Resend invitation" }));
  const toast = "Sent a new invitation. The old link no longer works.";
  await expect(page.getByText(toast)).toBeVisible();
  await expect(invitationRow(page, waiting.name)).toBeVisible();

  // The first toast has to be gone, or it would pass for the second one.
  await expect(page.getByText(toast)).toHaveCount(0, { timeout: 15_000 });
  // An expired one has Resend, and is waiting again afterwards.
  await click(
    invitationRow(page, expired.name).getByRole("button", {
      name: "Resend",
      exact: true,
    }),
  );
  await expect(page.getByText(toast)).toBeVisible();
  await page.reload();
  await expect(
    invitationRow(page, expired.name).getByText("Waiting", { exact: true }),
  ).toBeVisible();
  await expect(
    invitationRow(page, expired.name).getByText("Expired", { exact: true }),
  ).toHaveCount(0);
});

test("Confirm the menu's Membership entry leads an officer who can invite to the invitation list, and a member without that permission has no entry and is refused the page", async ({
  context,
  page,
}) => {
  const t = tag();
  const inviter = await makeInviter(`Inviter${t}`);
  await signIn(context, inviter.email);
  await page.goto("/");
  const menu = await openMenu(page);
  const entry = menu.getByRole("link", { name: "Membership", exact: true });
  await expect(entry).toBeVisible();
  // The entry opens the Members tab; the list is the tab beside it.
  await expect(entry).toHaveAttribute("href", /\/members\/manage$/);
  await click(entry);
  await expect(page).toHaveURL(/\/members\/manage$/);
  await click(page.getByRole("tab", { name: /^Invitations/ }));
  await expect(page).toHaveURL(new RegExp(`${INVITATIONS}$`));
  await expect(
    page.getByRole("heading", { name: "Membership", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Invite someone" }).first(),
  ).toBeVisible();

  // Seeded: an alumnus with no grants.
  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const plainMenu = await openMenu(page);
  await expectNotInMenu(page, plainMenu, [link("Membership")]);
  await expectRefused(page, INVITATIONS);
});

test("Confirm an officer who can manage the roster but not invite is refused the invitation list", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeOfficer(`Roster${t}`);
  await signIn(context, officer.email);
  await expectRefused(page, INVITATIONS);
});

test("Confirm the Invitations table scrolls inside its box, never the whole page, on a narrow desktop", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const type = await makeAccountType(`Invited ${t}`);
  await seedInvitation(officer, {
    firstName: "Anastasia-Gabrielle",
    lastName: `Featherstonehaughvanderbiltworthington ${t}`,
    email:
      `anastasia.gabrielle.Featherstonehaughvanderbiltworthington.${t}@example.test`.toLowerCase(),
    typeId: type.id,
  });
  await signIn(context, officer.email);
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(INVITATIONS);
  await expect(main(page).getByRole("table")).toContainText(t);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "invitations-table");
});

test("Confirm an invitation that couldn't go out is labelled Not sent, is found by the Not sent filter, and Resend puts it back to Waiting", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  // Imported with no address, then given one by an officer who has invitations
  // switched off.
  const editor = await makeMember({ lastName: `Editor${t}`, signIn: true });
  await grantOnly(editor.id, "edit-member-details");
  const person = await makeMember({ lastName: `Later${t}`, email: null });
  const now = new Date();
  await getDb()
    .insert(invitations)
    .values({
      memberId: person.id,
      tokenHash: newInvitationToken().tokenHash,
      sentAt: now,
      expiresAt: invitationExpiry(now),
    });
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on except invitations";
  try {
    const added = await changeMemberEmail(
      getDb(),
      { memberId: editor.id },
      { memberId: person.id, email: `later-${t}@example.test` },
    );
    expect(added.ok, JSON.stringify(added)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }

  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, `Pat Later${t}`);
  await expect(row.getByText("Not sent", { exact: true })).toBeVisible();
  await shot(page, testInfo, "invitation-not-sent");

  // The filter has it, with a count, between bounces and expired ones.
  const show = page.getByRole("combobox", { name: /^Show/ });
  let choices: string[];
  if ((await show.evaluate((el) => el.tagName)) === "SELECT") {
    choices = await show.locator("option").allInnerTexts();
  } else {
    await click(show);
    choices = await page.getByRole("option").allInnerTexts();
    await page.keyboard.press("Escape");
  }
  const at = (label: string) => choices.findIndex((c) => c.startsWith(label));
  expect(choices[at("Not sent")]).toMatch(/^Not sent \([1-9]\d*\)$/);
  expect(at("Not sent")).toBe(at("Email bounces") + 1);
  expect(at("Expired")).toBe(at("Not sent") + 1);
  await showOnly(page, /^Not sent/);
  await expect(row).toBeVisible();

  await click(row.getByRole("button", { name: "Resend", exact: true }));
  await expect(row).toHaveCount(0);
  await showOnly(page, /^All/);
  await expect(row.getByText("Waiting", { exact: true })).toBeVisible();
});
