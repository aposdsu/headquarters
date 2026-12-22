import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, test, expect } from "../support/test";
import { addDays, shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { defaultPermissions } from "../../server/permissions/list.ts";
import { seedGroups, seedPositions, seedTerms } from "../../server/db/seed.ts";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import {
  holdSetupState,
  savedPosition,
  unfinishSetup,
  type Unfinished,
} from "./setup-checklist-helpers";
import {
  SEEDED,
  click,
  expectMenuOrder,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  requireLocalDatabase,
  shot,
} from "./shell-helpers";

// The setup checklist's screens: /setup, its "Executive board and Treasurer"
// form at /setup/leaders, and the box on an admin's home page. When each step
// is done and exactly which permissions finishing gives are tested in
// setup-checklist.test.ts (Vitest).
//
// SHARED STATE: each test holds the setup lock and puts the seeded chapter one
// step short of finishing (only the Treasurer left to choose, a position of the
// test's own that nobody holds), then puts everything back. The executive board
// chosen is always the seeded one, so it never changes for other specs. While
// setup is unfinished every admin's menu and home page change, so this file also
// runs apart from all other specs. Some tests also take the current mark off
// the terms, or move the current term's first day, which are put back the same
// way. One takes this term's grants away, and one adds a term of
// its own and marks it current. Both run only on a database on this computer:
// a run that's killed doesn't put things back.
//
// Manual check (every spec shares groups and positions, so it can't be shown
// here): in a chapter with no positions, the Executive board and Treasurer row
// is not a link and says "Add groups and positions first.".

needsDatabase();

let release: (() => Promise<void>) | undefined;
let chapter: Unfinished | undefined;
/** The term whose current mark a test took off. */
let unmarkedTerm: string | undefined;
/** The current term's first day as it was before a test moved it. */
let movedFirstDay: string | undefined;
/** A copy of the grants a test took away, as JSON. */
let takenGrants: string | undefined;
/** Roles a test made, with their grants. */
let madeRoles: string[] = [];
/** A term a test added and marked current, and the roles it gave there. */
let addedTerm: { id: string; roles: string[] } | undefined;

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
  chapter = await unfinishSetup();
});
test.afterEach(async () => {
  try {
    if (unmarkedTerm) {
      await getDb().$client.query(
        "update terms set is_current = true where id = $1",
        [unmarkedTerm],
      );
      unmarkedTerm = undefined;
    }
    if (movedFirstDay) {
      await getDb().$client.query(
        "update terms set starts_on = $2 where id = $1",
        [seedTerms.fall2026.id, movedFirstDay],
      );
      movedFirstDay = undefined;
    }
    if (takenGrants) {
      await getDb().$client.query(
        `insert into grants select * from json_populate_recordset(null::grants, $1::json)
           on conflict do nothing`,
        [takenGrants],
      );
      takenGrants = undefined;
    }
    if (addedTerm) {
      const { $client } = getDb();
      const { id, roles } = addedTerm;
      addedTerm = undefined;
      await $client.query("delete from position_holders where term_id = $1", [
        id,
      ]);
      await $client.query("delete from grants where term_id = $1", [id]);
      await $client.query("delete from roles where id = any($1)", [roles]);
      await $client.query("delete from terms where id = $1", [id]);
      await $client.query("update terms set is_current = true where id = $1", [
        seedTerms.fall2026.id,
      ]);
    }
    if (madeRoles.length) {
      await getDb().$client.query("delete from roles where id = any($1)", [
        madeRoles,
      ]);
      madeRoles = [];
    }
    // Holders a test put in its own position, before the position goes.
    if (chapter) {
      await getDb().$client.query(
        "delete from position_holders where position_id = $1",
        [chapter.position.id],
      );
    }
    await chapter?.restore();
  } finally {
    await release?.();
    chapter = release = undefined;
  }
});

