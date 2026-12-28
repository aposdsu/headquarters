// The chapter's Google Workspace domain: set on Settings › Chapter › General
// (the last field, saved with the rest of the form) and needed before a
// position can be given its own chapter Google account.
//
// SHARED STATE: the chapter has one domain, and other specs set it to
// example.org, so every test here holds the chapter settings lock to itself
// and puts the settings back. A test that counts the position accounts on a
// domain makes up a domain of its own, so only its own accounts are on it. Other
// specs read the domain, so this file also runs apart from all of them.
//
// The switched-off chapter-setup case isn't tried in a browser: the server with
// switches off turns off every switch, so it has no position pages either.
import type { Locator, Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect, checkAccessibility } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const GENERAL = "/settings/chapter/general";

const query = (text: string, values: unknown[] = []) =>
  getDb().$client.query(text, values);

const domainField = (page: Page) =>
  page.getByLabel("Google Workspace domain", { exact: true });

const savedDomain = async () =>
  (
    await query(
      "select value from chapter_settings where name = 'workspaceDomain'",
    )
  ).rows[0]?.value as string | undefined;

/** Runs a test with the domain not set and the lock held; puts the settings back after. */
async function withNoDomain(testInfo: TestInfo, run: () => Promise<void>) {
  const release = await holdChapterSettings(testInfo, "exclusive");
  try {
    const restore = await keepGeneralSettings();
    try {
      await query(
        "delete from chapter_settings where name = 'workspaceDomain'",
      );
      await run();
    } finally {
      await restore();
    }
  } finally {
    await release();
  }
}

/** A group with one position, made straight in the database. */
async function makePosition(label: string, account?: (t: string) => string) {
  const t = tag();
  const group = (
    await query("insert into groups (name) values ($1) returning id", [
      `${label} group ${t}`,
    ])
  ).rows[0].id as string;
  const name = `${label} ${t}`;
  const id = (
    await query(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [group, name],
    )
  ).rows[0].id as string;
  if (account) {
    await query("update positions set account_email = $2 where id = $1", [
      id,
      account(t),
    ]);
  }
  return {
    t,
    name,
    path: `/groups/${group}/positions/${id}`,
    remove: async () => {
      await query("delete from positions where id = $1", [id]);
      await query("delete from groups where id = $1", [group]);
    },
  };
}

const accountBox = (page: Page) =>
  main(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Position account" }),
    });

const settingsLink = (scope: Page | Locator) =>
  scope.getByRole("link", { name: "Go to Settings" });

const NEEDS_DOMAIN =
  "Add the chapter's Google Workspace domain first, in Settings, under General.";
const NEEDS_ADMIN =
  "The chapter's Google Workspace domain isn't set yet. An admin sets it in Settings.";
const NO_ACCOUNT = "No chapter Google account for this position.";

async function setDomain(domain: string) {
  await query(
    "insert into chapter_settings (name, value) values ('workspaceDomain', $1) on conflict (name) do update set value = excluded.value",
    [domain],
  );
}

async function save(page: Page) {
  await click(page.getByRole("button", { name: "Save changes" }));
}

test("Confirm an admin sets the chapter's Google Workspace domain as the last field in General, sees it after a reload, and clearing it saves it as not set", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    const field = domainField(page);
    await expect(field).toBeVisible();
    await expect(field).toHaveValue("");
    const colorBox = (await page.getByLabel("Chapter color").boundingBox())!;
    expect((await field.boundingBox())!.y).toBeGreaterThan(colorBox.y);

    await expect(field).toHaveAttribute("id", "workspace-domain");
    await expect(field).toHaveAttribute("placeholder", "yourchapter.org");
    await expect(
      page.getByText(
        "The part after the @ in the chapter's Google accounts. Position accounts must be on it.",
      ),
    ).toBeVisible();

    // No position account is on it, so clearing it below asks nothing.
    const domain = `set${tag()}.org`;
    await field.fill(` @${domain.toUpperCase()} `);
    await save(page);
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.reload();
    await expect(field).toHaveValue(domain);
    expect(await savedDomain()).toBe(domain);
    await shot(page, testInfo, "workspace-domain-saved");

    await field.fill("");
    await save(page);
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.reload();
    await expect(field).toBeVisible();
    await expect(field).toHaveValue("");
    expect(await savedDomain()).toBeUndefined();
  });
});

test("Confirm General refuses a Google Workspace domain that isn't a domain, and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    await expect(domainField(page)).toBeVisible();
    await domainField(page).fill("admin@example.org");
    await save(page);
    await expect(
      page.getByText("Enter a domain like yourchapter.org, without the @."),
    ).toBeVisible();
    await expect(page.getByText("Saved.")).toHaveCount(0);
    expect(await savedDomain()).toBeUndefined();
    await shot(page, testInfo, "workspace-domain-refused");
  });
});

