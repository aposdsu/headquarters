import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { acceptInvitation, newLinkFor } from "./onboarding-helpers";
import { makeMember } from "./roster-helpers";
import { click, shot } from "./shell-helpers";
import { withSwitchesOff } from "./app-with-switches-helpers";
import {
  asSystemAdmin,
  test,
  withAdmin,
  withoutAdmins,
} from "./system-page-helpers";

/**
 * Runs `body` with nobody pickable as an admin: no member has an account, as
 * in a new copy before anyone is added. Emptying the members table would break
 * every other row that points at one, so this takes each member's sign-in link
 * off for the length of `body` and puts every one back afterwards, failed or not.
 */
async function withoutPickableMembers(body: () => Promise<void>) {
  const { $client } = getDb();
  const saved = (
    await $client.query(
      "select id, account_id from members where account_id is not null",
    )
  ).rows as { id: string; account_id: string }[];
  try {
    await $client.query(
      "update members set account_id = null where account_id is not null",
    );
    await body();
  } finally {
    for (const row of saved)
      await $client.query("update members set account_id = $2 where id = $1", [
        row.id,
        row.account_id,
      ]);
  }
}

// Admins in a new copy of the app, where nobody holds the admin role yet, and
// the invitations that make someone an admin once they have joined. The role
// is chapter-wide, so this runs apart from every spec that reads it.

const ADMINS = "/system/admins";
const INVITE_LINK = "Invite someone who isn't a member yet";

const dialog = (page: Page) => page.getByRole("dialog");

const fill = async (target: Page | Locator, who: Person) => {
  await target.getByLabel("First name").fill(who.first);
  await target.getByLabel("Last name").fill(who.last);
  await target.getByLabel("Email").fill(who.email);
};

type Person = { first: string; last: string; email: string };

function newPerson(): Person {
  const t = randomUUID().replace(/\D/g, "").slice(0, 6) || "000000";
  const letters = t.replace(/\d/g, (d) => "abcdefghij"[Number(d)]!);
  return {
    first: "Nia",
    last: `Invited${letters}`,
    email: `invited-${randomUUID().slice(0, 8)}@example.test`,
  };
}

async function memberByEmail(email: string) {
  const { rows } = await getDb().$client.query(
    "select id from members where lower(email) = $1",
    [email.toLowerCase()],
  );
  return rows[0] as { id: string } | undefined;
}

const isAdmin = async (memberId: string) =>
  (
    await getDb().$client.query("select 1 from admins where member_id = $1", [
      memberId,
    ])
  ).rowCount === 1;

const hasInvitation = async (memberId: string) =>
  (
    await getDb().$client.query(
      "select 1 from invitations where member_id = $1 and accepted_at is null",
      [memberId],
    )
  ).rowCount === 1;

/**
 * The invited person opens their link in a browser of their own and sets a
 * password, which is joining. Only then are they an admin.
 */
async function join(browser: Browser, baseURL: string | undefined, id: string) {
  const token = await newLinkFor(id);
  const theirs = await browser.newContext({ baseURL });
  try {
    await acceptInvitation(await theirs.newPage(), `/invite/${token}`);
  } finally {
    await theirs.close();
  }
}

test("Confirm Admins in a new copy says No admins yet, has no Add an admin in its header and none of the boxes below, and offers Invite the first admin", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await withoutAdmins(() =>
    withoutPickableMembers(() =>
      asSystemAdmin(page, async () => {
        await page.goto(ADMINS);
        const main = page.getByRole("main");
        await expect(
          main.getByRole("heading", { level: 1, name: "Admins" }),
        ).toBeVisible();
        await expect(
          main.getByText("No admins yet", { exact: true }),
        ).toBeVisible();
        await expect(
          main.getByText(
            "Invite the first admin by email to set up the chapter.",
          ),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Add an admin" }),
        ).toHaveCount(0);
        for (const title of ["Permission managers"])
          await expect(
            page.getByRole("heading", { level: 2, name: title }),
          ).toHaveCount(0);
        await expect(
          main.getByRole("button", { name: "Invite the first admin" }),
        ).toBeVisible();
        await shot(page, testInfo, "admins-empty");
      }),
    ),
  );
});

