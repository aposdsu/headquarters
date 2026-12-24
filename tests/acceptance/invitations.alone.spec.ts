// What the invitation list says about everyone's invitations together: the
// "Not sent" filter with nothing in it or one row left, how many are going out,
// and what's said while they can't go. It runs alone, and first clears the
// unsent invitations other tests left, and what they noted about email.
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { clearHeldInvitations } from "./google-connection-helpers";
import {
  chooseType,
  holdFor,
  invitationRow,
  invitationRows,
  makeAccountType,
  seedInvitation,
  makeInviter,
  markSent,
  openInvitations,
  openInviteDialog,
  showOnly,
  tag,
} from "./invitations-helpers";
import { connectSending } from "./sending-account-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

test.beforeEach(async () => {
  if (!process.env.DATABASE_URL) return;
  // One that wasn't sent has a link that ended by the time it was due.
  await getDb().$client.query(
    "delete from invitations where expires_at <= sent_at",
  );
  // And none is left going out.
  await getDb().$client.query(
    `update outbox set done_at = now()
     where done_at is null and kind in ('invite-email', 'invite-email-batch')`,
  );
  await emailWorks();
});

test.afterEach(async () => {
  if (!process.env.DATABASE_URL) return;
  await clearHeldInvitations();
  await emailWorks();
});

/** The sending account connected, with nothing noted against it. */
async function emailWorks() {
  await clearNotes();
  await connectSending();
}

/** As before anyone has connected the sending account. */
async function neverConnected() {
  await clearNotes();
  await getDb().$client.query(
    "delete from google_connections where account = 'sending'",
  );
}

async function clearNotes() {
  await getDb().$client.query(
    `delete from rate_limit
     where key like 'stopped:sending:%' or key like 'gmail-limit:%'
        or key = 'asked-while-stopped|sending'`,
  );
}

async function plant(key: string, at: number) {
  await getDb().$client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 1, $2)
     on conflict (key) do update set last_request = excluded.last_request`,
    [key, at],
  );
}

/** Gmail takes no more email from HQ for now. */
async function gmailFull() {
  await emailWorks();
  const hour = 60 * 60 * 1000;
  await plant("stopped:sending:limit", Date.now() - hour);
  await plant("gmail-limit:sending", Date.now() + hour);
  // Nothing asks Gmail, which would end the limit, during the test.
  await plant("asked-while-stopped|sending", Date.now() + hour);
}

/** Google ended HQ's access to the sending account. */
async function accountStopped() {
  await emailWorks();
  await getDb().$client.query(
    "update google_connections set broken_at = now() where account = 'sending'",
  );
}

/**
 * The page reads the flash's two lines. HQ reads whether it can send at most
 * half a minute late, so it's opened again until it says so.
 */
async function expectFlash(page: Page, first: string, second: string) {
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(first, { exact: true })).toBeVisible({
      timeout: 3_000,
    });
    await expect(page.getByText(second, { exact: true })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 45_000, intervals: [5_000] });
}

const BY_ITSELF =
  "HQ sends them by itself, a few at a time. You don't need to do anything, or resend any.";

async function goingOut(names: string[]) {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  const type = await makeAccountType(`Invitee${t}`);
  const people = [];
  for (const name of names) {
    people.push(
      await seedInvitation(officer, {
        lastName: `${name}${t}`,
        typeId: type.id,
        goingOut: true,
      }),
    );
  }
  return { t, officer, type, people };
}

test("Confirm while some are going out, their count sits between No email and Waiting, and an empty Not sent says when held ones go out, or None so far with none held", async ({
  context,
  page,
}) => {
  const { officer, people } = await goingOut(["Due", "Held"]);
  await holdFor(people[1]!.memberId, 10);
  await signIn(context, officer.email);
  await openInvitations(page);

  const show = page.getByRole("combobox", { name: /^Show/ });
  // A list that isn't the browser's own has its choices only while it's open.
  const native = (await show.evaluate((el) => el.tagName)) === "SELECT";
  if (!native) await click(show);
  const choices = native ? show.locator("option") : page.getByRole("option");
  await expect(choices.filter({ hasText: /^Going out/ })).toHaveCount(1);
  const options = (await choices.allInnerTexts()).map((o) => o.trim());
  if (!native) await page.keyboard.press("Escape");
  const at = (start: string) => options.findIndex((o) => o.startsWith(start));
  expect(options[at("Going out")]).toBe("Going out (2)");
  expect(at("Going out")).toBe(at("No email") + 1);
  expect(at("Waiting")).toBe(at("Going out") + 1);

  await showOnly(page, /^Going out \(2\)/);
  await expect(invitationRows(page)).toHaveCount(2);
  await showOnly(page, /^Not sent \(0\)/);
  await expect(page.getByText(/^Invitations go out on /)).toBeVisible();
  await expect(page.getByText("None so far.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Every invitation went out.")).toHaveCount(0);

  // The held one is due now, so both are going out and none waits for a day.
  await holdFor(people[1]!.memberId, 0);
  await openInvitations(page);
  await showOnly(page, /^Going out \(2\)/);
  await expect(invitationRows(page)).toHaveCount(2);
  await showOnly(page, /^Not sent \(0\)/);
  await expect(page.getByText("None so far.", { exact: true })).toBeVisible();
  await expect(page.getByText("Every invitation went out.")).toHaveCount(0);
});

test("Confirm inviting someone while Gmail takes no more says their invitation goes out by itself once it takes more", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const { t, officer, type } = await goingOut(["Waits"]);
  await gmailFull();
  await signIn(context, officer.email);
  await openInvitations(page);
  await expectFlash(
    page,
    "1 invitation is still going out.",
    "Gmail isn't taking more email from HQ for now. HQ sends the invitation by itself, within a day or so. You don't need to do anything, or resend it.",
  );

  const dialog = await openInviteDialog(page);
  await dialog.getByLabel("First name", { exact: true }).fill("Liam");
  await dialog.getByLabel("Last name", { exact: true }).fill(`Patel${t}`);
  await dialog
    .getByLabel("Email", { exact: true })
    .fill(`liam-${t}@example.test`);
  await chooseType(dialog, type.name);
  await click(dialog.getByRole("button", { name: "Send invitation" }));
  await expect(
    page.getByText(
      `Liam Patel${t}'s invitation goes out by itself, once Gmail takes more email.`,
    ),
  ).toBeVisible();
  await expect(
    invitationRow(page, `Liam Patel${t}`).getByText("Going out", {
      exact: true,
    }),
  ).toBeVisible();
});

