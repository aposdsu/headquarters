// Helpers for the invitation specs (the invitation list and the invite
// dialog). Every test makes its own officer, account type and members, with
// names no other test uses, so parallel tests never share anything and nothing
// seeded is changed. Invitations are made through the real action, so the
// helpers don't depend on how the table is laid out; the states an action can't
// reach yet (accepted, bouncing, expired) are set with SQL on the columns
// `invitations.accepted_at`, `invitations.expires_at` and `members.email_bounced_at`.
//
// Assumed markup (the tests find things by role and visible text):
// - the page is /members/invitations, titled "Membership", with an "Invitations" tab;
// - an invitation is a table row (desktop) or a list item (phone and tablet)
//   holding the person's name, their email, a status label and their action;
// - "Show" is a select (a native one or one that opens a list of options).
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { inviteMember } from "../../server/actions/invitations.ts";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { ADDRESS, saveConnection } from "./google-connection-helpers";
import { THIS_TERM, makeMember, makeAccountType, tag } from "./roster-helpers";
import { click } from "./shell-helpers";

export { makeAccountType, makeMember, tag };

export const INVITATIONS = "/members/invitations";

/** Gives a member one permission and nothing else, this term, through a role of its own. */
export async function grantOnly(memberId: string, permission: string) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Invite ${randomUUID().slice(0, 8)}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: permission as never });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId });
}

/**
 * The sending account, connected as the chapter's address, so HQ can send
 * email: without one, officers are told it can't. It shows no warning to
 * anyone, so specs running beside this one see nothing of it.
 */
export async function connectSending() {
  const { $client } = getDb();
  await $client.query(
    `insert into chapter_settings (name, value) values ('sendingEmail', $1)
     on conflict (name) do nothing`,
    [ADDRESS.sending],
  );
  const { rows } = await $client.query<{ value: string }>(
    "select value from chapter_settings where name = 'sendingEmail'",
  );
  await saveConnection("sending", rows[0]!.value);
}

/** An officer: a member with a sign-in whose only grant is "Invite and import members". */
export async function makeInviter(lastName: string) {
  await connectSending();
  const officer = await makeMember({ lastName, signIn: true });
  await grantOnly(officer.id, "invite-and-import-members");
  return officer;
}

export type Invited = {
  memberId: string;
  name: string;
  email: string;
  firstName: string;
  lastName: string;
};

const INVITE_EMAILS = "('invite-email', 'invite-email-batch')";

/** The unsent rows that carry this member's invitation. */
const THEIRS = `done_at is null and kind in ${INVITE_EMAILS} and exists (
  select 1 from invitations i
   where i.member_id = $1 and outbox.payload::text like '%' || i.id::text || '%')`;

/**
 * Their invitation's email has gone: it's listed as waiting. The browser tests'
 * server sends none by itself.
 */
export const markSent = (memberId: string) =>
  getDb().$client.query(`update outbox set done_at = now() where ${THEIRS}`, [
    memberId,
  ]);

/**
 * Their invitation stays going out: no delivery another test runs takes its
 * email, which is held as one being sent is.
 */
export const keepGoingOut = (memberId: string) =>
  getDb().$client.query(
    `update outbox set claimed_until = now() + interval '1 day' where ${THEIRS}`,
    [memberId],
  );

/** Going out, and not due for this many days. */
export async function holdFor(memberId: string, days: number) {
  await keepGoingOut(memberId);
  await getDb().$client.query(
    `update invitations set sent_at = now() + make_interval(days => $2),
       expires_at = now() + make_interval(days => $2 + 7)
     where member_id = $1`,
    [memberId, days],
  );
}

export async function invitationId(memberId: string) {
  const { rows } = await getDb().$client.query<{ id: string }>(
    "select id from invitations where member_id = $1",
    [memberId],
  );
  return rows[0]!.id;
}

/**
 * Invites a person through the action, as `by`, and returns who was made. The
 * invitation has been sent, unless it's to be going out.
 */
