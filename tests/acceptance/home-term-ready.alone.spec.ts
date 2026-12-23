import type { BrowserContext, Page, TestInfo } from "@playwright/test";
import { addDays, shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { seedGroups, seedPositions, seedTerms } from "../../server/db/seed.ts";
import { defaultPermissions } from "../../server/permissions/list.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, test, expect } from "../support/test";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { holdSetupState } from "./setup-checklist-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// The boxes on Home that say what would stop a term's officers from working,
// once setup is finished (the seeded chapter's setup is). A box for each term,
// from 30 days before its first day, or once it's marked current, until it
// ends.
//
// SHARED STATE: these move terms, give and take grants and hold positions, so
// the file runs apart from all other specs and puts everything back. Each test
// starts from a chapter with nothing to say: every position held this term, its
// board and Treasurer given all their permissions, and next term moved too far
// off to show. The terms a test adds are its own.
//
// The box loads by itself, after the rest of Home. Its place is the element
// with the test id "home-setup", which is busy while it loads and empty when
// there's nothing to show, so a test waits for it before looking.

needsDatabase();

const BOARD = defaultPermissions("executive-board");
const TREASURER = defaultPermissions("treasurer");

let release: (() => Promise<void>) | undefined;
let today: string;
/** Next term's days as they were. */
let movedTerm: { startsOn: string; endsOn: string } | undefined;
/** This term's days, when a test moves it out of the way. */
let movedThisTerm: typeof movedTerm;
/** This term's Treasurer holders a test took away. */
let takenHolders: { positionId: string; memberId: string }[] = [];
const made = {
  terms: [] as string[],
  roles: [] as string[],
  members: [] as string[],
  positions: [] as string[],
  groups: [] as string[],
};

const sql = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
  today = chapterToday((await getChapterSettings(getDb())).timeZone);

  const [days] = await sql<NonNullable<typeof movedTerm>>(
    `select starts_on::text as "startsOn", ends_on::text as "endsOn"
       from terms where id = $1`,
    [seedTerms.spring2027.id],
  );
  movedTerm = days!;
  await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
    seedTerms.spring2027.id,
    addDays(today, 400),
    addDays(today, 500),
  ]);

  await fillPositions(THIS_TERM);
  // The seeded roles needn't hold every permission, which would be a row.
  await giveBoard(THIS_TERM);
  await giveTreasurer(THIS_TERM);
});

/** Puts someone in every position nobody holds that term. */
async function fillPositions(termId: string) {
  const filler = await member(`Filler${tag()}`);
  await sql(
    `insert into position_holders (position_id, member_id, term_id)
       select p.id, $2, $1 from positions p
        where p.deleted_at is null and not exists (
          select 1 from position_holders h join members m on m.id = h.member_id
           where h.position_id = p.id and h.term_id = $1
             and m.removed_at is null)`,
    [termId, filler.id],
  );
}

test.afterEach(async () => {
  if (!release) return;
  try {
    await sql(
      "delete from position_holders where term_id = any($1) or member_id = any($2) or position_id = any($3)",
      [made.terms, made.members, made.positions],
    );
    for (const held of takenHolders) {
      await sql(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3) on conflict do nothing",
        [held.positionId, held.memberId, THIS_TERM],
      );
    }
    await sql("delete from grants where term_id = any($1)", [made.terms]);
    await sql("delete from roles where id = any($1)", [made.roles]);
    await sql("delete from admins where member_id = any($1)", [made.members]);
    await sql("delete from positions where id = any($1)", [made.positions]);
    await sql("delete from groups where id = any($1)", [made.groups]);
    await markCurrent(THIS_TERM);
    await sql("delete from terms where id = any($1)", [made.terms]);
    if (movedThisTerm) {
      await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
        THIS_TERM,
        movedThisTerm.startsOn,
        movedThisTerm.endsOn,
      ]);
    }
    if (movedTerm) {
      await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
        seedTerms.spring2027.id,
        movedTerm.startsOn,
        movedTerm.endsOn,
      ]);
    }
  } finally {
    for (const list of Object.values(made)) list.length = 0;
    takenHolders = [];
    movedTerm = undefined;
    movedThisTerm = undefined;
    await release();
    release = undefined;
  }
});