test("Confirm with no sending account connected, the page says HQ can't send email, and inviting says their invitation goes out once it can", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const { t, officer, type } = await goingOut(["Unsendable"]);
  await neverConnected();
  await signIn(context, officer.email);
  await openInvitations(page);
  await expectFlash(
    page,
    "1 invitation hasn't gone out yet.",
    "HQ can't send email right now. The invitation goes out by itself once an admin fixes it. You don't need to resend it.",
  );

  const dialog = await openInviteDialog(page);
  await dialog.getByLabel("First name", { exact: true }).fill("Liam");
  await dialog.getByLabel("Last name", { exact: true }).fill(`Patel${t}`);
  await dialog
    .getByLabel("Email", { exact: true })
    .fill(`liam-${t}@example.test`);
  await chooseType(dialog, type.name);
  await click(dialog.getByRole("button", { name: "Send invitation" }));
  await expect(
    page.getByText(
      `Liam Patel${t}'s invitation goes out by itself, once HQ can send email again.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("2 invitations haven't gone out yet."),
  ).toBeVisible();
});

// Ends with email working, which is what HQ goes on believing for half a minute.
test("Confirm while invitations are due and haven't gone, the page says how many and why, until the last one is sent", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  const { officer, people } = await goingOut(["First", "Second", "Later"]);
  // Not due yet, so it isn't counted.
  await holdFor(people[2]!.memberId, 10);
  await signIn(context, officer.email);
  await openInvitations(page);

  await expectFlash(page, "2 invitations are still going out.", BY_ITSELF);
  await shot(page, testInfo, "going-out-flash");
  await gmailFull();
  await expectFlash(
    page,
    "2 invitations are still going out.",
    "Gmail isn't taking more email from HQ for now. HQ sends the rest by itself, within a day or so. You don't need to do anything, or resend any.",
  );
  await accountStopped();
  await expectFlash(
    page,
    "2 invitations haven't gone out yet.",
    "HQ can't send email right now. They go out by themselves once an admin fixes it. You don't need to resend any.",
  );
  await shot(page, testInfo, "going-out-flash-stopped");

  await markSent(people[0]!.memberId);
  await expectFlash(
    page,
    "1 invitation hasn't gone out yet.",
    "HQ can't send email right now. The invitation goes out by itself once an admin fixes it. You don't need to resend it.",
  );
  await gmailFull();
  await expectFlash(
    page,
    "1 invitation is still going out.",
    "Gmail isn't taking more email from HQ for now. HQ sends the invitation by itself, within a day or so. You don't need to do anything, or resend it.",
  );
  await emailWorks();
  await expectFlash(
    page,
    "1 invitation is still going out.",
    "HQ sends it by itself. You don't need to do anything, or resend it.",
  );

  await markSent(people[1]!.memberId);
  await page.reload();
  await expect(invitationRow(page, people[1]!.name)).toBeVisible();
  await expect(page.getByText(/still going out|gone out yet/)).toHaveCount(0);
});

test("Confirm the Not sent filter with nothing in it says every invitation went out", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  // With no invitations at all the page has no list to filter, so one went out.
  const type = await makeAccountType(`Invitee${t}`);
  await seedInvitation(officer, { lastName: `Went${t}`, typeId: type.id });
  await signIn(context, officer.email);
  await openInvitations(page);
  await showOnly(page, /^Not sent \(0\)/);
  await expect(page.getByText("Every invitation went out.")).toBeVisible();
  await expect(invitationRows(page)).toHaveCount(0);
});

for (const [how, from] of [
  ["its Resend button", "button"],
  ["its menu", "menu"],
] as const) {
  test(`Confirm resending the last Not sent invitation by keyboard from ${how} moves focus to the Show select`, async ({
    context,
    page,
  }) => {
    const t = tag();
    const officer = await makeInviter(`Inviter${t}`);
    const type = await makeAccountType(`Invitee${t}`);
    const person = await seedInvitation(officer, {
      lastName: `Only${t}`,
      typeId: type.id,
    });
    await getDb().$client.query(
      "update invitations set expires_at = sent_at where member_id = $1",
      [person.memberId],
    );
    await signIn(context, officer.email);
    await openInvitations(page);
    await showOnly(page, /^Not sent \(1\)/);

    const row = invitationRow(page, person.name);
    if (from === "button") {
      await row.getByRole("button", { name: "Resend", exact: true }).focus();
    } else {
      await row
        .getByRole("button", { name: `More for ${person.name}` })
        .focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Resend invitation" }).focus();
    }
    await page.keyboard.press("Enter");

    await expect(row).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Show/ })).toBeFocused();
  });
}