test("Confirm Invite the first admin asks for first name, last name and email, says what the invitation does, names each missing field, and an invitation sent makes them an admin only once they have joined", async ({
  page,
  browser,
  baseURL,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  const who = newPerson();
  await withoutAdmins(() =>
    withoutPickableMembers(() =>
      asSystemAdmin(page, async () => {
        await page.goto(ADMINS);
        await click(
          page
            .getByRole("main")
            .getByRole("button", { name: "Invite the first admin" }),
        );
        const form = dialog(page);
        await expect(
          form.getByRole("heading", { name: "Invite the first admin" }),
        ).toBeVisible();
        await expect(
          form.getByText(
            "They get an email to join the chapter. Once they've set up their account, they're its first admin and can invite everyone else.",
          ),
        ).toBeVisible();
        await shot(page, testInfo, "invite-the-first-admin");

        await click(form.getByRole("button", { name: "Send invitation" }));
        await expect(form.getByText("Enter their first name.")).toBeVisible();
        await expect(form.getByText("Enter their last name.")).toBeVisible();
        await expect(
          form.getByText("Enter an email address, like name@example.com."),
        ).toBeVisible();

        await fill(form, who);
        await click(form.getByRole("button", { name: "Send invitation" }));
        await expect(
          page.getByText(`Invitation sent to ${who.email}.`),
        ).toBeVisible();
        await expect(form).toBeHidden();

        const member = await memberByEmail(who.email);
        expect(member, "the invited person is a member").toBeTruthy();
        expect(await hasInvitation(member!.id)).toBe(true);
        expect(await isAdmin(member!.id), "not an admin before joining").toBe(
          false,
        );

        await join(browser, baseURL, member!.id);
        expect(await isAdmin(member!.id), "an admin once joined").toBe(true);
      }),
    ),
  );
});

test("Confirm inviting an email that already has an invitation is refused under the email with the dialog kept open", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(90_000);
  const who = newPerson();
  await withoutAdmins(() =>
    withoutPickableMembers(() =>
      asSystemAdmin(page, async () => {
        await page.goto(ADMINS);
        const open = async () => {
          await click(
            page
              .getByRole("main")
              .getByRole("button", { name: "Invite the first admin" }),
          );
          await fill(dialog(page), who);
          await click(
            dialog(page).getByRole("button", { name: "Send invitation" }),
          );
        };
        await open();
        await expect(
          page.getByText(`Invitation sent to ${who.email}.`),
        ).toBeVisible();
        await expect(dialog(page)).toBeHidden();

        // Still no admin, so the same button is there for a second try.
        await page.reload();
        await open();
        await expect(
          dialog(page).getByText(
            "There's already an invitation for that email. It's on its way to them.",
          ),
        ).toBeVisible();
        await expect(dialog(page).getByLabel("Email")).toHaveValue(who.email);
      }),
    ),
  );
});

test("Confirm Admins with members but no admin yet says No admins yet and keeps Add an admin, the way to make the first admin", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  await makeMember({
    lastName: `Pickable${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await page.goto(ADMINS);
      const main = page.getByRole("main");
      await expect(
        main.getByText("No admins yet", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add an admin" }),
      ).toBeVisible();
    }),
  );
});

test("Confirm with admins already there, Invite someone who isn't a member yet in Add an admin sends a member's invitation that makes them an admin once they have joined", async ({
  page,
  browser,
  baseURL,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  const who = newPerson();
  const existing = await makeMember({
    lastName: `Existing${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await getDb().$client.query(
        "insert into admins (member_id) values ($1)",
        [existing.id],
      );
      await page.goto(ADMINS);
      await expect(
        page.getByRole("button", { name: "Invite the first admin" }),
      ).toHaveCount(0);
      await click(
        page.getByRole("button", { name: "Add an admin", exact: true }),
      );
      const form = dialog(page);
      await click(
        form
          .getByRole("link", { name: INVITE_LINK })
          .or(form.getByRole("button", { name: INVITE_LINK })),
      );
      await expect(
        form.getByRole("heading", { name: "Invite an admin" }),
      ).toBeVisible();
      await fill(form, who);
      await click(form.getByRole("button", { name: "Send invitation" }));
      await expect(
        page.getByText(`Invitation sent to ${who.email}.`),
      ).toBeVisible();
      await expect(form).toBeHidden();
      await shot(page, testInfo, "admin-invitation-sent");

      const member = await memberByEmail(who.email);
      expect(member, "the invited person is a member").toBeTruthy();
      expect(await hasInvitation(member!.id)).toBe(true);
      expect(await isAdmin(member!.id), "not an admin before joining").toBe(
        false,
      );
      await page.reload();
      await expect(
        page
          .getByRole("main")
          .getByText(`${who.first} ${who.last}`, { exact: false }),
      ).toHaveCount(0);

      await join(browser, baseURL, member!.id);
      expect(await isAdmin(member!.id), "an admin once joined").toBe(true);
      await page.reload();
      await expect(
        page.getByRole("main").getByText(`${who.first} ${who.last}`).first(),
      ).toBeVisible();
    }),
  );
});

