import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, test, expect } from "../support/test";
import { addDays, shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { defaultPermissions } from "../../server/permissions/list.ts";
import { seedGroups, seedPositions, seedTerms } from "../../server/db/seed.ts";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { hold, newGroup, newPosition, sweep } from "./groups-page-helpers";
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
  shot,
} from "./shell-helpers";
import { REFUSED_PAGE } from "./refused-page";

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
// way. One takes every group's leader away for its length. One takes this term's grants away, and one adds a term of
// its own and marks it current. A run that's killed doesn't put things back.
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
/** A copy of the groups' leaders a test took away, as JSON. */
let takenLeaders: string | undefined;
/** The tag on a group a test made. */
let madeGroup: string | undefined;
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
    if (takenLeaders) {
      await getDb().$client.query(
        `insert into group_leaders
           select * from json_populate_recordset(null::group_leaders, $1::json)
           on conflict do nothing`,
        [takenLeaders],
      );
      takenLeaders = undefined;
    }
    if (madeGroup) {
      await sweep(madeGroup);
      madeGroup = undefined;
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
  await expect(shown(page, /^Set up .+ App$/)).toBeVisible();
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
    page.getByRole("heading", { name: /^Set up .+ App$/ }).first(),
  ).toBeVisible();
  await expect(
    shown(
      page,
      /Get .+ App ready before you invite members\. You can come back to any step\./,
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
    .getByRole("link", { name: "Choose", exact: true })
    .or(main(page).getByRole("button", { name: "Choose", exact: true }));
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
    "The app gives these starting permissions. You can change any of them later in Permissions.",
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
  // Named only while private messages are on, when it does something.
  if (switchOn("messages")) {
    await expect(confirm).toContainText("manage chapter chats");
  } else {
    await expect(confirm).not.toContainText(/manage chapter chats/i);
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
  // The box loads by itself, so wait for it before saying it's empty.
  await expect(page.getByTestId("home-setup")).toHaveCount(1);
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
      // Someone who can change permissions has the box, which loads by itself;
      // the others may have no element for it.
      if (email === helper.email) {
        await expect(page.getByTestId("home-setup")).toHaveCount(1);
      }
      await expect(homeBoxLink(page)).toHaveCount(0);
      for (const path of ["/setup", "/setup/leaders"]) {
        await page.goto(path);
        await expect(
          page.getByText(REFUSED_PAGE).first(),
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

test("Confirm setup asks before another group becomes the executive board when it changes who is an officer, though no group loses its leader", async ({
  context,
  page,
}, testInfo) => {
  const { $client } = getDb();
  const { rows } = await $client.query(
    "delete from group_leaders returning row_to_json(group_leaders) as leader",
  );
  takenLeaders = JSON.stringify(
    (rows as { leader: unknown }[]).map((r) => r.leader),
  );
  const t = tag();
  madeGroup = t;
  const name = `Council ${t}`;
  const groupId = await newGroup(name);
  const positionId = await newPosition(groupId, `Speaker ${t}`);
  const holder = await makeMember({ lastName: `Co${t}`, signIn: true });
  await hold(positionId, holder.id, THIS_TERM);

  await signIn(context, SEEDED.admin);
  await page.goto("/setup/leaders");
  await page
    .getByRole("combobox", { name: /Executive board/ })
    .selectOption(groupId);
  await page
    .getByRole("combobox", { name: /^Treasurer/ })
    .selectOption(chapter!.position.id);
  await press(page.getByRole("button", { name: /^Save/ }));

  const ask = dialog(page);
  await expect(ask).toContainText(`Make ${name} the executive board?`);
  await expect(ask).toContainText("1 member becomes an officer");
  await expect(ask).not.toContainText("no longer led by anyone");
  await expect(ask.getByRole("button", { name: "Save" })).toBeVisible();
  await shot(page, testInfo, "leaders-new-board-asks");

  // Cancelling saves neither choice.
  await press(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toBeHidden();
  const board = await $client.query(
    "select is_executive_board from groups where id = $1",
    [groupId],
  );
  expect(
    (board.rows as { is_executive_board: boolean }[])[0]!.is_executive_board,
  ).toBe(false);
  expect(await savedPosition("treasurerPositionId")).toBeFalsy();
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

/**
 * The box of each line these words take inside the element. Two sentences in
 * one paragraph share the element's box, so it can't say which is read first.
 */
const linesOf = (holder: Locator, words: string) =>
  holder.evaluate((element, words) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const start = nodes
      .map((node) => node.data)
      .join("")
      .indexOf(words);
    if (start < 0) throw new Error(`"${words}" isn't in this element`);
    const range = document.createRange();
    let passed = 0;
    for (const node of nodes) {
      const next = passed + node.length;
      if (start >= passed && start < next) {
        range.setStart(node, start - passed);
      }
      const end = start + words.length;
      if (end > passed && end <= next) range.setEnd(node, end - passed);
      passed = next;
    }
    return Array.from(range.getClientRects(), (box) => box.toJSON() as DOMRect);
  }, words);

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
    `Only admins have their permissions until ${day}, when this term starts. If it has already started, change its first day.`,
  );
  await expect(note).toBeVisible();
  const title = (name: string) =>
    main(page).getByText(name, { exact: true }).first();
  expect(await top(note)).toBeGreaterThan(await top(title("Terms")));
  expect(await top(note)).toBeLessThan(await top(title("Account types")));

  const later = `These start on ${day}, the first day of Fall 2026. Until then, only admins can do them.`;
  const sentence = shown(page, later);
  await expect(sentence).toBeVisible();
  if (isPhone(page)) {
    // Read after the hint: further along its last line, or on a line below.
    const hint = "Roles and invitations can wait until after.";
    const above = shown(page, hint);
    await expect(above).toBeVisible();
    const before = (await linesOf(above, hint)).at(-1)!;
    const after = (await linesOf(sentence, later))[0]!;
    const down = after.top - before.top;
    expect(
      down > before.height / 2 ||
        (down > -before.height / 2 && after.left >= before.right - 1),
      "the sentence is read after the line saying what can wait",
    ).toBe(true);
  } else {
    const above = shown(page, "Finishing gives");
    await expect(above).toBeVisible();
    expect(await top(sentence)).toBeGreaterThan(await top(above));
  }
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
    "Name someone in Assign positions.",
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
  const { $client } = getDb();
  await markFinished();

  const name = `Gap ${tag()}`;
  await $client.query("update terms set is_current = false where is_current");
  const added = await $client.query(
    `insert into terms (name, starts_on, requirements_start_on, ends_on, is_current)
       values ($1, '2031-01-10', '2031-01-10', '2031-05-10', true) returning id`,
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
    `Nobody is on the executive board or holds Treasurer in ${name} yet.`,
    neither,
    "Name someone in Assign positions.",
    "Give them roles in Permissions, under Grants.",
  ]);
  await expect(assignLink(page, term)).toHaveText("Assign positions");
  await expect(grantsLink(page, term)).toHaveText("Permissions, under Grants");
  await shot(page, testInfo, "setup-finished-term-empty");

  await hold(chapter!.position.id);
  await page.reload();
  await inOrder(page, [
    `Nobody is on the executive board in ${name} yet.`,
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
    `Nobody on the executive board can delete an account, set requirements, create tasks or do 4 other things in ${name}.`,
    `The Treasurer can't manage dues and fees in ${name}.`,
    "Name someone in Assign positions.",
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
  // The Terms step still names the term, so only the notices are looked at.
  await expect(
    main(page).getByRole("status").filter({ hasText: name }),
  ).toHaveCount(0);
  await expect(assignLink(page, term)).toHaveCount(0);
});
