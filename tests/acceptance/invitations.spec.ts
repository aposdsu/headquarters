import type { Page } from "@playwright/test";
import { changeMemberEmail } from "../../server/actions/members.ts";
import { getDb } from "../../server/db/index.ts";
import { emailSends, invitations, members } from "../../server/db/schema.ts";
import { sendInvitationEmail } from "../../server/email/invite.ts";
import type { sendEmails } from "../../server/email/send.ts";
import {
  invitationExpiry,
  newInvitationToken,
} from "../../server/invitations.ts";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { resendInvitation } from "../../server/actions/invitations.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { test } from "./sending-account-helpers";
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
  markSent,
  holdFor,
  invitationId,
  keepGoingOut,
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
import { expectUnderlined } from "./link-underline-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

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
test.use({ everyTestNeedsEmail: true });

async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await bodyText(page)).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(
    page.getByRole("button", { name: "Invite someone" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("First name", { exact: true })).toHaveCount(0);
}

test("Confirm an officer invites a person from the Invite someone dialog, the toast says Invitation sent to the person's name, and their new row is first in the list, going out and due today, and waiting once it's sent", async ({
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

  // Listed first, as going out, with the day it's due.
  const first = invitationRows(page).first();
  await expect(first).toContainText(`Liam Patel${t}`);
  await expect(first).toContainText(email);
  await expect(first.getByText("Going out", { exact: true })).toBeVisible();
  await expect(first).toContainText(`Due ${shortDate()}`);
  await shot(page, testInfo, "invitation-sent");

  // The member record exists with the chosen account type.
  const [made] = await memberRow(email);
  expect(made, "a member record was made").toBeTruthy();
  expect(await typeOf(made!.id)).toEqual([type.id]);

  // And once its email has gone it's waiting, with the day it went.
  await markSent(made!.id);
  await page.reload();
  const sent = invitationRow(page, `Liam Patel${t}`);
  await expect(sent.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(sent).toContainText(shortDate());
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
  await expectUnderlined(page, view);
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

test("Confirm Fix email on a bouncing row sends the invitation again to the corrected address, the bounce mark goes and the row is going out", async ({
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
    dialog.getByText("The app sends a new invitation to this address."),
  ).toBeVisible();
  await field.fill(fixed);
  await shot(page, testInfo, "fix-email");
  await click(dialog.getByRole("button", { name: "Send invitation" }));

  await expect(page.getByText(`Invitation sent to ${fixed}.`)).toBeVisible();
  await expect(dialog).toBeHidden();
  const after = invitationRow(page, grace.name);
  await expect(after).toContainText(fixed);
  await expect(after.getByText("Going out", { exact: true })).toBeVisible();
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

  // The first toast has to be gone, or it would pass for the second one. It
  // stays while the pointer rests on it, as it may after the menu, so move off.
  await page.mouse.move(0, 0);
  await expect(page.getByText(toast)).toHaveCount(0, { timeout: 15_000 });
  // An expired one has Resend, and is going out again afterwards.
  await click(
    invitationRow(page, expired.name).getByRole("button", {
      name: "Resend",
      exact: true,
    }),
  );
  await expect(page.getByText(toast)).toBeVisible();
  await page.reload();
  await expect(
    invitationRow(page, expired.name).getByText("Going out", { exact: true }),
  ).toBeVisible();
  await expect(
    invitationRow(page, expired.name).getByText("Expired", { exact: true }),
  ).toHaveCount(0);
});

for (const { when, days } of [
  { when: "before its day", days: 10 },
  { when: "from its day until it's sent", days: 0 },
]) {
  test(`Confirm an invitation that's going out reads so ${when}, with no Resend, only Change email and Cancel invitation in its menu`, async ({
    context,
    page,
  }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Invitee${t}`);
    const officer = await makeInviter(`Inviter${t}`);
    const person = await seedInvitation(officer, {
      lastName: `Going${t}`,
      typeId: type.id,
      goingOut: true,
    });
    if (days > 0) await holdFor(person.memberId, days);
    // One held for a coming day is counted by the admins' warning, so it goes.
    const drop = () =>
      getDb().$client.query("delete from invitations where member_id = $1", [
        person.memberId,
      ]);
    try {
      const day = shortDate(new Date(Date.now() + days * 24 * 60 * 60 * 1000));

      await signIn(context, officer.email);
      await openInvitations(page);
      const row = invitationRow(page, person.name);
      await expect(row.getByText("Going out", { exact: true })).toBeVisible();
      if (isPhone(page)) {
        await expect(row).toContainText(
          days > 0 ? `Goes out ${day}` : `Due ${day} · sent automatically`,
        );
      } else {
        // The table's Sent and Expires columns.
        await expect(
          row.getByRole("cell", {
            name: days > 0 ? `Goes out ${day}` : `Due ${day}`,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          row.getByRole("cell", { name: "—", exact: true }),
        ).toBeVisible();
      }
      await expect(row).not.toContainText(/Sent|expires/);
      await shot(page, testInfo, `going-out-${days > 0 ? "held" : "due"}`);

      // Its "…" is the only button, and offers no Resend.
      await expect(row.getByRole("button")).toHaveCount(1);
      await click(row.getByRole("button", { name: `More for ${person.name}` }));
      await expect(page.getByRole("menuitem")).toHaveText([
        "Change email",
        "Cancel invitation…",
      ]);
      await expect(page.getByRole("separator")).toHaveCount(1);
      // Closed, so the check after the test reads the page and not behind a menu.
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    } finally {
      if (days > 0) await drop();
    }
  });
}

test("Confirm Resend pressed on a page opened before the invitation was going out again sends nothing and says it's sent automatically", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const person = await seedInvitation(officer, {
    lastName: `Stale${t}`,
    typeId: type.id,
  });
  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, person.name);
  await expect(row.getByText("Waiting", { exact: true })).toBeVisible();

  // Someone else sends it again, and it hasn't gone yet.
  const id = await invitationId(person.memberId);
  const again = await resendInvitation(
    getDb(),
    { memberId: officer.id },
    { invitationId: id },
  );
  expect(again).toMatchObject({ ok: true });
  await keepGoingOut(person.memberId);
  const queued = async () =>
    (
      await getDb().$client.query(
        "select 1 from outbox where payload::text like '%' || $1 || '%'",
        [id],
      )
    ).rows.length;
  const before = await queued();

  await click(row.getByRole("button", { name: `More for ${person.name}` }));
  await click(page.getByRole("menuitem", { name: "Resend invitation" }));
  await expect(
    page.getByText("Not sent yet. It's sent automatically."),
  ).toBeVisible();
  expect(await queued()).toBe(before);
});

const RESEND_LIMIT =
  "Today's limit for resending this invitation is reached. Try again tomorrow.";

/** Every resend this invitation has for today is used. */
async function useUpResends(memberId: string) {
  await getDb().$client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 5, $2)`,
    [`invitation-resend|${await invitationId(memberId)}`, Date.now()],
  );
}

test("Confirm with the day's resends used up, Resend says to try again tomorrow, and Change email says so only for the same address", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Invitee${t}`);
  const officer = await makeInviter(`Inviter${t}`);
  const person = await seedInvitation(officer, {
    lastName: `Often${t}`,
    typeId: type.id,
  });
  await useUpResends(person.memberId);
  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, person.name);
  const menu = row.getByRole("button", { name: `More for ${person.name}` });

  await click(menu);
  await click(page.getByRole("menuitem", { name: "Resend invitation" }));
  await expect(page.getByText(RESEND_LIMIT)).toBeVisible();
  await expect(row.getByText("Waiting", { exact: true })).toBeVisible();
  await shot(page, testInfo, "resend-limit");

  await click(menu);
  await click(page.getByRole("menuitem", { name: "Change email" }));
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Email", { exact: true });
  const send = dialog.getByRole("button", { name: "Send invitation" });
  const said = dialog.getByText(RESEND_LIMIT);
  const fixed = `often-fixed-${t}@example.test`;
  await expect(field).toHaveValue(person.email);
  await click(send);
  await expect(said).toBeVisible();
  await expect(send).toBeDisabled();
  await shot(page, testInfo, "change-email-limit");

  await field.fill(fixed);
  await expect(said).toHaveCount(0);
  await expect(send).toBeEnabled();
  await field.fill(person.email);
  await click(send);
  await expect(said).toBeVisible();
  await expect(send).toBeDisabled();

  await field.fill(fixed);
  await click(send);
  await expect(page.getByText(`Invitation sent to ${fixed}.`)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText(fixed);
  expect((await memberRow(fixed))[0]?.id).toBe(person.memberId);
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

test("Confirm an invitation that couldn't go out is labelled Not sent, is found by the Not sent filter, and Resend puts it back to Going out", async ({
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
  // There's no old link to stop.
  await expect(
    page.getByText(`Invitation sent to later-${t}@example.test.`),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
  await showOnly(page, /^All/);
  await expect(row.getByText("Going out", { exact: true })).toBeVisible();
});

const DAY = 24 * 60 * 60 * 1000;

/** Takes an email as sent, and records it as the real one does. */
const taken: typeof sendEmails = async ({ emails, jobKey, db }) => {
  for (const { to, kind } of emails) {
    await db.insert(emailSends).values({
      jobKey,
      address: to.address.toLowerCase(),
      kind,
      sentAt: new Date(),
    });
  }
};

/** Someone with an invitation that was due at `due`. */
async function invitationDue(
  officer: { id: string },
  lastName: string,
  due: Date,
  email?: string | null,
) {
  const person = await makeMember({ lastName, email });
  const { token, tokenHash } = newInvitationToken();
  const [made] = await getDb()
    .insert(invitations)
    .values({
      memberId: person.id,
      tokenHash,
      sentAt: due,
      expiresAt: invitationExpiry(due),
      invitedByMemberId: officer.id,
    })
    .returning({ id: invitations.id });
  return {
    ...person,
    name: `Pat ${lastName}`,
    invitationId: made!.id,
    /** HQ's own job for this one email, and no other. */
    send: () =>
      sendInvitationEmail(taken)({
        payload: { invitationId: made!.id, sendId: randomUUID(), token },
        db: getDb(),
        step: (_name, work) => work(),
      }),
  };
}

const change = (id: string, values: Partial<typeof members.$inferInsert>) =>
  getDb().update(members).set(values).where(eq(members.id, id));

test("Confirm each Not sent invitation says on which day it wasn't sent and why", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  // Someone who may see removed members is told when that was why.
  await grantOnly(officer.id, "remove-members");
  const due = new Date(Date.now() - 2 * DAY);
  // Over the 30 days HQ goes on trying to send one.
  const longAgo = new Date(Date.now() - 40 * DAY);

  const removed = await invitationDue(officer, `Removed${t}`, due);
  await change(removed.id, { removedAt: new Date() });
  await removed.send();
  await change(removed.id, { removedAt: null });

  const bouncing = await invitationDue(officer, `Bounced${t}`, due);
  await change(bouncing.id, { emailBouncedAt: new Date() });
  await bouncing.send();
  await change(bouncing.id, { emailBouncedAt: null });

  const nameless = await invitationDue(officer, `Nameless${t}`, due);
  await change(nameless.id, { email: null });
  await nameless.send();
  await change(nameless.id, { email: nameless.email });

  const tooLate = await invitationDue(officer, `Late${t}`, longAgo);
  await tooLate.send();

  // It went out, then an officer with invitations switched off corrected the
  // address.
  const moved = await invitationDue(officer, `Moved${t}`, due);
  await moved.send();
  const editor = await makeMember({ lastName: `Editor${t}`, signIn: true });
  await grantOnly(editor.id, "edit-member-details");
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on except invitations";
  try {
    const changed = await changeMemberEmail(
      getDb(),
      { memberId: editor.id },
      { memberId: moved.id, email: `moved-${t}@example.test` },
    );
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }

  // One HQ has no reason for.
  const unknown = await invitationDue(officer, `Unsaid${t}`, due);
  await getDb()
    .update(invitations)
    .set({ expiresAt: due })
    .where(eq(invitations.id, unknown.invitationId));

  await signIn(context, officer.email);
  await openInvitations(page);
  await showOnly(page, /^Not sent/);
  for (const [person, words] of [
    [
      removed,
      `Not sent ${shortDate(due)}. They weren't in the chapter that day.`,
    ],
    [bouncing, `Not sent ${shortDate(due)}. Their email was bouncing.`],
    [nameless, `Not sent ${shortDate(due)}. They had no email that day.`],
    [
      tooLate,
      `Not sent ${shortDate(longAgo)}. The app stopped trying after 30 days.`,
    ],
    [moved, "Their email was changed, so the old invitation stopped."],
    [unknown, `Not sent ${shortDate(due)}.`],
  ] as const) {
    await expect(invitationRow(page, person.name)).toContainText(words);
  }
  await expect(invitationRow(page, moved.name)).not.toContainText(
    `Not sent ${shortDate(due)}`,
  );
  await expect(invitationRow(page, unknown.name)).not.toContainText(
    /Their |They /,
  );
  // On a desktop's table, Sent and Expires have nothing to say.
  if (!isPhone(page)) {
    await expect(
      invitationRow(page, removed.name).getByRole("cell", {
        name: "—",
        exact: true,
      }),
    ).toHaveCount(2);
  }
  await shot(page, testInfo, "invitations-not-sent-why");

  // The row's menu sends it too, with the same words as the button.
  await click(
    invitationRow(page, removed.name).getByRole("button", {
      name: `More for ${removed.name}`,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Resend invitation" }));
  await expect(
    page.getByText(`Invitation sent to ${removed.email}.`),
  ).toBeVisible();
  await expect(invitationRow(page, removed.name)).toHaveCount(0);
});

test("Confirm an officer who can't see removed members isn't told an invitation wasn't sent because the person wasn't in the chapter", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const due = new Date(Date.now() - 2 * DAY);
  const removed = await invitationDue(officer, `Removed${t}`, due);
  await change(removed.id, { removedAt: new Date() });
  await removed.send();
  await change(removed.id, { removedAt: null });

  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, removed.name);
  await expect(row).toContainText(`Not sent ${shortDate(due)}.`);
  await expect(row).not.toContainText("in the chapter");
});

test("Confirm an invitation whose email came back reads Not sent, says Gmail couldn't deliver it that day and that it may go through now, and Resend says the old link no longer works", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's table: its Sent and Expires columns");
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const due = new Date(Date.now() - 2 * DAY);
  const person = await invitationDue(officer, `Returned${t}`, due);
  // It went out and came back, so its link still has its days.
  await getDb()
    .update(invitations)
    .set({ notSentReason: "not-delivered" })
    .where(eq(invitations.id, person.invitationId));

  await signIn(context, officer.email);
  await openInvitations(page);
  const row = invitationRow(page, person.name);
  await expect(row.getByText("Not sent", { exact: true })).toBeVisible();
  await expect(row).toContainText(
    `Gmail couldn't deliver it on ${shortDate(due)}. It may go through now.`,
  );
  await expect(row).not.toContainText(`Not sent ${shortDate(due)}`);
  await expect(row.getByRole("cell", { name: "—", exact: true })).toHaveCount(
    2,
  );
  await shot(page, testInfo, "invitation-came-back");

  await click(row.getByRole("button", { name: "Resend", exact: true }));
  await expect(
    page.getByText("Sent a new invitation. The old link no longer works."),
  ).toBeVisible();
  await expect(row.getByText("Going out", { exact: true })).toBeVisible();
});

test("Confirm the invitation list is in order of bounces, not sent, expired, no email, waiting and accepted", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const due = new Date(Date.now() - DAY);
  const of = (name: string, email?: string | null) =>
    invitationDue(officer, `${name}${t}`, due, email);
  const accepted = await of("Accepted");
  const waiting = await of("Waiting");
  const noEmail = await of("Noemail", null);
  const expired = await of("Expired");
  const notSent = await of("Unsent");
  const bouncing = await of("Bouncing");
  await markAccepted(accepted.id);
  await markExpired(expired.id);
  await markBounced(bouncing.id);
  await getDb()
    .update(invitations)
    .set({ expiresAt: due })
    .where(eq(invitations.id, notSent.invitationId));

  await signIn(context, officer.email);
  await openInvitations(page);
  await showOnly(page, /^All/);
  const inOrder = [bouncing, notSent, expired, noEmail, waiting, accepted].map(
    (p) => p.name,
  );
  await expect(invitationRow(page, accepted.name)).toBeVisible();
  expect(await namesInOrder(page, [...inOrder].reverse())).toEqual(inOrder);
});

/** Resends from a row's own button, by keyboard. */
async function pressResend(page: Page, name: string) {
  const button = invitationRow(page, name).getByRole("button", {
    name: "Resend",
    exact: true,
  });
  await button.focus();
  await page.keyboard.press("Enter");
}

/** Resends from a row's menu, by keyboard. */
async function chooseResend(page: Page, name: string) {
  await invitationRow(page, name)
    .getByRole("button", { name: `More for ${name}` })
    .focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Resend invitation" });
  await item.focus();
  await page.keyboard.press("Enter");
}

test("Confirm after Resend by keyboard, from the button or the menu, focus is on that row's next control", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const due = new Date(Date.now() - DAY);
  const expired = await invitationDue(officer, `Ran${t}`, due);
  const waiting = await invitationDue(officer, `Still${t}`, due);
  await markExpired(expired.id);

  await signIn(context, officer.email);
  await openInvitations(page);
  for (const [resend, person] of [
    [pressResend, expired],
    [chooseResend, waiting],
  ] as const) {
    await resend(page, person.name);
    const more = invitationRow(page, person.name).getByRole("button", {
      name: `More for ${person.name}`,
    });
    const toast = page.getByText(
      "Sent a new invitation. The old link no longer works.",
    );
    await expect(toast).toBeVisible();
    await expect(more).toBeFocused();
    // Gone before the next one, or it would pass for it.
    await expect(toast).toHaveCount(0, { timeout: 15_000 });
  }
});