async function member(lastName: string) {
  const m = await makeMember({ lastName, signIn: true });
  made.members.push(m.id);
  return m;
}

/** A term of the test's own, starting that many days from today. */
async function addTerm(startsIn: number, lasts = 8) {
  const name = `Term ${tag()}`;
  const startsOn = addDays(today, startsIn);
  const [row] = await sql(
    "insert into terms (name, starts_on, ends_on, is_current) values ($1, $2, $3, false) returning id",
    [name, startsOn, addDays(startsOn, lasts)],
  );
  made.terms.push(row!.id);
  return { id: row!.id, name, startsOn };
}

async function markCurrent(termId: string) {
  await sql("update terms set is_current = false where is_current");
  await sql("update terms set is_current = true where id = $1", [termId]);
}

async function hold(positionId: string, termId: string, memberId?: string) {
  const id = memberId ?? (await member(`Holder${tag()}`)).id;
  await sql(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, id, termId],
  );
  return id;
}

async function give(
  termId: string,
  permissions: readonly string[],
  column: "group_id" | "position_id" | "member_id",
  holder: string,
) {
  const [role] = await sql(
    "insert into roles (name) values ($1) returning id",
    [`Ready ${tag()}`],
  );
  made.roles.push(role!.id);
  for (const permission of permissions) {
    await sql(
      "insert into role_permissions (role_id, permission) values ($1, $2)",
      [role!.id, permission],
    );
  }
  await sql(
    `insert into grants (role_id, term_id, ${column}) values ($1, $2, $3)`,
    [role!.id, termId, holder],
  );
}

const giveBoard = (termId: string, permissions: readonly string[] = BOARD) =>
  give(termId, permissions, "group_id", seedGroups.executiveBoard.id);
const giveTreasurer = (termId: string) =>
  give(termId, TREASURER, "position_id", seedPositions.treasurer.id);

const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");
const assign = (termId: string) => `/groups/assign?term=${termId}`;
const grants = (termId: string) => `/permissions?tab=grants&term=${termId}`;

const header = (page: Page, term: string) =>
  main(page).getByText(`Get ${term} ready`, { exact: true });
const links = (page: Page, href: string) =>
  main(page).locator(`a[href="${href}"]`);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The row is one link holding the sentence and what to do, and nothing else:
 * no period at the end, no term's name.
 */
async function expectRow(
  page: Page,
  href: string,
  sentence: string,
  under: string,
) {
  const row = links(page, href).filter({ hasText: sentence });
  await expect(row, sentence).toHaveCount(1);
  await expect(row).toBeVisible();
  await expect(row).toHaveText(
    new RegExp(`^\\s*${escape(sentence)}\\s*${escape(under)}\\s*$`),
  );
  return row;
}

const NAME_SOMEONE = "Name someone in Assign positions";
const GIVE_ROLES = "Give them roles in Permissions, under Grants";

/**
 * Opens Home and waits for the box's place to have loaded. Someone who can fix
 * nothing may have no place at all, so for them it waits only for it not to be
 * loading.
 */
async function openHome(page: Page, { canFix = true } = {}) {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Home" }).first(),
  ).toBeVisible();
  if (canFix) {
    await expect(
      page.locator('[data-testid="home-setup"]:not([aria-busy])'),
    ).toHaveCount(1);
  }
  await expect(
    page.locator('[data-testid="home-setup"][aria-busy]'),
  ).toHaveCount(0);
}

async function asAdmin(context: BrowserContext, page: Page) {
  await signIn(context, SEEDED.admin);
  await openHome(page);
}

const top = async (page: Page, text: string) =>
  (await main(page).getByText(text, { exact: true }).first().boundingBox())!.y;