const TITLES = [
  "Chapter details",
  "Terms",
  "Account types",
  "Groups and positions",
  "Executive board and Treasurer",
  "Roles",
  "Invite members",
];

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

const finishButton = (scope: Page | Locator) =>
  scope.getByRole("button", { name: "Finish setup" }).filter({ visible: true });

/**
 * Clicks once it's there. A click on something missing waits out the whole
 * test, holding the lock every other test here is waiting for.
 */
async function press(target: Locator) {
  await expect(target).toBeVisible();
  await click(target);
}

const homeBoxLink = (page: Page) =>
  main(page).getByRole("link", { name: /See all steps/ });

const shown = (page: Page, text: string | RegExp) =>
  main(page).getByText(text).filter({ visible: true }).first();

async function chooseTreasurer(positionId: string) {
  await getDb().$client.query(
    "insert into chapter_settings (name, value) values ('treasurerPositionId', $1)",
    [positionId],
  );
}

/** Ids of the grants to this test's own position. */
async function treasurerGrants() {
  const { rows } = await getDb().$client.query(
    `select g.id, r.name, g.term_id from grants g join roles r on r.id = g.role_id
      where g.position_id = $1`,
    [chapter!.position.id],
  );
  return rows as { id: string; name: string; term_id: string }[];
}

test("Confirm an admin's home page shows how far setup is and the next step, with Setup checklist first in the Admin menu", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  await expect(shown(page, /^Set up .+ HQ$/)).toBeVisible();
  await expect(shown(page, "4 of 5 done")).toBeVisible();
  await expect(
    main(page).getByRole("link", {
      name: /Next: Executive board and Treasurer/,
    }),
  ).toBeVisible();
  await expect(homeBoxLink(page)).toBeVisible();
  await shot(page, testInfo, "home-setup-box");

  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    heading("Admin"),
    link("Setup checklist"),
    link("Permissions"),
    link("Audit log"),
  ]);
  if (isPhone(page)) await page.keyboard.press("Escape");

  await press(homeBoxLink(page));
  await expect(page).toHaveURL(/\/setup$/);
});

test("Confirm the checklist shows each step, whether it's done, and a link to where it's done", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: /^Set up .+ HQ$/ }).first(),
  ).toBeVisible();
  await expect(
    shown(
      page,
      /Get .+ HQ ready before you invite members\. You can come back to any step\./,
    ),
  ).toBeVisible();
  await expect(shown(page, /4 of 5 required steps done/)).toBeVisible();

  let previous = -1;
  for (const title of TITLES) {
    const row = m.getByText(title, { exact: true }).first();
    await expect(row, title).toBeVisible();
    const y = (await row.boundingBox())!.y;
    expect(y, `${title} comes after the step before it`).toBeGreaterThan(
      previous,
    );
    previous = y;
  }
  await expect(m.getByText("Optional", { exact: true })).toHaveCount(2);

  // Done steps say what was set up.
  await expect(shown(page, /· current/)).toBeVisible();
  await expect(shown(page, /Potential New Member, Active/)).toBeVisible();
  await expect(shown(page, /\d+ groups? · \d+ positions?/)).toBeVisible();
  // The one left says what to do, and its button is the only way forward.
  await expect(
    shown(
      page,
      "Choose which group is your executive board, and which position is the Treasurer.",
    ),
  ).toBeVisible();

  for (const [title, href] of [
    [/Chapter details/, "/settings/chapter/general"],
    [/Terms/, "/settings/chapter/terms"],
    [/Account types/, "/settings/chapter/account-types"],
    [/Groups and positions/, "/groups"],
    [/Roles/, /^\/permissions(\?tab=roles)?$/],
    [/Invite members/, "/members/invitations"],
  ] as const) {
    await expect(m.getByRole("link", { name: title })).toHaveAttribute(
      "href",
      href,
    );
  }

  await expect(finishButton(page)).toBeDisabled();
  await expect(shown(page, /1 required step left/)).toBeVisible();
  await shot(page, testInfo, "setup-checklist");
});