test("Confirm with Not sent chosen, resending by keyboard moves focus to the row that takes its place", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  // Far ahead, so these three are first in the list and next to each other.
  const people = [];
  for (const [at, name] of ["First", "Second", "Third"].entries()) {
    const due = new Date(Date.UTC(2099, 0, 20 - at));
    const person = await invitationDue(officer, `${name}${t}`, due);
    await getDb()
      .update(invitations)
      .set({ expiresAt: due })
      .where(eq(invitations.id, person.invitationId));
    people.push(person);
  }
  const [first, second, third] = people;
  const hasFocus = (name: string) => () =>
    invitationRow(page, name).evaluate((el) =>
      el.contains(document.activeElement),
    );
  try {
    await signIn(context, officer.email);
    await openInvitations(page);
    await showOnly(page, /^Not sent/);

    await pressResend(page, first!.name);
    await expect(invitationRow(page, first!.name)).toHaveCount(0);
    await expect.poll(hasFocus(second!.name)).toBe(true);

    await chooseResend(page, second!.name);
    await expect(invitationRow(page, second!.name)).toHaveCount(0);
    await expect.poll(hasFocus(third!.name)).toBe(true);
  } finally {
    for (const person of people) {
      await getDb()
        .delete(invitations)
        .where(eq(invitations.id, person.invitationId));
    }
  }
});

test("Confirm without JavaScript on a phone someone who also has PNM visibility can still open Import from Invitations", async ({
  browser,
  baseURL,
  viewport,
  page,
}) => {
  test.skip(!isPhone(page), "Only phones trade Import for a menu button.");
  const officer = await makeInviter(`Inviter${tag()}`);
  await grantOnly(officer.id, "manage-families");
  const context = await browser.newContext({
    baseURL,
    viewport,
    javaScriptEnabled: false,
  });
  try {
    await signIn(context, officer.email);
    const phone = await context.newPage();
    await phone.goto(INVITATIONS);
    const importLink = phone.getByRole("link", { name: "Import", exact: true });
    await expect(importLink).toBeVisible();
    await importLink.click();
    await expect(phone).toHaveURL(/\/members\/import$/);
  } finally {
    await context.close();
  }
});