test("Confirm removing the only admin says they're the only admin, offers Close and changes nothing", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  const only = await makeMember({
    lastName: `Only${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  const name = `Pat ${only.lastName}`;
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await getDb().$client.query(
        "insert into admins (member_id) values ($1)",
        [only.id],
      );
      await page.goto(ADMINS);
      await click(page.getByRole("button", { name: `More for ${name}` }));
      await click(page.getByRole("menuitem", { name: "Remove admin role…" }));
      const refused = dialog(page);
      await expect(
        refused.getByRole("heading", { name: `${name} is the only admin` }),
      ).toBeVisible();
      await expect(
        refused.getByText(
          "The chapter needs someone who can change permissions. Add another admin first.",
        ),
      ).toBeVisible();
      await expect(
        refused.getByRole("button", { name: "Remove admin role" }),
      ).toHaveCount(0);
      await shot(page, testInfo, "only-admin");
      await click(refused.getByRole("button", { name: "Close" }));
      await expect(refused).toBeHidden();
      expect(await isAdmin(only.id)).toBe(true);
      await expect(
        page.getByRole("main").getByText(name).first(),
      ).toBeVisible();
    }),
  );
});

test("Confirm the Permission managers box is absent while nobody who can change permissions through a position has set up two-step sign-in", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  const only = await makeMember({
    lastName: `Plain${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await getDb().$client.query(
        "insert into admins (member_id) values ($1)",
        [only.id],
      );
      await page.goto(ADMINS);
      await expect(
        page.getByRole("main").getByText(`Pat ${only.lastName}`).first(),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { level: 2, name: "Permission managers" }),
      ).toHaveCount(0);
    }),
  );
});

// Admins while only one of the two features adding an admin needs is off. The
// test servers turn every switch on or every switch off, so each test runs the
// page on a server of its own with just that switch off
// (app-with-switches-helpers.ts).

const straight = (text: string) => text.replace(/[’‘]/g, "'");

async function openMenuItems(page: Page) {
  const menu = page.locator('[role="menu"][data-state="open"]');
  await expect(menu).toBeVisible();
  return (await menu.getByRole("menuitem").allInnerTexts()).map((n) =>
    n.trim(),
  );
}

async function expectFlash(page: Page, first: string, second: string) {
  const main = page.getByRole("main");
  await expect(main.getByText(first, { exact: true })).toBeVisible();
  await expect
    .poll(async () => straight((await main.innerText()) ?? ""))
    .toContain(second);
  await expect(
    main
      .getByRole("link", { name: "Open feature switches" })
      .or(main.getByRole("button", { name: "Open feature switches" })),
  ).toBeVisible();
  for (const name of ["Add an admin", "Invite the first admin"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
    await expect(page.getByRole("link", { name })).toHaveCount(0);
  }
}

test("Confirm with only Invitations off, Admins says admins need Invitations, offers no way to add one, and still lists the admins with Remove admin role…", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(240_000);
  await withSwitchesOff(["invitations"], (url) =>
    withAdmin({}, (admin) =>
      asSystemAdmin(page, async () => {
        await page.goto(`${url}/system/admins`);
        await expect(
          page
            .getByRole("main")
            .getByRole("heading", { level: 1, name: "Admins" }),
        ).toBeVisible();
        await expectFlash(
          page,
          "Admins need Invitations turned on.",
          "Until it's on for everyone, an invitation can't be sent or accepted, so no admin can be added.",
        );
        await expect(page.getByText(admin.name).first()).toBeVisible();
        await click(
          page.getByRole("button", { name: `More for ${admin.name}` }),
        );
        expect(await openMenuItems(page)).toEqual([
          "Force password reset…",
          "Remove admin role…",
        ]);
        await shot(page, testInfo, "admins-invitations-off");
      }),
    ),
  );
});

test("Confirm with only Roles and grants off, Admins says admins need Roles and grants, offers no way to add one, and the menus leave out Remove admin role…", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(240_000);
  await withSwitchesOff(["roles-and-grants"], (url) =>
    withAdmin({}, (admin) =>
      asSystemAdmin(page, async () => {
        await page.goto(`${url}/system/admins`);
        await expect(
          page
            .getByRole("main")
            .getByRole("heading", { level: 1, name: "Admins" }),
        ).toBeVisible();
        await expectFlash(
          page,
          "Admins need Roles and grants turned on.",
          "Until it's on for everyone, the admin role can't be assigned or removed.",
        );
        await expect(page.getByText(admin.name).first()).toBeVisible();
        await click(
          page.getByRole("button", { name: `More for ${admin.name}` }),
        );
        expect(await openMenuItems(page)).toEqual(["Force password reset…"]);
        await shot(page, testInfo, "admins-roles-and-grants-off");
      }),
    ),
  );
});