test("Confirm following a step's button and completing it ticks the step off and opens up Finish setup", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");
  const next = main(page)
    .getByRole("link", { name: "Choose them" })
    .or(main(page).getByRole("button", { name: "Choose them" }));
  await press(next);
  await expect(page).toHaveURL(/\/setup\/leaders$/);
  await expect(
    shown(page, "Members holding a position in this group are officers."),
  ).toBeVisible();
  await expect(
    shown(
      page,
      "Whoever holds it this term is who members pay, and sees every budget.",
    ),
  ).toBeVisible();

  const choose = async (label: RegExp, option: string) => {
    const select = page.getByRole("combobox", { name: label });
    await expect(select).toBeVisible();
    const value = await select
      .locator("option", { hasText: option })
      .getAttribute("value");
    await select.selectOption(value!);
  };
  await choose(/Executive board/, "Executive Board");
  await choose(/Treasurer/, chapter!.position.name);
  await shot(page, testInfo, "leaders-form");
  await press(page.getByRole("button", { name: /^Save/ }));
  await expect
    .poll(async () => {
      const { rows } = await getDb().$client.query(
        "select value from chapter_settings where name = 'treasurerPositionId'",
      );
      return (rows as { value: string }[])[0]?.value;
    })
    .toBe(chapter!.position.id);

  await page.goto("/setup");
  await expect(shown(page, /5 of 5 required steps done/)).toBeVisible();
  await expect(
    shown(page, `Executive Board · ${chapter!.position.name}`),
  ).toBeVisible();
  await expect(next).toHaveCount(0);
  await expect(
    main(page).getByRole("link", { name: /Executive board and Treasurer/ }),
  ).toHaveAttribute("href", "/setup/leaders");
  await expect(finishButton(page)).toBeEnabled();
  await expect(
    shown(page, /Roles and invitations can wait until after\./),
  ).toBeVisible();
  await shot(page, testInfo, "setup-ready-to-finish");
});

test("Confirm finishing setup asks first with the permissions it gives, then shows as finished, takes the home box away and never gives them again", async ({
  context,
  page,
}, testInfo) => {
  await chooseTreasurer(chapter!.position.id);
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");

  await press(finishButton(page));
  const confirm = dialog(page);
  for (const text of [
    "Finish setup?",
    "HQ gives these starting permissions. You can change any of them later in Permissions.",
    "Executive Board",
    chapter!.position.name,
    "Delete an account",
    "Event organiser",
    "Manage dues and fees",
    "Admins",
    "Share calendars, change the menu",
  ]) {
    await expect(confirm).toContainText(text);
  }
  await checkAccessibility(page);
  await shot(page, testInfo, "finish-confirmation");

  // Cancelling gives nothing.
  await press(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
  expect(await treasurerGrants()).toEqual([]);

  await press(finishButton(page));
  await press(finishButton(dialog(page)));
  await expect(page.getByText("Setup finished.")).toBeVisible();
  await expect(shown(page, "Setup is finished.")).toBeVisible();
  await expect(
    shown(page, /Riley Nguyen finished it on \w{3}, \w{3} \d{1,2}\./),
  ).toBeVisible();
  await expect(
    shown(page, /Starting permissions were given then\./),
  ).toBeVisible();
  await expect(shown(page, "All done")).toBeVisible();
  await expect(finishButton(page)).toHaveCount(0);
  await expect(
    shown(
      page,
      /Changing a step later doesn't change anyone's permissions, but the Treasurer and President decide who sees every budget\./,
    ),
  ).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: "Permissions", exact: true }),
  ).toHaveAttribute("href", /^\/permissions/);
  await shot(page, testInfo, "setup-finished");

  const given = await treasurerGrants();
  expect(given.map((g) => g.name)).toEqual([
    expect.stringMatching(/^Treasurer/),
  ]);
  expect(given[0]!.term_id).toBe(THIS_TERM);

  // An admin takes one away; opening the checklist again leaves it away.
  await getDb().$client.query("delete from grants where id = $1", [
    given[0]!.id,
  ]);
  await page.goto("/setup");
  await expect(shown(page, "Setup is finished.")).toBeVisible();
  expect(await treasurerGrants()).toEqual([]);

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Home" }).first(),
  ).toBeVisible();
  await expect(homeBoxLink(page)).toHaveCount(0);
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    heading("Admin"),
    link("Permissions"),
    link("Audit log"),
    link("Setup checklist"),
  ]);
});