export async function seedInvitation(
  by: { id: string },
  input: {
    lastName: string;
    firstName?: string;
    email?: string;
    typeId: string;
    goingOut?: boolean;
  },
): Promise<Invited> {
  await connectSending();
  const firstName = input.firstName ?? "Pat";
  const email = input.email ?? `invitee-${tag()}@example.test`;
  const result = await inviteMember(
    getDb(),
    { memberId: by.id },
    {
      firstName,
      lastName: input.lastName,
      email,
      accountTypeId: input.typeId,
    },
  );
  if (!result.ok) throw new Error(`Couldn't invite: ${JSON.stringify(result)}`);
  const [member] = await getDb()
    .$client.query<{ id: string }>(
      "select id from members where lower(email) = $1",
      [email.toLowerCase()],
    )
    .then((r) => r.rows);
  await (input.goingOut ? keepGoingOut : markSent)(member!.id);
  return {
    memberId: member!.id,
    name: `${firstName} ${input.lastName}`,
    email,
    firstName,
    lastName: input.lastName,
  };
}

export const markBounced = (memberId: string) =>
  getDb().$client.query(
    "update members set email_bounced_at = now() where id = $1",
    [memberId],
  );

export const markAccepted = (memberId: string) =>
  getDb().$client.query(
    "update invitations set accepted_at = now() where member_id = $1",
    [memberId],
  );

/** Sent eight days ago, with a link that ran out yesterday. */
export const markExpired = (memberId: string) =>
  getDb().$client.query(
    "update invitations set sent_at = now() - interval '8 days', expires_at = now() - interval '1 day' where member_id = $1",
    [memberId],
  );

export async function memberRow(email: string) {
  const { rows } = await getDb().$client.query<{
    id: string;
    email: string;
    email_bounced_at: Date | null;
  }>(
    "select id, email, email_bounced_at from members where lower(email) = $1",
    [email.toLowerCase()],
  );
  return rows;
}

export async function typeOf(memberId: string) {
  const { rows } = await getDb().$client.query<{ account_type_id: string }>(
    "select account_type_id from member_account_types where member_id = $1",
    [memberId],
  );
  return rows.map((r) => r.account_type_id);
}

/** A date the way the list shows it ("Mar 12"), in the chapter's time zone. */
export const shortDate = (date: Date = new Date()) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
  }).format(date);

const main = (page: Page) => page.getByRole("main");

/** Every invitation on the page, in order: a row or a list item with a status label in it. */
export const invitationRows = (page: Page): Locator =>
  main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({
      hasText:
        /Going out|Waiting|Accepted|Expired|Email bounces|No email|Not sent/,
    });

/** One person's invitation, by name. */
export const invitationRow = (page: Page, name: string): Locator =>
  invitationRows(page).filter({ hasText: name }).first();

/** The names in the list, in the order shown. */
export async function namesInOrder(page: Page, names: string[]) {
  const texts = await invitationRows(page).allInnerTexts();
  return names
    .map((n) => ({ n, at: texts.findIndex((t) => t.includes(n)) }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.n);
}

/** Opens the Invitations page as the signed-in officer. */
export async function openInvitations(page: Page) {
  await page.goto(INVITATIONS);
  await expect(
    page.getByRole("heading", { name: "Membership", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Invitations/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

/** Chooses what the list shows: "Not accepted", "Email bounces", "Not sent", "Expired", "Going out", "Waiting", "Accepted" or "All". */
export async function showOnly(page: Page, label: RegExp) {
  const control = page.getByRole("combobox", { name: /^Show/ });
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    const options = await control.locator("option").allInnerTexts();
    const wanted = options.find((o) => label.test(o));
    expect(wanted, `a Show choice matching ${label}`).toBeTruthy();
    await control.selectOption({ label: wanted! });
    return;
  }
  await click(control);
  await click(page.getByRole("option", { name: label }));
}

/** Chooses an account type in the invite dialog's select, however it is built. */
export async function chooseType(dialog: Locator, name: string) {
  const control = dialog.getByRole("combobox", { name: "Account type" });
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: name });
    return;
  }
  await click(control);
  await click(dialog.page().getByRole("option", { name, exact: true }));
}

/** Opens the invite dialog (the header button, an icon button on phones). */
export async function openInviteDialog(page: Page) {
  await click(page.getByRole("button", { name: "Invite someone" }).first());
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Invite someone" }),
  ).toBeVisible();
  return dialog;
}
