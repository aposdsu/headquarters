// The chapter's Google Workspace domain: set on Settings › Chapter › General
// (the last field, saved with the rest of the form) and needed before a
// position can be given its own chapter Google account.
//
// SHARED STATE: the chapter has one domain, and other specs set it to
// example.org, so every test here holds the chapter settings lock to itself
// and puts the settings back. The sentence a position's page shows while no
// domain is set has no final wording, so only its subject and link are checked.
//
// The switched-off chapter-setup case isn't tried in a browser: the server with
// switches off turns off every switch, so it has no position pages either.
import type { Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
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
async function makePosition(label: string) {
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

const settingsLink = (page: Page) =>
  main(page)
    .getByRole("link")
    .and(page.locator(`a[href="${GENERAL}"]`));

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

    await field.fill("example.net");
    await save(page);
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.reload();
    await expect(field).toHaveValue("example.net");
    expect(await savedDomain()).toBe("example.net");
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
      page.getByText("Use a domain like example.org."),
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
      await account.fill(`a${position.t}@example.org`);
      await click(form.getByRole("button", { name: "Save" }));
      await expect(form).toContainText(
        "Use an @example.net address. HQ can't use accounts outside the chapter's Google Workspace.",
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

test("Confirm with no domain set, an admin's position page says the domain needs setting first and links to General, with no button to set an account", async ({
  context,
  page,
}, testInfo) => {
  await withNoDomain(testInfo, async () => {
    const position = await makePosition("Registrar");
    try {
      await signIn(context, SEEDED.admin);
      await page.goto(position.path);
      const box = accountBox(page);
      await expect(box).toContainText(/domain/i);
      await expect(settingsLink(page)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Set an account" }),
      ).toHaveCount(0);
      await shot(page, testInfo, "position-account-needs-domain");

      await click(settingsLink(page));
      await expect(page).toHaveURL(/\/settings\/chapter\/general$/);
      await expect(domainField(page)).toBeVisible();
    } finally {
      await position.remove();
    }
  });
});

test("Confirm with no domain set, someone who manages positions but can't change chapter settings is told the domain needs setting, with no link and no button to set an account", async ({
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
      await expect(accountBox(page)).toContainText(/domain/i);
      await expect(settingsLink(page)).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Set an account" }),
      ).toHaveCount(0);
      await shot(page, testInfo, "position-account-needs-domain-no-link");
    } finally {
      await position.remove();
    }
  });
});