test("Confirm someone who isn't an admin sees no setup box and no permission for the checklist, even with Change permissions", async ({
  context,
  page,
}) => {
  const t = tag();
  const helper = await makeMember({ lastName: `Setup${t}`, signIn: true });
  const { $client } = getDb();
  const role = (
    await $client.query("insert into roles (name) values ($1) returning id", [
      `Permissions helpers ${t}`,
    ])
  ).rows[0] as { id: string };
  try {
    await $client.query(
      "insert into role_permissions (role_id, permission) values ($1, 'change-permissions')",
      [role.id],
    );
    await $client.query(
      "insert into grants (role_id, term_id, member_id) values ($1, $2, $3)",
      [role.id, THIS_TERM, helper.id],
    );
    for (const email of [SEEDED.plain, SEEDED.exec, helper.email]) {
      await context.clearCookies();
      await signIn(context, email);
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Home" }).first(),
      ).toBeVisible();
      await expect(homeBoxLink(page)).toHaveCount(0);
      for (const path of ["/setup", "/setup/leaders"]) {
        await page.goto(path);
        await expect(
          page.getByText(/don.t have permission/i).first(),
          `${path} refuses ${email}`,
        ).toBeVisible();
        await expect(finishButton(page)).toHaveCount(0);
        await expect(
          page.getByRole("combobox", { name: /Treasurer/ }),
        ).toHaveCount(0);
      }
    }
  } finally {
    await $client.query("delete from roles where id = $1", [role.id]);
  }
});

test("Confirm setup asks which position is the President beside the Treasurer, as an optional choice, and saves it", async ({
  context,
  page,
}, testInfo) => {
  const name = `Chief ${tag()}`;
  const { rows } = await getDb().$client.query(
    `insert into positions (group_id, name)
       select group_id, $2 from positions where id = $1 returning id`,
    [chapter!.position.id, name],
  );
  const chiefId = (rows as { id: string }[])[0]!.id;

  await signIn(context, SEEDED.admin);
  await page.goto("/setup/leaders");
  const select = (label: RegExp) => page.getByRole("combobox", { name: label });
  const president = select(/^President/);
  await expect(president).toBeVisible();
  await expect(main(page).getByText("Optional").first()).toBeVisible();
  await expect(president.locator("option").first()).toHaveText("Not chosen");
  await expect(president.locator("option:checked")).toHaveText("Not chosen");
  await expect(
    shown(
      page,
      "Whoever holds it this term sees every budget and can change who sees each one.",
    ),
  ).toBeVisible();

  const board = await select(/Executive board/)
    .locator("option", { hasText: "Executive Board" })
    .getAttribute("value");
  await select(/Executive board/).selectOption(board!);
  await select(/^Treasurer/).selectOption(chapter!.position.id);
  await president.selectOption(chiefId);
  await shot(page, testInfo, "leaders-form-president");
  await press(page.getByRole("button", { name: /^Save/ }));
  await expect.poll(() => savedPosition("presidentPositionId")).toBe(chiefId);
  expect(await savedPosition("treasurerPositionId")).toBe(chapter!.position.id);

  await page.goto("/setup/leaders");
  await expect(president.locator("option:checked")).toHaveText(name);
});