test("Confirm a coming term's box says when it starts and who is missing and has no roles, first on Home, each row linking to where it's fixed", async ({
  context,
  page,
}, testInfo: TestInfo) => {
  const term = await addTerm(10);
  await asAdmin(context, page);

  await expect(header(page, term.name)).toBeVisible();
  const starts = `Starts ${monthDay(term.startsOn)}`;
  await expect(main(page).getByText(starts, { exact: true })).toBeVisible();
  const first = await top(page, `Get ${term.name} ready`);
  expect(Math.abs((await top(page, starts)) - first)).toBeLessThan(40);
  for (const other of await main(page)
    .getByRole("heading", { level: 2 })
    .filter({ visible: true })
    .all()) {
    expect((await other.boundingBox())!.y).toBeGreaterThanOrEqual(first - 16);
  }
  // Nothing to set up any more, and no way to put the box away.
  await expect(
    main(page).getByRole("link", { name: /See all steps/ }),
  ).toHaveCount(0);
  await expect(
    main(page).getByRole("button", { name: /dismiss|close|hide/i }),
  ).toHaveCount(0);

  const nobody = await expectRow(
    page,
    assign(term.id),
    "Nobody is on the executive board or holds Treasurer yet",
    NAME_SOMEONE,
  );
  await expectRow(
    page,
    grants(term.id),
    "The executive board and the Treasurer have no roles",
    GIVE_ROLES,
  );
  // A coming term says nothing about its other empty positions.
  await expect(main(page).getByText(/ha(s|ve) nobody$/)).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "home-term-ready");

  await click(nobody);
  await expect(page).toHaveURL(new RegExp(`/groups/assign\\?term=${term.id}$`));
  await openHome(page);
  await click(links(page, grants(term.id)).first());
  await expect(page).toHaveURL(
    new RegExp(`/permissions\\?tab=grants&term=${term.id}$`),
  );
});

test("Confirm each sentence about what officers can't do has its own row, starting 'Apart from admins, ' when some of them are admins", async ({
  context,
  page,
}, testInfo) => {
  const term = await addTerm(10);
  const president = await hold(seedPositions.president.id, term.id);
  await giveBoard(
    term.id,
    BOARD.filter((p) => p !== "manage-shared-files"),
  );
  await asAdmin(context, page);

  const treasurer =
    "The Treasurer can't manage dues and fees, manage the ledger or manage the store";
  await expectRow(
    page,
    assign(term.id),
    "Nobody holds Treasurer yet",
    NAME_SOMEONE,
  );
  await expectRow(
    page,
    grants(term.id),
    "Nobody on the executive board can manage shared files",
    GIVE_ROLES,
  );
  await expectRow(page, grants(term.id), treasurer, GIVE_ROLES);
  await expect(links(page, grants(term.id))).toHaveCount(2);

  await hold(seedPositions.treasurer.id, term.id);
  await sql("insert into admins (member_id) values ($1)", [president]);
  await openHome(page);
  await expectRow(
    page,
    grants(term.id),
    "Apart from admins, nobody on the executive board can manage shared files",
    GIVE_ROLES,
  );
  // The one Treasurer isn't an admin.
  await expectRow(page, grants(term.id), treasurer, GIVE_ROLES);
  await expect(links(page, assign(term.id))).toHaveCount(0);
  await shot(page, testInfo, "home-term-ready-apart-from-admins");
});

test("Confirm each kind of row shows only to someone with its permission, and everyone else sees no box", async ({
  context,
  page,
}) => {
  const term = await addTerm(10);
  const [granter, organiser, other] = [
    await member(`Gr${tag()}`),
    await member(`Or${tag()}`),
    await member(`No${tag()}`),
  ];
  await give(THIS_TERM, ["change-permissions"], "member_id", granter.id);
  await give(
    THIS_TERM,
    ["manage-groups-and-positions"],
    "member_id",
    organiser.id,
  );
  const visit = async (email: string, canFix = true) => {
    await context.clearCookies();
    await signIn(context, email);
    await openHome(page, { canFix });
  };

  await visit(granter.email);
  await expect(header(page, term.name)).toBeVisible();
  await expect(links(page, grants(term.id))).toHaveCount(1);
  await expect(links(page, assign(term.id))).toHaveCount(0);

  await visit(organiser.email);
  await expect(header(page, term.name)).toBeVisible();
  await expect(links(page, assign(term.id))).toHaveCount(1);
  await expect(links(page, grants(term.id))).toHaveCount(0);

  await visit(other.email, false);
  await expect(header(page, term.name)).toHaveCount(0);
  await expect(links(page, assign(term.id))).toHaveCount(0);
  await expect(links(page, grants(term.id))).toHaveCount(0);
});