test("Confirm after an admin sets the domain in General, a position account on it is saved and one on another domain is refused", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Archivist");
    try {
      await signIn(context, SEEDED.admin);
      await page.goto(GENERAL);
      await expect(domainField(page)).toBeVisible();
      // Not the domain other specs use, so only the saved setting can allow it.
      await domainField(page).fill("example.net");
      await save(page);
      await expect(page.getByText("Saved.")).toBeVisible();

      await page.goto(position.path);
      await click(page.getByRole("button", { name: "Set an account" }));
      const form = page.getByRole("dialog");
      const account = form.getByLabel("Chapter Google account");
      await expect(form).toContainText(
        "An address in the chapter's Google Workspace (@example.net).",
      );
      await account.fill(`a${position.t}@example.org`);
      await click(form.getByRole("button", { name: "Save" }));
      await expect(form).toContainText(
        "Use an @example.net address. Accounts outside the chapter's Google Workspace don't work here.",
      );
      await account.fill(`a${position.t}@example.net`);
      await click(form.getByRole("button", { name: "Save" }));
      await expect(form).toBeHidden();
      await page.reload();
      await expect(
        main(page).getByText(`a${position.t}@example.net`),
      ).toBeVisible();
      await shot(page, testInfo, "position-account-on-set-domain");
    } finally {
      await position.remove();
    }
  });
});

test("Confirm with no domain set, an admin's position page says to set it first, and its link opens General with the domain field focused", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Registrar");
    try {
      await signIn(context, SEEDED.admin);
      await page.goto(position.path);
      const box = accountBox(page);
      await expect(box).toContainText(NEEDS_DOMAIN);
      await expect(box).toContainText(NO_ACCOUNT);
      await expect(settingsLink(box)).toHaveAttribute(
        "href",
        `${GENERAL}#workspace-domain`,
      );
      await expect(
        page.getByRole("button", { name: "Set an account" }),
      ).toHaveCount(0);
      await shot(page, testInfo, "position-account-needs-domain");

      await click(settingsLink(box));
      await expect(page).toHaveURL(
        /\/settings\/chapter\/general#workspace-domain$/,
      );
      await expect(domainField(page)).toBeFocused();
      // Focus isn't enough: a phone's fixed Save bar and tab bar can sit on
      // top of the field. Asked of the page as it is, without scrolling.
      await expect
        .poll(
          () =>
            domainField(page).evaluate((field) => {
              const { x, y, width, height } = field.getBoundingClientRect();
              return (
                document.elementFromPoint(x + width / 2, y + height / 2) ===
                field
              );
            }),
          { message: "nothing covers the focused domain field" },
        )
        .toBe(true);
    } finally {
      await position.remove();
    }
  });
});

test("Confirm with no domain set, someone who manages positions but can't change chapter settings is told an admin sets it, with no link and no button to set an account", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Scribe");
    try {
      const manager = await makeMember({
        lastName: `Manager${position.t}`,
        signIn: true,
      });
      const db = getDb();
      const [role] = await db
        .insert(roles)
        .values({ name: `Positions ${position.t}` })
        .returning({ id: roles.id });
      await db.insert(rolePermissions).values({
        roleId: role!.id,
        permission: "manage-groups-and-positions",
      });
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: THIS_TERM, memberId: manager.id });

      await signIn(context, manager.email);
      await page.goto(position.path);
      await expect(accountBox(page)).toContainText(NEEDS_ADMIN);
      await expect(accountBox(page)).toContainText(NO_ACCOUNT);
      await expect(accountBox(page).getByRole("link")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Set an account" }),
      ).toHaveCount(0);
      await shot(page, testInfo, "position-account-needs-domain-no-link");
    } finally {
      await position.remove();
    }
  });
});

test("Confirm with an account set and no domain, the account still shows, and Change offers only the way to set the domain and Remove account", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Steward", (t) => `s${t}@example.org`);
    try {
      await signIn(context, SEEDED.admin);
      await page.goto(position.path);
      await expect(
        main(page).getByText(`s${position.t}@example.org`),
      ).toBeVisible();
      await click(page.getByRole("button", { name: "Change" }));
      const form = page.getByRole("dialog");
      await expect(form).toContainText(NEEDS_DOMAIN);
      await expect(settingsLink(form)).toHaveAttribute(
        "href",
        `${GENERAL}#workspace-domain`,
      );
      await expect(form.getByRole("textbox")).toHaveCount(0);
      await expect(form.getByRole("button", { name: "Save" })).toHaveCount(0);
      await expect(
        form.getByRole("button", { name: "Remove account" }),
      ).toBeVisible();
      await shot(page, testInfo, "position-account-change-needs-domain");
    } finally {
      await position.remove();
    }
  });
});