test("Confirm with no term marked current the checklist says to make Fall 2026 current, and its button opens that term", async ({
  context,
  page,
}, testInfo) => {
  unmarkedTerm = seedTerms.fall2026.id;
  await getDb().$client.query(
    "update terms set is_current = false where is_current",
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");

  await expect(
    shown(page, "Open Fall 2026 and make it current."),
  ).toBeVisible();
  const open = main(page).getByRole("link", {
    name: "Open Fall 2026",
    exact: true,
  });
  await expect(open).toHaveAttribute(
    "href",
    `/settings/chapter/terms/${seedTerms.fall2026.id}`,
  );
  await shot(page, testInfo, "setup-term-not-marked");
  await press(open);
  await expect(page).toHaveURL(
    new RegExp(`/settings/chapter/terms/${seedTerms.fall2026.id}$`),
  );
});

/**
 * Puts Fall 2026's first day a few days ahead, so no term includes today;
 * returns that day as the screens write it, such as "May 8".
 */
async function startCurrentTermLater() {
  const { $client } = getDb();
  const { timeZone } = await getChapterSettings(getDb());
  const { rows } = await $client.query(
    "select starts_on::text as day from terms where id = $1",
    [seedTerms.fall2026.id],
  );
  movedFirstDay = (rows as { day: string }[])[0]!.day;
  // Still ahead if the run passes midnight, and before the term's last day.
  const ahead = addDays(chapterToday(timeZone), 3);
  await $client.query("update terms set starts_on = $2 where id = $1", [
    seedTerms.fall2026.id,
    ahead,
  ]);
  return shortDate(ahead).replace(/, \d+$/, "");
}

const top = async (target: Locator) => (await target.boundingBox())!.y;

test("Confirm with the current term still ahead, the checklist and the finish confirmation say when officers get their permissions", async ({
  context,
  page,
}, testInfo) => {
  const day = await startCurrentTermLater();
  await chooseTreasurer(chapter!.position.id);
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");

  const note = shown(
    page,
    `Officers can't use their permissions until ${day}, when this term starts. If it has already started, change its first day.`,
  );
  await expect(note).toBeVisible();
  const title = (name: string) =>
    main(page).getByText(name, { exact: true }).first();
  expect(await top(note)).toBeGreaterThan(await top(title("Terms")));
  expect(await top(note)).toBeLessThan(await top(title("Account types")));

  const later = `These start on ${day}, the first day of Fall 2026. Until then, only admins can do them.`;
  const sentence = shown(page, later);
  await expect(sentence).toBeVisible();
  const above = isPhone(page)
    ? shown(page, /Roles and invitations can wait until after\./)
    : shown(page, "Finishing gives");
  await expect(above).toBeVisible();
  expect(await top(sentence)).toBeGreaterThan(await top(above));
  await shot(page, testInfo, "setup-term-starts-later");

  await press(finishButton(page));
  const confirm = dialog(page);
  await expect(confirm).toContainText(later);
  await shot(page, testInfo, "finish-confirmation-term-starts-later");
  await press(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
});

test("Confirm finishing setup with the current term still ahead says the permissions start on its first day", async ({
  context,
  page,
}, testInfo) => {
  const day = await startCurrentTermLater();
  await chooseTreasurer(chapter!.position.id);
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");
  await press(finishButton(page));
  await press(finishButton(dialog(page)));
  await expect(dialog(page)).toBeHidden();

  await expect(
    page
      .getByText(
        new RegExp(
          `They start on ${day}, the first day of Fall 2026\\. Until then, only admins can do them\\.$`,
        ),
      )
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "setup-finished-term-starts-later");
});

/** The sentence for officers with no permission of any kind in a term. */
const noRoles = (who: string, term: string) =>
  `${who} no roles for ${term}, so they can't do what officers do in it.`;
const BOARD = "The executive board has";
const TREASURER = "The Treasurer has";
const BOTH = "The executive board and the Treasurer have";

async function markFinished() {
  await chooseTreasurer(chapter!.position.id);
  await getDb().$client.query(
    "insert into chapter_settings (name, value) values ('setupFinishedAt', $1)",
    [new Date().toISOString()],
  );
}

const assignLink = (page: Page, termId: string) =>
  main(page).locator(`a[href="/groups/assign?term=${termId}"]`);
const grantsLink = (page: Page, termId: string) =>
  main(page).locator(`a[href="/permissions?tab=grants&term=${termId}"]`);

/** Each piece of text is on the page, after the one before it. */
async function inOrder(page: Page, pieces: string[]) {
  for (const piece of pieces) await expect(shown(page, piece)).toBeVisible();
  const text = (await main(page).innerText()).replace(/\s+/g, " ");
  let from = 0;
  for (const piece of pieces) {
    const at = text.indexOf(piece, from);
    expect(at, `"${piece}" comes next`).toBeGreaterThanOrEqual(0);
    from = at + piece.length;
  }
}

test("Confirm a finished checklist says when the officers have no roles for this term, linking to that term's grants", async ({
  context,
  page,
}, testInfo) => {
  requireLocalDatabase();
  const { $client } = getDb();
  await markFinished();
  const neither = noRoles(BOTH, "Fall 2026");
  await signIn(context, SEEDED.admin);
  await page.goto("/setup");
  const finished = shown(page, "Setup is finished.");
  await expect(finished).toBeVisible();
  // The Treasurer chosen here is a position nobody holds and nothing is given.
  await inOrder(page, [
    "Nobody holds Treasurer in Fall 2026 yet.",
    noRoles(TREASURER, "Fall 2026"),
    "Fill them in Assign positions.",
    "Give them roles in Permissions, under Grants.",
  ]);
  await expect(main(page).getByText(noRoles(BOARD, "Fall 2026"))).toHaveCount(
    0,
  );

  // The copy is kept before anything is removed. Every grant goes, so that no
  // board member has any permission left this term.
  const { rows } = await $client.query(
    "select coalesce(json_agg(x), '[]')::text as rows from grants x where term_id = $1",
    [THIS_TERM],
  );
  takenGrants = (rows as { rows: string }[])[0]!.rows;
  await $client.query("delete from grants where term_id = $1", [THIS_TERM]);

  await page.reload();
  const warning = shown(page, neither);
  await expect(warning).toBeVisible();
  expect(await top(warning)).toBeGreaterThan(await top(finished));
  await shot(page, testInfo, "setup-finished-no-roles");
  const toGrants = grantsLink(page, THIS_TERM);
  await expect(toGrants).toHaveText("Permissions, under Grants");
  await press(toGrants);
  await expect(page).toHaveURL(
    new RegExp(`/permissions\\?tab=grants&term=${THIS_TERM}$`),
  );
});

test("Confirm a finished checklist names who nobody holds and what the officers lack for a coming term, with links to fill and give them", async ({
  context,
  page,
}, testInfo) => {
  requireLocalDatabase();
  const { $client } = getDb();
  await markFinished();

  const name = `Gap ${tag()}`;
  await $client.query("update terms set is_current = false where is_current");
  const added = await $client.query(
    `insert into terms (name, starts_on, ends_on, is_current)
       values ($1, '2031-01-10', '2031-05-10', true) returning id`,
    [name],
  );
  const term = (added.rows as { id: string }[])[0]!.id;
  addedTerm = { id: term, roles: [] };

  const officer = await makeMember({ lastName: name, signIn: true });
  const hold = (positionId: string) =>
    $client.query(
      "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
      [positionId, officer.id, term],
    );
  const vacate = () =>
    $client.query("delete from position_holders where term_id = $1", [term]);
  const give = async (
    permissions: string[],
    column: "group_id" | "position_id",
    holder: string,
  ) => {
    const role = await $client.query(
      "insert into roles (name) values ($1) returning id",
      [`${name} ${addedTerm!.roles.length + 1}`],
    );
    const id = (role.rows as { id: string }[])[0]!.id;
    addedTerm!.roles.push(id);
    for (const permission of permissions) {
      await $client.query(
        "insert into role_permissions (role_id, permission) values ($1, $2)",
        [id, permission],
      );
    }
    await $client.query(
      `insert into grants (role_id, term_id, ${column}) values ($1, $2, $3)`,
      [id, term, holder],
    );
  };

  const neither = noRoles(BOTH, name);

  await signIn(context, SEEDED.admin);
  await page.goto("/setup");
  await inOrder(page, [
    `Nobody holds a position on the executive board or Treasurer in ${name} yet.`,
    neither,
    "Fill them in Assign positions.",
    "Give them roles in Permissions, under Grants.",
  ]);
  await expect(assignLink(page, term)).toHaveText("Assign positions");
  await expect(grantsLink(page, term)).toHaveText("Permissions, under Grants");
  await shot(page, testInfo, "setup-finished-term-empty");

  await hold(chapter!.position.id);
  await page.reload();
  await inOrder(page, [
    `Nobody holds a position on the executive board in ${name} yet.`,
    neither,
  ]);

  await vacate();
  await hold(seedPositions.president.id);
  const missing = [
    "delete-an-account",
    "set-requirements",
    "create-tasks",
    "approve-form-answers",
    "publish-blog-posts",
    "manage-shared-files",
    "view-reports",
  ];
  await give(
    ["manage-the-ledger", "manage-the-store"],
    "position_id",
    chapter!.position.id,
  );
  await page.reload();
  await inOrder(page, [
    noRoles(BOARD, name),
    `The Treasurer can't manage dues and fees in ${name}.`,
  ]);

  await give(
    defaultPermissions("executive-board").filter((p) => !missing.includes(p)),
    "group_id",
    seedGroups.executiveBoard.id,
  );
  await page.reload();
  await inOrder(page, [
    `Nobody holds Treasurer in ${name} yet.`,
    `Nobody on the executive board can delete an account, set requirements, create tasks and 4 more in ${name}.`,
    `The Treasurer can't manage dues and fees in ${name}.`,
    "Fill them in Assign positions.",
    "Give them roles in Permissions, under Grants.",
  ]);
  await shot(page, testInfo, "setup-finished-term-some-missing");

  // Two missing are both named.
  await give(missing.slice(2), "group_id", seedGroups.executiveBoard.id);
  await give(["manage-dues-and-fees"], "position_id", chapter!.position.id);
  await page.reload();
  await inOrder(page, [
    `Nobody on the executive board can delete an account or set requirements in ${name}.`,
  ]);
  await expect(main(page).getByText("The Treasurer can't")).toHaveCount(0);

  // With everything given only the empty position is left to say.
  await give(missing.slice(0, 2), "group_id", seedGroups.executiveBoard.id);
  await page.reload();
  await expect(assignLink(page, term)).toHaveText("Assign positions");
  await expect(grantsLink(page, term)).toHaveCount(0);

  await hold(chapter!.position.id);
  await page.reload();
  await expect(shown(page, "Setup is finished.")).toBeVisible();
  await expect(main(page).getByText(name)).toHaveCount(0);
  await expect(assignLink(page, term)).toHaveCount(0);
});

/** A role with these permissions, for one member or position in a term. */
async function grantRole(
  permissions: string[],
  column: "member_id" | "position_id",
  holder: string,
  termId: string = THIS_TERM,
) {
  const { $client } = getDb();
  const role = await $client.query(
    "insert into roles (name) values ($1) returning id",
    [`Attention ${tag()}`],
  );
  const id = (role.rows as { id: string }[])[0]!.id;
  madeRoles.push(id);
  for (const permission of permissions) {
    await $client.query(
      "insert into role_permissions (role_id, permission) values ($1, $2)",
      [id, permission],
    );
  }
  await $client.query(
    `insert into grants (role_id, term_id, ${column}) values ($1, $2, $3)`,
    [id, termId, holder],
  );
}

test("Confirm once setup is finished, Home shows what needs attention to those who can fix each thing, and drops it once all is put right", async ({
  context,
  page,
}, testInfo) => {
  requireLocalDatabase();
  await markFinished();
  const t = tag();
  const [granter, organiser, other] = [
    await makeMember({ lastName: `Gr${t}`, signIn: true }),
    await makeMember({ lastName: `Or${t}`, signIn: true }),
    await makeMember({ lastName: `No${t}`, signIn: true }),
  ];
  await grantRole(["change-permissions"], "member_id", granter.id);
  await grantRole(["manage-groups-and-positions"], "member_id", organiser.id);

  const title = main(page).getByText("Needs your attention", { exact: true });
  const noRole = shown(page, noRoles(TREASURER, "Fall 2026"));
  const giveThem = shown(page, "Give them roles in Permissions, under Grants.");
  const nobody = shown(page, "Nobody holds Treasurer in Fall 2026 yet.");
  const fill = shown(page, "Fill them in Assign positions.");
  const anyGrants = main(page).locator('a[href^="/permissions?tab=grants"]');
  const anyAssign = main(page).locator('a[href^="/groups/assign?term="]');
  const visit = async (email: string) => {
    await context.clearCookies();
    await signIn(context, email);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Home" }).first(),
    ).toBeVisible();
  };

  await visit(SEEDED.admin);
  for (const part of [title, noRole, giveThem, nobody, fill]) {
    await expect(part).toBeVisible();
  }
  await expect(homeBoxLink(page)).toHaveCount(0);
  // First on the page.
  const first = await top(title);
  for (const below of await main(page)
    .getByRole("heading", { level: 2 })
    .filter({ visible: true })
    .all()) {
    expect(await top(below)).toBeGreaterThanOrEqual(first - 1);
  }
  expect(await top(noRole)).toBeGreaterThan(first);
  await shot(page, testInfo, "home-needs-attention");
  await press(assignLink(page, THIS_TERM).first());
  await expect(page).toHaveURL(
    new RegExp(`/groups/assign\\?term=${THIS_TERM}$`),
  );

  await visit(granter.email);
  await expect(noRole).toBeVisible();
  await expect(giveThem).toBeVisible();
  await expect(main(page).getByText(/Nobody holds/)).toHaveCount(0);
  await expect(anyAssign).toHaveCount(0);
  await press(grantsLink(page, THIS_TERM).first());
  await expect(page).toHaveURL(
    new RegExp(`/permissions\\?tab=grants&term=${THIS_TERM}$`),
  );

  await visit(organiser.email);
  await expect(nobody).toBeVisible();
  await expect(fill).toBeVisible();
  await expect(noRole).toHaveCount(0);
  await expect(anyGrants).toHaveCount(0);

  await visit(other.email);
  await expect(title).toHaveCount(0);
  await expect(main(page).getByText(/Nobody holds/)).toHaveCount(0);

  // Put right for this term and the next, which may be close enough to show.
  const holder = await makeMember({ lastName: `Tr${t}`, signIn: true });
  for (const term of [THIS_TERM, seedTerms.spring2027.id]) {
    await grantRole(
      defaultPermissions("treasurer"),
      "position_id",
      chapter!.position.id,
      term,
    );
    await getDb().$client.query(
      "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
      [chapter!.position.id, holder.id, term],
    );
  }
  await visit(SEEDED.admin);
  await expect(title).toHaveCount(0);
  await expect(anyGrants).toHaveCount(0);
  await expect(anyAssign).toHaveCount(0);
});