test("Confirm two terms have a box each, the sooner first", async ({
  context,
  page,
}) => {
  // Made later-first, so the order can't come from when they were added.
  const later = await addTerm(20);
  const sooner = await addTerm(10);
  await asAdmin(context, page);

  await expect(header(page, sooner.name)).toBeVisible();
  await expect(header(page, later.name)).toBeVisible();
  const y = async (href: string) =>
    (await links(page, href).first().boundingBox())!.y;
  const first = await top(page, `Get ${sooner.name} ready`);
  const second = await top(page, `Get ${later.name} ready`);
  expect(await y(assign(sooner.id))).toBeGreaterThan(first);
  expect(await y(grants(sooner.id))).toBeLessThan(second);
  expect(await y(assign(later.id))).toBeGreaterThan(second);
});

test("Confirm a term's box shows from 30 days before it starts, or once it's marked current, and not once it has ended", async ({
  context,
  page,
}) => {
  const term = await addTerm(45);
  const startsIn = (days: number) =>
    sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
      term.id,
      addDays(today, days),
      addDays(today, days + 8),
    ]);
  await asAdmin(context, page);
  await expect(header(page, term.name)).toHaveCount(0);
  await expect(links(page, assign(term.id))).toHaveCount(0);

  await startsIn(31);
  await openHome(page);
  await expect(header(page, term.name)).toHaveCount(0);
  await startsIn(30);
  await openHome(page);
  await expect(header(page, term.name)).toBeVisible();

  await startsIn(45);
  await markCurrent(term.id);
  await openHome(page);
  await expect(header(page, term.name)).toBeVisible();

  await sql(
    "update terms set starts_on = '2020-01-10', ends_on = '2020-05-10' where id = $1",
    [term.id],
  );
  await openHome(page);
  await expect(header(page, term.name)).toHaveCount(0);
});

test("Confirm the box goes once everything is put right, and this term's says when it started", async ({
  context,
  page,
}) => {
  const term = await addTerm(10);
  await asAdmin(context, page);
  await expect(header(page, term.name)).toBeVisible();
  // Nothing is wrong with this term, so it has no box.
  await expect(header(page, "Fall 2026")).toHaveCount(0);

  await hold(seedPositions.president.id, term.id);
  await hold(seedPositions.treasurer.id, term.id);
  await giveBoard(term.id);
  await giveTreasurer(term.id);
  await openHome(page);
  await expect(header(page, term.name)).toHaveCount(0);
  await expect(links(page, assign(term.id))).toHaveCount(0);
  await expect(links(page, grants(term.id))).toHaveCount(0);

  takenHolders = await sql<(typeof takenHolders)[number]>(
    `delete from position_holders where position_id = $1 and term_id = $2
       returning position_id as "positionId", member_id as "memberId"`,
    [seedPositions.treasurer.id, THIS_TERM],
  );
  await openHome(page);
  await expect(header(page, "Fall 2026")).toBeVisible();
  await expect(
    main(page).getByText(`Started ${monthDay(seedTerms.fall2026.startsOn)}`, {
      exact: true,
    }),
  ).toBeVisible();
  await expectRow(
    page,
    assign(THIS_TERM),
    "Nobody holds Treasurer yet",
    NAME_SOMEONE,
  );
});