const CONFIRMATIONS = [
  {
    title:
      "Confirm changing the domain while position accounts are on the old one asks first, and Cancel saves nothing",
    next: (t: string) => `new${t}.org`,
    heading: "Change the Google Workspace domain?",
    consequence: (next: string) =>
      `but new position accounts must be on @${next}.`,
    button: "Change domain",
  },
  {
    title:
      "Confirm clearing the domain while position accounts are on it asks first, and Cancel saves nothing",
    next: () => "",
    heading: "Clear the Google Workspace domain?",
    consequence: () =>
      "but nobody can set a position account until a domain is set.",
    button: "Clear domain",
  },
];

for (const change of CONFIRMATIONS) {
  test(change.title, async ({ context, page }, testInfo) => {
    await withNoDomain(testInfo, async () => {
      const old = `old${tag()}.org`;
      const next = change.next(tag());
      const positions = [
        await makePosition("Envoy", (t) => `a${t}@${old}`),
        await makePosition("Herald", (t) => `b${t}@${old}`),
      ];
      try {
        await setDomain(old);
        await signIn(context, SEEDED.admin);
        await page.goto(GENERAL);
        await expect(domainField(page)).toHaveValue(old);
        await domainField(page).fill(next);
        await save(page);

        const confirm = page
          .getByRole("dialog")
          .or(page.getByRole("alertdialog"));
        await expect(confirm).toContainText(change.heading);
        await expect(confirm).toContainText(
          `2 position accounts are on @${old}. They keep working, ${change.consequence(next)}`,
        );
        const cancel = confirm.getByRole("button", { name: "Cancel" });
        await expect(cancel).toBeFocused();
        await shot(page, testInfo, `${change.button}-asks-first`);
        await click(cancel);
        await expect(confirm).toBeHidden();
        await expect(page.getByText("Saved.")).toHaveCount(0);
        expect(await savedDomain()).toBe(old);

        await save(page);
        await click(confirm.getByRole("button", { name: change.button }));
        await expect(page.getByText("Saved.")).toBeVisible();
        expect(await savedDomain()).toBe(next || undefined);
      } finally {
        for (const position of positions) await position.remove();
      }
    });
  });
}

test("Confirm changing the domain with no position account on the old one saves without asking", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const next = `new${tag()}.org`;
    await setDomain(`old${tag()}.org`);
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    await expect(domainField(page)).toBeVisible();
    await domainField(page).fill(next);
    await save(page);
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(await savedDomain()).toBe(next);
    await shot(page, testInfo, "workspace-domain-changed-without-asking");
  });
});

// axe runs on each page load by itself; dialogs open afterwards, so they're
// checked by hand.
test("Confirm a position's page passes the accessibility check in light and dark, with its Settings link underlined and its Delete position button readable", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Marshal");
    const db = getDb();
    const [role] = await db
      .insert(roles)
      .values({ name: `Marshal role ${position.t}` })
      .returning({ id: roles.id });
    try {
      // A holder, a role and an override, so every part of the page has rows.
      const holder = await makeMember({
        lastName: `Holder${position.t}`,
        signIn: true,
      });
      const id = position.path.split("/").pop()!;
      await query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [id, holder.id, THIS_TERM],
      );
      await db
        .insert(rolePermissions)
        .values({ roleId: role!.id, permission: "manage-the-roster" });
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: THIS_TERM, positionId: id });
      await query(
        "insert into position_overrides (position_id, permission, effect) values ($1, 'manage-the-roster', 'take-away')",
        [id],
      );
      await signIn(context, SEEDED.admin);

      const remove = page.getByRole("button", { name: "Delete position…" });
      const dialog = page.getByRole("dialog");
      const underlined = async (scope: Page | Locator) =>
        expect(settingsLink(scope)).toHaveCSS(
          "text-decoration-line",
          "underline",
        );
      const close = async () => {
        await click(dialog.getByRole("button", { name: "Cancel" }));
        await expect(dialog).toBeHidden();
      };

      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });

        // No account: the link sits in a sentence on the page itself.
        await query("update positions set account_email = null where id = $1", [
          id,
        ]);
        await page.goto(position.path);
        await underlined(accountBox(page));
        if (theme === "dark")
          await expect(remove).toHaveCSS("color", "rgb(255, 106, 105)");
        await shot(page, testInfo, `position-page-${theme}`);
        await click(remove);
        await expect(dialog).toBeVisible();
        await checkAccessibility(page);
        await close();

        // An account set: the same sentence and link sit in the Change dialog.
        await query("update positions set account_email = $2 where id = $1", [
          id,
          `m${position.t}@example.org`,
        ]);
        await page.goto(position.path);
        await click(page.getByRole("button", { name: "Change" }));
        await underlined(dialog);
        await checkAccessibility(page);
        await close();
      }
    } finally {
      // The holder and grant point at the position, so they go first.
      for (const table of ["position_holders", "grants"])
        await query(
          `delete from ${table} where position_id in (select id from positions where name = $1)`,
          [position.name],
        );
      await position.remove();
      await query("delete from roles where id = $1", [role!.id]);
    }
  });
});