test("Confirm a row about only some permissions missing stays after the term's first day, until it's fixed or the term ends", async ({
  context,
  page,
}) => {
  // This term is moved into the past, so a term of the test's own can be the
  // one under way.
  const [days] = await sql<NonNullable<typeof movedTerm>>(
    `select starts_on::text as "startsOn", ends_on::text as "endsOn"
       from terms where id = $1`,
    [THIS_TERM],
  );
  movedThisTerm = days!;
  await sql(
    "update terms set starts_on = '2019-01-10', ends_on = '2019-05-10' where id = $1",
    [THIS_TERM],
  );
  const term = await addTerm(10);
  const dates = (from: number, to: number) =>
    sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
      term.id,
      addDays(today, from),
      addDays(today, to),
    ]);
  await hold(seedPositions.president.id, term.id);
  await hold(seedPositions.treasurer.id, term.id);
  await fillPositions(term.id);
  await giveBoard(
    term.id,
    BOARD.filter((p) => p !== "manage-shared-files"),
  );
  await giveTreasurer(term.id);
  const sentence = "Nobody on the executive board can manage shared files";
  const onlyRow = async () => {
    await expect(header(page, term.name)).toBeVisible();
    await expectRow(page, grants(term.id), sentence, GIVE_ROLES);
    await expect(links(page, grants(term.id))).toHaveCount(1);
    await expect(links(page, assign(term.id))).toHaveCount(0);
  };

  await asAdmin(context, page);
  await onlyRow();

  for (const startedDaysAgo of [0, 3]) {
    await dates(-startedDaysAgo, 30);
    await openHome(page);
    await onlyRow();
    await expect(
      main(page).getByText(
        `Started ${monthDay(addDays(today, -startedDaysAgo))}`,
        { exact: true },
      ),
    ).toBeVisible();
  }

  await dates(-20, -1);
  await openHome(page);
  await expect(header(page, term.name)).toHaveCount(0);
  await expect(links(page, grants(term.id))).toHaveCount(0);

  await dates(-3, 30);
  await giveBoard(term.id, ["manage-shared-files"]);
  await openHome(page);
  await expect(header(page, term.name)).toHaveCount(0);
  await expect(links(page, grants(term.id))).toHaveCount(0);
});

test("Confirm this term's empty positions have one row naming them, unless a row above says somebody is missing", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [group] = await sql(
    "insert into groups (name) values ($1) returning id",
    [`Empty ${t}`],
  );
  made.groups.push(group!.id);
  const names = ["Alpha", "Bravo", "Cedar", "Delta"].map((n) => `${n} ${t}`);
  const addPosition = async (name: string) => {
    const [row] = await sql(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [group!.id, name],
    );
    made.positions.push(row!.id);
  };
  const [a, b, c, d] = names as [string, string, string, string];

  await addPosition(a);
  await asAdmin(context, page);
  await expect(header(page, "Fall 2026")).toBeVisible();
  await expectRow(page, assign(THIS_TERM), "1 position has nobody", a);

  await addPosition(b);
  await addPosition(c);
  await openHome(page);
  await expectRow(
    page,
    assign(THIS_TERM),
    "3 positions have nobody",
    `${a}, ${b} and ${c}`,
  );
  await shot(page, testInfo, "home-term-ready-empty-positions");

  await addPosition(d);
  await openHome(page);
  const row = await expectRow(
    page,
    assign(THIS_TERM),
    "4 positions have nobody",
    `${a}, ${b} and 2 more`,
  );
  await click(row);
  await expect(page).toHaveURL(
    new RegExp(`/groups/assign\\?term=${THIS_TERM}$`),
  );

  takenHolders = await sql<(typeof takenHolders)[number]>(
    `delete from position_holders where position_id = $1 and term_id = $2
       returning position_id as "positionId", member_id as "memberId"`,
    [seedPositions.treasurer.id, THIS_TERM],
  );
  await openHome(page);
  await expectRow(
    page,
    assign(THIS_TERM),
    "Nobody holds Treasurer yet",
    NAME_SOMEONE,
  );
  await expect(main(page).getByText(/ha(s|ve) nobody$/)).toHaveCount(0);
});

test("Confirm Customize home doesn't list a term's box", async ({
  context,
  page,
}) => {
  const term = await addTerm(10);
  await asAdmin(context, page);
  await expect(header(page, term.name)).toBeVisible();
  await click(
    isPhone(page)
      ? page.getByRole("button", { name: "Customize home" })
      : page.getByRole("button", { name: "Customize", exact: true }),
  );
  const dialog = page.getByRole("dialog", { name: "Customize home" });
  await expect(dialog.getByRole("switch").first()).toBeVisible();
  await expect(dialog.getByRole("switch", { name: /ready/i })).toHaveCount(0);
  await expect(dialog.getByText(/Get .+ ready/)).toHaveCount(0);
  await click(dialog.getByRole("button", { name: "Done" }));
});
