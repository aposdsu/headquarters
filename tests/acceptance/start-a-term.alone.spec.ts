import type { BrowserContext, Page } from "@playwright/test";
import { addDays, shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { seedAccountTypes, seedTerms } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, test, expect } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { holdSetupState } from "./setup-checklist-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { leave } from "./leaving-helpers";
import { GONE_HEADING } from "./title-helpers";

// The page where officers review what carries over to a new term, the record it
// becomes once the term starts, and the warnings, questions and lines about it
// on other screens (Home's are in home-term-ready.alone.spec.ts). What the start copies is in
// start-a-term.test.ts.
//
// SHARED STATE: these add terms, move the seeded ones and start terms, so the
// file runs apart from all other specs and puts everything back. Next term is
// moved far off, so Fall 2026 is the term every term added here carries from.
//
// Assumed: a tick's accessible name holds what's on its row (the position and
// the person, or the role, or the requirement).

needsDatabase();

const FALL = seedTerms.fall2026.id;
const SPRING = seedTerms.spring2027.id;
const FROM = seedTerms.fall2026.name;
const TERMS = "/settings/chapter/terms";
const reviewPath = (termId: string) => `${TERMS}/${termId}/start`;

const sql = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];
const one = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await sql<T>(text, values))[0]!;

const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Text holding every one of these, in any order. */
const both = (...parts: string[]) =>
  new RegExp(parts.map((p) => `(?=[\\s\\S]*${escape(p)})`).join(""));

const main = (page: Page) => page.getByRole("main");
const tick = (page: Page, ...parts: string[]) =>
  main(page).getByRole("checkbox", { name: both(...parts) });
const save = (page: Page) =>
  main(page).getByRole("button", { name: "Save choices" });
const rowLink = (page: Page) =>
  main(page).getByRole("link", { name: /What carr(ies|ied) over from/ });
const listRow = (page: Page, term: string) =>
  main(page).getByRole("link", { name: new RegExp(escape(term)) });

/**
 * Watches the page's requests from now. The function it returns waits until
 * none has been running for two seconds, so whatever a save sets off has had
 * its chance to redraw the page.
 */
function watchRequests(page: Page) {
  const running = new Set<unknown>();
  let last = Date.now();
  page.on("request", (request) => {
    running.add(request);
    last = Date.now();
  });
  const done = (request: unknown) => {
    running.delete(request);
    last = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return async () => {
    last = Date.now();
    await expect
      .poll(() => running.size === 0 && Date.now() - last > 2000, {
        timeout: 20_000,
      })
      .toBe(true);
  };
}

async function open(page: Page, termId: string) {
  await page.goto(reviewPath(termId));
  await expect(
    page.getByRole("heading", { name: /What carr(ies|ied) over to/ }).first(),
  ).toBeVisible();
}

let release: (() => Promise<void>) | undefined;
let today: string;
let days: { id: string; from: string; to: string }[] = [];
let places: { id: string; place: number | null }[] = [];
const made = {
  terms: [] as string[],
  /** Terms added through the screen, whose ids a failed test never learns. */
  names: [] as string[],
  members: [] as string[],
  positions: [] as string[],
  groups: [] as string[],
  roles: [] as string[],
  requirements: [] as string[],
};

async function setPlaces(list: typeof places) {
  await sql("update account_types set graduation_place = null");
  for (const { id, place } of list) {
    await sql("update account_types set graduation_place = $2 where id = $1", [
      id,
      place,
    ]);
  }
}

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL || !switchOn("start-a-term")) return;
  release = await holdSetupState(testInfo);
  // HQ remembers the term that last ran. A term of an earlier test's, deleted
  // since, would leave nothing to carry over.
  await sql("delete from chapter_settings where name = 'lastTerm'");
  today = chapterToday((await getChapterSettings(getDb())).timeZone);
  days = await sql(
    `select id, starts_on::text as "from", ends_on::text as "to"
       from terms where id in ($1, $2) order by id = $1`,
    [FALL, SPRING],
  );
  await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
    SPRING,
    addDays(today, 700),
    addDays(today, 800),
  ]);
  places = await sql(
    "select id, graduation_place as place from account_types where graduation_place is not null",
  );
  const { pnm, active, alumni } = seedAccountTypes;
  await setPlaces(
    [pnm, active, alumni].map((t, i) => ({ id: t.id, place: i + 1 })),
  );
});

test.afterEach(async () => {
  if (!release) return;
  try {
    await sql("delete from chapter_settings where name = 'lastTerm'");
    const added = await sql(
      "select id from terms where name = any($1) and id <> all($2)",
      [made.names, [FALL, SPRING]],
    );
    made.terms.push(...added.map((r) => r.id));
    await sql("update terms set is_current = false where is_current");
    await sql("update terms set is_current = true where id = $1", [FALL]);
    for (const table of [
      "position_transitions where to_term_id",
      "tasks where term_id",
      "term_starts where term_id",
      "requirement_targets where term_id",
      "requirement_terms where term_id",
      "grants where term_id",
      "position_holders where term_id",
      "member_account_types where term_id",
    ]) {
      await sql(`delete from ${table} = any($1)`, [made.terms]);
    }
    await sql(
      "delete from scheduled_job where kind = 'term-start' and payload->>'termId' = any($1)",
      [made.terms],
    );
    await sql("delete from terms where id = any($1)", [made.terms]);
    // A test renames it to free the name, which is only free again now.
    await sql("update terms set name = $2 where id = $1", [
      SPRING,
      seedTerms.spring2027.name,
    ]);
    await sql(
      "delete from position_holders where position_id = any($1) or member_id = any($2)",
      [made.positions, made.members],
    );
    await sql(
      "delete from grants where role_id = any($1) or member_id = any($2)",
      [made.roles, made.members],
    );
    await sql("delete from role_permissions where role_id = any($1)", [
      made.roles,
    ]);
    await sql("delete from roles where id = any($1)", [made.roles]);
    await sql("delete from positions where id = any($1)", [made.positions]);
    await sql("delete from groups where id = any($1)", [made.groups]);
    for (const table of ["requirement_targets", "requirement_terms"]) {
      await sql(`delete from ${table} where requirement_id = any($1)`, [
        made.requirements,
      ]);
    }
    await sql("delete from requirements where id = any($1)", [
      made.requirements,
    ]);
    await sql("delete from member_account_types where member_id = any($1)", [
      made.members,
    ]);
    await sql("update members set removed_at = now() where id = any($1)", [
      made.members,
    ]);
    // Spring first, so Fall's own days never run into it.
    for (const t of days) {
      await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
        t.id,
        t.from,
        t.to,
      ]);
    }
    await setPlaces(places);
  } finally {
    for (const list of Object.values(made)) list.length = 0;
    await release();
    release = undefined;
  }
});

/** A member with this status in Fall 2026, or none. */
async function member(lastName: string, typeId: string | null) {
  const m = await makeMember({
    lastName: `${lastName}${tag()}`,
    signIn: true,
    ...(typeId && { typeId }),
  });
  made.members.push(m.id);
  return { ...m, name: `Pat ${m.lastName}` };
}

async function position(groupId: string, name: string, holder?: string) {
  const { id } = await one(
    "insert into positions (group_id, name) values ($1, $2) returning id",
    [groupId, name],
  );
  made.positions.push(id);
  if (holder) await hold(id, holder, FALL);
  return { id, name };
}

const hold = (positionId: string, memberId: string, termId: string) =>
  sql(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, memberId, termId],
  );

async function role(
  name: string,
  permissions: string[],
  column: "group_id" | "member_id",
  holder: string,
) {
  const { id } = await one(
    "insert into roles (name) values ($1) returning id",
    [name],
  );
  made.roles.push(id);
  for (const permission of permissions) {
    await sql(
      "insert into role_permissions (role_id, permission) values ($1, $2)",
      [id, permission],
    );
  }
  const grant = await one(
    `insert into grants (role_id, term_id, ${column}) values ($1, $2, $3) returning id`,
    [id, FALL, holder],
  );
  return { name, grantId: grant.id };
}

/** Officers, roles and a requirement of this test's own, in Fall 2026. */
async function chapter() {
  const t = tag();
  const { active, alumni } = seedAccountTypes;
  const stays = await member("Stays", active.id);
  const leaves = await member("Leaves", alumni.id);
  const nostatus = await member("Nostatus", null);
  const { id: groupId } = await one(
    "insert into groups (name) values ($1) returning id",
    [`Review group ${t}`],
  );
  made.groups.push(groupId);
  const chair = await position(groupId, `Chair ${t}`, stays.id);
  const scribe = await position(groupId, `Scribe ${t}`, leaves.id);
  const empty = await position(groupId, `Vacant ${t}`);
  const keeps = await role(`Keeps ${t}`, ["view-reports"], "group_id", groupId);
  const personal = await role(
    `Personal ${t}`,
    ["view-reports"],
    "member_id",
    stays.id,
  );
  const hours = await one<{ id: string; name: string }>(
    "insert into requirements (name, color, kind) values ($1, 'blue', 'hours') returning id, name",
    [`Hours ${t}`],
  );
  made.requirements.push(hours.id);
  await sql(
    "insert into requirement_terms (requirement_id, term_id) values ($1, $2)",
    [hours.id, FALL],
  );
  await sql(
    "insert into requirement_targets (requirement_id, term_id, account_type_id, amount) values ($1, $2, $3, 600)",
    [hours.id, FALL, active.id],
  );
  return {
    stays,
    leaves,
    nostatus,
    groupId,
    chair,
    scribe,
    empty,
    keeps,
    personal,
    hours,
  };
}

/** A term after Fall 2026, recorded as one to carry, or as left alone. */
async function addTerm({
  startsOn,
  leftAlone = null,
}: {
  startsOn?: string;
  leftAlone?: "under-way" | "chosen" | "began-while-off" | null;
} = {}) {
  const starts = startsOn ?? addDays(await fallEnds(), 30);
  const name = `Term ${tag()}`;
  const { id } = await one(
    "insert into terms (name, starts_on, requirements_start_on, ends_on) values ($1, $2, $2, $3) returning id",
    [name, starts, addDays(starts, 60)],
  );
  made.terms.push(id);
  await sql(
    "insert into term_starts (term_id, settled_at, left_alone_because) values ($1, now(), $2)",
    [id, leftAlone],
  );
  return { id, name, startsOn: starts };
}

async function fallEnds() {
  const { to } = await one<{ to: string }>(
    "select ends_on::text as to from terms where id = $1",
    [FALL],
  );
  return to > today ? to : today;
}

/** Ends Fall 2026 yesterday, so another term can include today. */
const endFall = () =>
  sql("update terms set ends_on = $2 where id = $1", [
    FALL,
    addDays(today, -1),
  ]);

/** Makes the term's first day today, and runs the job that starts it. */
async function startNow(termId: string) {
  await endFall();
  await sql("update terms set starts_on = $2 where id = $1", [termId, today]);
  const { handlers } = await import("../../server/jobs/handlers.ts");
  const { clearSwitchCache } = await import("../../server/features/check.ts");
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    clearSwitchCache();
    await handlers["term-start"]!({
      payload: { termId },
      step: async (_name: string, fn: () => Promise<void>) => fn(),
      db: getDb(),
    });
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
    clearSwitchCache();
  }
  const row = await one<{ carried: string | null }>(
    "select carried_at as carried from term_starts where term_id = $1",
    [termId],
  );
  expect(row.carried, "the job started the term").not.toBeNull();
}

/** Signs in a new member who has only these permissions, this term. */
async function officer(context: BrowserContext, ...permissions: string[]) {
  const who = await member("Officer", seedAccountTypes.active.id);
  await role(`Officer ${tag()}`, permissions, "member_id", who.id);
  await context.clearCookies();
  await signIn(context, who.email);
  return who;
}

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  expect(
    [403, 404].includes(res?.status() ?? 0) ||
      /not found|don.t have permission|no permission/.test(text),
    `${path} refuses this member`,
  ).toBe(true);
  await expect(save(page)).toHaveCount(0);
  await expect(main(page).getByRole("checkbox")).toHaveCount(0);
}

test.describe("Reviewing what carries over", () => {
  test.skip(
    !switchOn("start-a-term"),
    "Start a new term is switched off in this run.",
  );

  test.beforeEach(async ({ context }) => {
    await signIn(context, SEEDED.admin);
  });

  test("Confirm the page for a term ahead shows each position, role, requirement and status with its starting tick, the counts and what needs attention", async ({
    page,
  }, testInfo) => {
    const c = await chapter();
    const term = await addTerm();
    const grace = await member("Grace", seedAccountTypes.active.id);
    const preset = await member("Preset", seedAccountTypes.active.id);
    const named = await position(c.groupId, `Named ${tag()}`, c.stays.id);
    await hold(named.id, grace.id, term.id);
    await sql(
      "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
      [preset.id, term.id, seedAccountTypes.alumni.id],
    );
    const handed = await position(c.groupId, `Handed ${tag()}`, c.stays.id);
    const task = await one(
      "insert into tasks (title, term_id, due_on, how) values ('Hand-over', $1, $2, 'transition') returning id",
      [term.id, term.startsOn],
    );
    await sql(
      "insert into position_transitions (position_id, from_term_id, to_term_id, task_id, completed_at) values ($1, $2, $3, $4, now())",
      [handed.id, FALL, term.id, task.id],
    );

    await open(page, term.id);
    const m = main(page);
    await expect(
      page.getByRole("heading", { name: `What carries over to ${term.name}` }),
    ).toBeVisible();
    await expect(
      m.getByText(
        new RegExp(
          `HQ carries these over from ${FROM} just before ${escape(term.name)} starts on \\w{3}, ${monthDay(term.startsOn)}\\. Nothing changes until then\\.`,
        ),
      ),
    ).toBeVisible();
    await expect(m.getByText(/reviewed this on/)).toHaveCount(0);

    // Positions.
    await expect(tick(page, c.chair.name, c.stays.name)).toBeChecked();
    await expect(tick(page, c.scribe.name, c.leaves.name)).not.toBeChecked();
    await expect(
      m.getByText(`${c.leaves.name} · Alumni in ${term.name}`),
    ).toBeVisible();
    await expect(tick(page, named.name)).toHaveCount(0);
    await expect(
      m.getByText(`${grace.name}, named for ${term.name}`),
    ).toBeVisible();
    await expect(tick(page, handed.name)).toHaveCount(0);
    await expect(
      m.getByText(`Nobody. The hand-over to ${term.name} is done.`),
    ).toBeVisible();
    await expect(tick(page, c.empty.name)).toHaveCount(0);
    await expect(
      m.getByText(
        new RegExp(
          `Nobody holds[^.]*${escape(c.empty.name)}[^.]*, so (they|it) starts? empty\\.`,
        ),
      ),
    ).toBeVisible();
    await expect(m.getByText(/Untick anyone who.s leaving/)).toBeVisible();
    await expect(
      m.getByRole("link", { name: "Assign positions" }).first(),
    ).toHaveAttribute("href", `/groups/assign?term=${term.id}`);

    // "20 of 22 carry on": everyone in a position but the alumni, leaving out
    // the positions already named or handed over.
    const holders = await one<{ all: number; alumni: number }>(
      `select count(*)::int as all,
              count(*) filter (where t.account_type_id = $2)::int as alumni
         from position_holders h
         join positions p on p.id = h.position_id and p.deleted_at is null
         join members x on x.id = h.member_id and x.removed_at is null
         left join member_account_types t
           on t.member_id = x.id and t.term_id = h.term_id
        where h.term_id = $1 and h.position_id <> all($3)`,
      [FALL, seedAccountTypes.alumni.id, [named.id, handed.id]],
    );
    await expect(
      m.getByText(`${holders.all - holders.alumni} of ${holders.all} carry on`),
    ).toBeVisible();

    // Roles given.
    await expect(
      m.getByText(
        `What each position, group and person can do beyond every member. They're added to any role already given for ${term.name}, so untick one that shouldn't carry over.`,
      ),
    ).toBeVisible();
    await expect(tick(page, c.keeps.name)).toBeChecked();
    await expect(tick(page, c.personal.name)).not.toBeChecked();
    await expect(
      m.getByText(
        `Given to ${c.stays.name}. Roles given to one person start unticked.`,
      ),
    ).toBeVisible();

    // Requirements.
    await expect(tick(page, c.hours.name)).toBeChecked();
    await expect(m.getByText(/Hours · Active 10h/).first()).toBeVisible();
    await expect(
      m.getByText(
        "Their required amounts come with them. Adjustments for one member don't.",
      ),
    ).toBeVisible();

    // Statuses, which nobody chooses.
    await expect(
      m.getByText(
        `Everyone keeps the status they have when ${FROM} ends. Starting a term doesn't graduate anyone.`,
      ),
    ).toBeVisible();
    const statuses = await one<{ n: number }>(
      `select count(distinct t.member_id)::int as n
         from member_account_types t
         join members x on x.id = t.member_id and x.removed_at is null
        where t.term_id in ($1, $2)`,
      [FALL, term.id],
    );
    await expect(
      m.getByText(`${statuses.n} members`, { exact: true }),
    ).toBeVisible();
    await expect(
      m.getByText(
        `${preset.name} is already set to Alumni for ${term.name}, and stays so.`,
      ),
    ).toBeVisible();
    await expect(
      m.getByText(
        new RegExp(
          `members? (has|have) no status, so they start ${escape(term.name)} without one\\.`,
        ),
      ),
    ).toBeVisible();
    await expect(m.getByText(c.nostatus.name)).toBeVisible();
    await expect(
      m.getByRole("link", { name: "Set status" }).first(),
    ).toBeVisible();

    await expect(
      m.getByText(
        "Dues, fees, budgets, tasks and credit don't carry over. What someone still owes stays on their account.",
      ),
    ).toBeVisible();
    await expect(save(page)).toBeVisible();
    await expect(m.getByText("Nobody on the executive board")).toHaveCount(0);
    await shot(page, testInfo, "term-review");
  });

  test("Confirm saving goes back to Terms and says when they start, the choices are still there, and the term's page and the list say who reviewed it", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();

    await page.goto(TERMS);
    await expect(listRow(page, term.name)).toContainText("Not reviewed yet");
    await click(listRow(page, term.name));
    await expect(rowLink(page)).toContainText(`What carries over from ${FROM}`);
    await expect(rowLink(page)).toContainText("Not reviewed yet");
    await click(rowLink(page));
    await expect(page).toHaveURL(new RegExp(`${reviewPath(term.id)}$`));

    await tick(page, c.chair.name, c.stays.name).uncheck();
    await tick(page, c.scribe.name, c.leaves.name).check();
    await tick(page, c.personal.name).check();
    await tick(page, c.hours.name).uncheck();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    await expect(
      page.getByText(
        `Saved. ${term.name} starts with these on ${monthDay(term.startsOn)}.`,
      ),
    ).toBeVisible();
    await expect(listRow(page, term.name)).toContainText(
      `Reviewed ${monthDay(today)}`,
    );

    await click(listRow(page, term.name));
    await expect(rowLink(page)).toContainText(
      `Reviewed by Riley Nguyen, ${monthDay(today)}`,
    );
    await click(rowLink(page));
    await expect(
      main(page).getByText(
        new RegExp(
          `Riley Nguyen reviewed this on ${monthDay(today)} at \\d{1,2}:\\d{2}\\s[AP]M\\.`,
        ),
      ),
    ).toBeVisible();
    await expect(tick(page, c.chair.name, c.stays.name)).not.toBeChecked();
    await expect(tick(page, c.scribe.name, c.leaves.name)).toBeChecked();
    await expect(tick(page, c.personal.name)).toBeChecked();
    await expect(tick(page, c.hours.name)).not.toBeChecked();

    // Cancel saves nothing.
    await tick(page, c.keeps.name).uncheck();
    await click(
      main(page)
        .getByRole("button", { name: "Cancel" })
        .or(main(page).getByRole("link", { name: "Cancel" })),
    );
    await leave(page);
    await expect(page).not.toHaveURL(/\/start$/);
    await open(page, term.id);
    await expect(tick(page, c.keeps.name)).toBeChecked();
  });

  test("Confirm unticking the whole executive board says the term starts with no officers, and still saves", async ({
    page,
  }) => {
    const term = await addTerm();
    const board = await sql<{ position: string; person: string }>(
      `select p.name as position, x.first_name || ' ' || x.last_name as person
         from position_holders h
         join positions p on p.id = h.position_id and p.deleted_at is null
         join groups g on g.id = p.group_id and g.is_executive_board
         join members x on x.id = h.member_id and x.removed_at is null
        where h.term_id = $1`,
      [FALL],
    );
    await open(page, term.id);
    const warning = main(page).getByText(
      `Nobody on the executive board carries on, so ${term.name} starts with no officers.`,
    );
    await expect(warning).toHaveCount(0);
    for (const held of board) {
      await tick(page, held.position, held.person).uncheck();
    }
    await expect(warning).toBeVisible();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  });

  test("Confirm adding a term that starts later opens its review with a message that it was created", async ({
    page,
  }) => {
    const starts = addDays(await fallEnds(), 30);
    const name = `Term ${tag()}`;
    made.names.push(name);
    await page.goto(`${TERMS}/new`);
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("First day").fill(starts);
    await page.getByLabel("Last day").fill(addDays(starts, 60));
    await click(page.getByRole("button", { name: "Create term" }));

    await expect(page).toHaveURL(/\/settings\/chapter\/terms\/[^/]+\/start$/);
    made.terms.push(page.url().split("/").at(-2)!);
    await expect(page.getByText(`Created ${name}.`)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: `What carries over to ${name}` }),
    ).toBeVisible();
  });

  test("Confirm a part an officer can't change shows what carries over without ticks, and says who chooses it", async ({
    context,
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    await officer(
      context,
      "change-chapter-settings",
      "manage-groups-and-positions",
    );
    await open(page, term.id);
    const m = main(page);
    await expect(tick(page, c.chair.name, c.stays.name)).toBeEnabled();
    await expect(tick(page, c.keeps.name)).toHaveCount(0);
    await expect(tick(page, c.hours.name)).toHaveCount(0);
    await expect(m.getByText(c.keeps.name)).toBeVisible();
    await expect(m.getByText(c.hours.name)).toBeVisible();
    await expect(
      m.getByText("People who can change permissions choose these."),
    ).toBeVisible();
    await expect(
      m.getByText("People who can set requirements choose these."),
    ).toBeVisible();
    await expect(
      m.getByText("People who can manage groups and positions choose these."),
    ).toHaveCount(0);
    await expect(m.getByLabel("Carries over").first()).toBeAttached();
    await expect(m.getByLabel("Doesn't carry over").first()).toBeAttached();

    await tick(page, c.chair.name, c.stays.name).uncheck();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    await open(page, term.id);
    await expect(tick(page, c.chair.name, c.stays.name)).not.toBeChecked();
  });

  test("Confirm requirements that moved when the term was made current early can't be changed, and the page says so", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    await sql(
      "insert into requirement_terms (requirement_id, term_id) values ($1, $2)",
      [c.hours.id, term.id],
    );
    // Once they've moved, the page lists only what was decided then.
    await sql(
      "insert into term_start_choices (term_id, requirement_id, carry) values ($1, $2, true)",
      [term.id, c.hours.id],
    );
    await sql(
      `update term_starts set requirements_carried_at = now(),
         requirements_carried_by_member_id =
           (select id from members where email = $2)
       where term_id = $1`,
      [term.id, SEEDED.exec],
    );
    await open(page, term.id);
    const m = main(page);
    await expect(tick(page, c.hours.name)).toHaveCount(0);
    await expect(tick(page, c.keeps.name)).toBeChecked();
    await expect(
      m.getByText(
        `These carried over on ${monthDay(today)}, when Avery Lin made ${term.name} current.`,
        { exact: false },
      ),
    ).toBeVisible();
    await expect(
      m.getByRole("link", { name: "Manage requirements" }),
    ).toBeVisible();
    await expect(
      m.getByText(
        new RegExp(
          `HQ carries the rest over from ${FROM} just before ${escape(term.name)} starts on .*Nothing else changes until then\\.`,
        ),
      ),
    ).toBeVisible();
    // One added to last term since they moved isn't coming, so isn't listed.
    const late = await one<{ id: string; name: string }>(
      "insert into requirements (name, color, kind) values ($1, 'blue', 'hours') returning id, name",
      [`Late ${tag()}`],
    );
    made.requirements.push(late.id);
    await sql(
      "insert into requirement_terms (requirement_id, term_id) values ($1, $2)",
      [late.id, FALL],
    );
    await page.reload();
    await expect(m.getByText(c.hours.name)).toBeVisible();
    await expect(m.getByText(late.name)).toHaveCount(0);

    await click(save(page));
    await expect(
      page.getByText(`Saved. The rest starts on ${monthDay(term.startsOn)}.`),
    ).toBeVisible();
    await startNow(term.id);
    await open(page, term.id);
    await expect(m.getByText(c.hours.name)).toBeVisible();
    await expect(m.getByText(late.name)).toHaveCount(0);
  });

  test("Confirm when someone else saved first, nothing is saved, the ticks stay, and 'Load the latest' shows theirs", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    await open(page, term.id);
    await tick(page, c.hours.name).uncheck();

    await sql(
      `update term_starts set reviewed_at = now(), reviewed_by_member_id =
         (select id from members where email = $2),
         reviewed_from_term_id = coalesce(from_term_id, $3) where term_id = $1`,
      [term.id, SEEDED.exec, FALL],
    );
    await sql(
      "insert into term_start_choices (term_id, position_id, member_id, carry) values ($1, $2, $3, false)",
      [term.id, c.chair.id, c.stays.id],
    );

    const settled = watchRequests(page);
    // The reply then renews the cookie, and brings the newest page with it.
    await page.context().clearCookies({ name: /session_data/ });
    await click(save(page));
    const refused = main(page).getByText(
      /Avery Lin saved this at \d{1,2}:\d{2}\s[AP]M, after you opened it\. Your choices weren't saved\./,
    );
    const latest = main(page)
      .getByRole("button", { name: "Load the latest" })
      .or(main(page).getByRole("link", { name: "Load the latest" }));
    await expect(refused).toBeVisible();
    // All of it is still there once the page has stopped loading.
    await settled();
    await expect(refused).toBeVisible();
    await expect(latest).toBeVisible();
    await expect(tick(page, c.hours.name)).not.toBeChecked();
    await expect(tick(page, c.chair.name, c.stays.name)).toBeChecked();
    expect(
      await sql(
        "select id from term_start_choices where term_id = $1 and requirement_id = $2",
        [term.id, c.hours.id],
      ),
    ).toEqual([]);

    await click(latest);
    await expect(tick(page, c.chair.name, c.stays.name)).not.toBeChecked();
    await expect(tick(page, c.hours.name)).toBeChecked();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  });

  test("Confirm a term that started while its page was open can't be saved, and leads to what carried over", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    await open(page, term.id);
    await startNow(term.id);

    await tick(page, c.chair.name, c.stays.name).uncheck();
    const settled = watchRequests(page);
    await click(save(page));
    const m = main(page);
    const started = m.getByText(
      `${term.name} has started, so this can't change anymore.`,
    );
    const carried = m
      .getByRole("button", { name: "See what carried over" })
      .or(m.getByRole("link", { name: "See what carried over" }));
    await expect(started).toBeVisible();
    // All of it is still there once the page has stopped loading.
    await settled();
    await expect(started).toBeVisible();
    await expect(carried).toBeVisible();
    await expect(save(page)).toHaveCount(0);
    await expect(m.getByRole("checkbox")).toHaveCount(0);
    await expect(m.getByText(/Nothing changes until then/)).toHaveCount(0);
    await click(carried);
    await expect(
      page.getByRole("heading", { name: `What carried over to ${term.name}` }),
    ).toBeVisible();
  });

  /** Presses Save choices from the far end of the form. */
  async function saveFromTheBottom(page: Page) {
    await main(page)
      .getByText(/Dues, fees, budgets/)
      .scrollIntoViewIfNeeded();
    await click(save(page));
  }

  /** The message that says why nothing was saved is where they're looking. */
  async function expectBroughtToWhy(page: Page, words: RegExp | string) {
    const why = main(page).getByRole("alert").filter({ hasText: words });
    await expect(why).toBeFocused();
    await expect(why).toBeInViewport();
  }

  test("Confirm on a phone, saving from the bottom after someone else saved brings the reason into view with focus", async ({
    page,
  }) => {
    test.skip(
      !isPhone(page),
      "Only a phone's screen is this far from the top.",
    );
    await chapter();
    const term = await addTerm();
    await open(page, term.id);
    await sql(
      `update term_starts set reviewed_at = now(), reviewed_by_member_id =
         (select id from members where email = $2),
         reviewed_from_term_id = coalesce(from_term_id, $3) where term_id = $1`,
      [term.id, SEEDED.exec, FALL],
    );
    // The reply then renews the cookie, and brings the newest page with it.
    await page.context().clearCookies({ name: /session_data/ });
    await saveFromTheBottom(page);

    await expectBroughtToWhy(page, "after you opened it");
  });

  test("Confirm on a phone, saving from the bottom after the term started brings the reason into view with focus", async ({
    page,
  }) => {
    test.skip(
      !isPhone(page),
      "Only a phone's screen is this far from the top.",
    );
    await chapter();
    const term = await addTerm();
    await open(page, term.id);
    await startNow(term.id);
    await saveFromTheBottom(page);

    await expectBroughtToWhy(
      page,
      `${term.name} has started, so this can't change anymore.`,
    );
  });

  test("Confirm on a phone, saving from the bottom a choice that now takes changing permissions brings the reason into view with focus", async ({
    context,
    page,
  }) => {
    test.skip(
      !isPhone(page),
      "Only a phone's screen is this far from the top.",
    );
    const c = await chapter();
    const term = await addTerm();
    await officer(
      context,
      "change-chapter-settings",
      "manage-groups-and-positions",
    );
    await open(page, term.id);
    await tick(page, c.chair.name, c.stays.name).uncheck();
    // The position now lets whoever holds it change permissions.
    await role(`Gives ${tag()}`, ["change-permissions"], "group_id", c.groupId);
    await saveFromTheBottom(page);

    await expectBroughtToWhy(page, /change permissions/);
    await expect(tick(page, c.chair.name, c.stays.name)).not.toBeChecked();
  });

  test("Confirm a term with another one still to start before it has nothing to list yet", async ({
    page,
  }) => {
    const first = await addTerm();
    const second = await addTerm({ startsOn: addDays(first.startsOn, 100) });
    await page.goto(reviewPath(second.id));
    const m = main(page);
    await expect(m.getByText(`${first.name} starts first`)).toBeVisible();
    await expect(
      m.getByText(
        `What carries over to ${second.name} shows here once ${first.name} has started, on ${monthDay(first.startsOn)}.`,
      ),
    ).toBeVisible();
    await expect(m.getByRole("checkbox")).toHaveCount(0);
    await expect(save(page)).toHaveCount(0);
  });

  test("Confirm once a reviewed term starts, the page is a record of what carried over and what was left out, with what's left to do", async ({
    page,
  }, testInfo) => {
    const c = await chapter();
    const term = await addTerm();
    await open(page, term.id);
    await tick(page, c.chair.name, c.stays.name).uncheck();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    await startNow(term.id);

    await open(page, term.id);
    const m = main(page);
    await expect(
      page.getByRole("heading", { name: `What carried over to ${term.name}` }),
    ).toBeVisible();
    await expect(
      m.getByText(
        new RegExp(
          `HQ started it on \\w{3}, ${monthDay(today)} at .*, with the choices Riley Nguyen saved on ${monthDay(today)}\\.`,
        ),
      ),
    ).toBeVisible();
    await expect(m.getByText(/Nobody reviewed this/)).toHaveCount(0);
    await expect(m.getByRole("checkbox")).toHaveCount(0);
    await expect(save(page)).toHaveCount(0);
    await expect(m.getByText("Left to do", { exact: true })).toBeVisible();
    await expect(
      m.getByRole("link", { name: /Graduate members/ }),
    ).toContainText(/\d+ (Potential New Member|PNMs)|Done/);
    await expect(
      m.getByRole("link", { name: /Assign positions/ }).first(),
    ).toContainText(/\d+ (has|have) nobody/);
    if (switchOn("dues")) {
      await expect(m.getByRole("link", { name: /Set dues/ })).toContainText(
        `Not set for ${term.name}`,
      );
    }
    await expect(
      m.getByText("Left out", { exact: true }).first(),
    ).toBeVisible();
    await expect(m.getByText(c.chair.name).first()).toBeVisible();
    await expect(m.getByText(c.keeps.name)).toBeVisible();
    await expect(m.getByText(c.hours.name)).toBeVisible();
    await expect(m.getByText(c.nostatus.name)).toBeVisible();
    await expect(
      m.getByRole("link", { name: "Set status" }).first(),
    ).toBeVisible();
    await shot(page, testInfo, "term-record");

    await page.goto(`${TERMS}/${term.id}`);
    await expect(rowLink(page)).toContainText(`Started ${monthDay(today)}`);
  });

  test("Confirm a role already given to the same holder for the new term has no tick, and says it's already given", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    await sql(
      `insert into grants (role_id, term_id, group_id)
         select role_id, $2, group_id from grants where id = $1`,
      [c.keeps.grantId, term.id],
    );
    const group = await one<{ name: string }>(
      "select name from groups where id = $1",
      [c.groupId],
    );
    await open(page, term.id);
    await expect(tick(page, c.keeps.name)).toHaveCount(0);
    await expect(
      main(page).getByText(
        `Group: ${group.name}, already given for ${term.name}`,
      ),
    ).toBeVisible();
    await expect(tick(page, c.personal.name)).toBeVisible();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  });

  test("Confirm the record lists only what was decided when the term started, with the statuses counted then", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    const replaced = await member("Replaced", seedAccountTypes.active.id);
    const incoming = await member("Incoming", seedAccountTypes.active.id);
    const led = await position(c.groupId, `Led ${tag()}`, replaced.id);
    const going = await member("Going", seedAccountTypes.active.id);
    const theirs = await role(
      `Theirs ${tag()}`,
      ["view-reports"],
      "member_id",
      going.id,
    );
    await open(page, term.id);
    await tick(page, theirs.name).check();
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));

    // Before the start: someone with a ticked role and an unticked holder
    // leave the chapter, and someone else is named for a ticked holder's
    // position.
    await sql("update members set removed_at = now() where id = any($1)", [
      [going.id, c.leaves.id],
    ]);
    await hold(led.id, incoming.id, term.id);
    await startNow(term.id);

    await open(page, term.id);
    const m = main(page);
    await expect(m.getByText(c.chair.name).first()).toBeVisible();
    await expect(m.getByText(theirs.name)).toHaveCount(0);
    await expect(m.getByText(replaced.name)).toHaveCount(0);
    await expect(m.getByText(c.leaves.name)).toHaveCount(0);

    const counted = m.getByText(/^\d+ members?$/);
    const atStart = await counted.innerText();
    await sql(
      "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
      [c.nostatus.id, term.id, seedAccountTypes.active.id],
    );
    await page.reload();
    await expect(counted).toHaveText(atStart);
  });

  test("Confirm the record of a term nobody reviewed warns that last term's officers carried on, and says what started it", async ({
    page,
  }) => {
    await chapter();
    const term = await addTerm();
    await startNow(term.id);

    await open(page, term.id);
    const m = main(page);
    await expect(
      m.getByText("Nobody reviewed this, so last term's officers carried on."),
    ).toBeVisible();
    await expect(
      m.getByText("Someone who should have left may still have a position."),
    ).toBeVisible();
    await expect(
      m.getByText(new RegExp(`HQ started it on \\w{3}, ${monthDay(today)} at`)),
    ).toBeVisible();
    await expect(m.getByText(/with the choices/)).toHaveCount(0);

    for (const [because, words] of [
      ["made-current", "made it the current term"],
      ["created", "created it"],
      ["dates-changed", "changed its dates"],
    ]) {
      await sql(
        `update term_starts set carried_because = $2, carried_by_member_id =
           (select id from members where email = $3) where term_id = $1`,
        [term.id, because, SEEDED.exec],
      );
      await page.reload();
      await expect(
        m.getByText(
          new RegExp(
            `It started when Avery Lin ${words}, on \\w{3}, ${monthDay(today)} at \\d{1,2}:\\d{2}\\s[AP]M\\.`,
          ),
        ),
      ).toBeVisible();
    }
  });

  const leftAlone = [
    {
      name: "one already under way when HQ began starting terms",
      because: "under-way",
      running: true,
      words: (t: string) =>
        `Nothing carried over to ${t}, because it was already under way when HQ began doing this. Set up what's missing here.`,
    },
    {
      name: "one still ahead that was unticked",
      because: "chosen",
      running: false,
      words: (t: string) =>
        `Nothing carries over to ${t}. That was chosen when HQ began doing this. Set up what's missing here, before it starts on `,
    },
    {
      name: "one that was unticked and has started",
      because: "chosen",
      running: true,
      words: (t: string) =>
        `Nothing carried over to ${t}. That was chosen when HQ began doing this. Set up what's missing here.`,
    },
    {
      name: "one that began while the switch was off",
      because: "began-while-off",
      running: true,
      words: (t: string) =>
        `Nothing carried over to ${t}, because HQ wasn't starting terms by itself when it began. Set up what's missing here.`,
    },
  ] as const;

  for (const reason of leftAlone) {
    test(`Confirm a term HQ leaves alone, ${reason.name}, says why and lists what to set up`, async ({
      page,
    }) => {
      if (reason.running) await endFall();
      const term = await addTerm({
        leftAlone: reason.because,
        ...(reason.running && { startsOn: today }),
      });
      const carried = reason.running ? "carried" : "carries";

      await open(page, term.id);
      const m = main(page);
      await expect(
        page.getByRole("heading", {
          name: `What ${carried} over to ${term.name}`,
        }),
      ).toBeVisible();
      await expect(
        m.getByText(reason.words(term.name), { exact: false }),
      ).toBeVisible();
      await expect(m.getByText("Set it up", { exact: true })).toBeVisible();
      const rows: [string, string | RegExp, boolean][] = [
        ["Assign positions", /\d+ of \d+ filled|Done/, true],
        ["Give roles", `None for ${term.name}`, true],
        ["Set requirements", `None for ${term.name}`, true],
        ["Set statuses", /\d+ members? (has|have) none|Done/, true],
        ["Set dues", /./, switchOn("dues")],
        ["Set budgets", /./, switchOn("ledger")],
      ];
      for (const [label, stands, shown] of rows) {
        if (!shown) continue;
        await expect(
          m.getByRole("link", { name: new RegExp(label) }),
          label,
        ).toContainText(stands);
      }
      await expect(save(page)).toHaveCount(0);
      await expect(m.getByRole("checkbox")).toHaveCount(0);

      await page.goto(`${TERMS}/${term.id}`);
      await expect(
        main(page).getByRole("link", {
          name: new RegExp(`Nothing ${carried} over`),
        }),
      ).toBeVisible();
      await expect(main(page).getByText("Not reviewed yet")).toHaveCount(0);
      await page.goto(TERMS);
      await expect(listRow(page, term.name)).not.toContainText(/reviewed/i);
    });
  }

  test("Confirm a term that was over before this, and the chapter's first term, have no row for it", async ({
    page,
  }) => {
    await page.goto(`${TERMS}/${seedTerms.spring2026.id}`);
    await expect(page.getByLabel("First day")).toBeVisible();
    await expect(rowLink(page)).toHaveCount(0);
    await page.goto(TERMS);
    await expect(listRow(page, seedTerms.spring2026.name)).not.toContainText(
      /reviewed/i,
    );
  });

  test("Confirm someone who can only change term dates sees nothing about the review and can't open it", async ({
    context,
    page,
  }) => {
    const term = await addTerm();
    await officer(context, "change-term-dates");
    await page.goto(TERMS);
    await expect(listRow(page, term.name)).toBeVisible();
    await expect(listRow(page, term.name)).not.toContainText(/reviewed/i);
    await page.goto(`${TERMS}/${term.id}`);
    await expect(rowLink(page)).toHaveCount(0);
    await expectNoAccess(page, reviewPath(term.id));
  });

  test("Confirm officers and members without Change chapter settings can't open the review", async ({
    context,
    page,
  }) => {
    const term = await addTerm();
    for (const email of [SEEDED.exec, SEEDED.plain]) {
      await context.clearCookies();
      await signIn(context, email);
      await expectNoAccess(page, reviewPath(term.id));
    }
  });

  test("Confirm the review and the record pass the accessibility check, light and dark", async ({
    page,
  }) => {
    await chapter();
    const term = await addTerm();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await open(page, term.id);
      await expect(save(page)).toBeVisible();
      await checkAccessibility(page);
    }
    await startNow(term.id);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await open(page, term.id);
      await expect(
        main(page).getByText("Left to do", { exact: true }),
      ).toBeVisible();
      await checkAccessibility(page);
    }
  });
});

test("Confirm with Start a new term switched off there's no review page and no way to it", async ({
  context,
  page,
}) => {
  test.skip(
    switchOn("start-a-term"),
    "Only when the run leaves Start a new term off.",
  );
  await signIn(context, SEEDED.admin);
  await page.goto(reviewPath(SPRING));
  // The page has begun to arrive before it finds there's nothing to show, so
  // the answer is a 200 that says it's gone.
  await expect(page.getByRole("heading", { name: GONE_HEADING })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /What carr(ies|ied) over/ }),
  ).toHaveCount(0);
  await expect(save(page)).toHaveCount(0);
  await expect(main(page).getByRole("checkbox")).toHaveCount(0);
  await page.goto(`${TERMS}/${SPRING}`);
  await expect(page.getByLabel("First day")).toBeVisible();
  await expect(rowLink(page)).toHaveCount(0);
});

const FALL_NAME = FROM;

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));
const action = (scope: ReturnType<typeof main>, name: string) =>
  scope.getByRole("button", { name }).or(scope.getByRole("link", { name }));

/** Ends Fall 2026 that many days from today. */
const fallEndsIn = (days: number) =>
  sql("update terms set ends_on = $2 where id = $1", [
    FALL,
    addDays(today, days),
  ]);

/** Makes Fall 2026 the last term there is, moving any later one to the past. */
async function fallIsLast() {
  const later = await sql<{ id: string; from: string; to: string }>(
    `select id, starts_on::text as "from", ends_on::text as "to" from terms
      where starts_on > (select starts_on from terms where id = $1)`,
    [FALL],
  );
  for (const [i, term] of later.entries()) {
    if (term.id !== SPRING) days.push(term);
    await sql("update terms set starts_on = $2, ends_on = $3 where id = $1", [
      term.id,
      `${1900 + i}-01-10`,
      `${1900 + i}-05-10`,
    ]);
  }
}

const reviewed = (termId: string) =>
  sql(
    `update term_starts set reviewed_at = now(), reviewed_by_member_id =
       (select id from members where email = $2), reviewed_from_term_id = $3
     where term_id = $1`,
    [termId, SEEDED.admin, FALL],
  );

async function idsNamed(name: string) {
  const rows = await sql("select id from terms where name = $1", [name]);
  return rows.map((r) => r.id);
}

/** Fills the New term form and presses "Create term". */
async function submitTerm(page: Page, name: string, startsOn: string) {
  made.names.push(name);
  await page.goto(`${TERMS}/new`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("First day").fill(startsOn);
  await page.getByLabel("Last day").fill(addDays(startsOn, 60));
  await click(page.getByRole("button", { name: "Create term" }));
}

/** Ticks "This is the current term" and saves, to get the question. */
async function askToMakeCurrent(
  page: Page,
  term: { id: string; name: string },
) {
  await page.goto(`${TERMS}/${term.id}`);
  await page
    .getByRole("checkbox", { name: "This is the current term" })
    .check();
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    dialog(page).getByText(`Make ${term.name} the current term?`),
  ).toBeVisible();
  return dialog(page);
}

const UNREVIEWED = "Nobody has reviewed what carries over.";

test.describe("What officers are told about a new term", () => {
  test.skip(
    !switchOn("start-a-term"),
    "Start a new term is switched off in this run.",
  );

  test.beforeEach(async ({ context }) => {
    await signIn(context, SEEDED.admin);
  });

  test("Confirm Terms warns within 14 days of a term nobody has reviewed, and stops once it's reviewed", async ({
    page,
  }, testInfo) => {
    await fallEndsIn(3);
    const term = await addTerm({ startsOn: addDays(today, 20) });
    const warning = main(page).getByText(
      new RegExp(
        `${escape(term.name)} starts on \\w{3}, \\w{3} \\d+, and nobody has reviewed what carries over\\.`,
      ),
    );
    await page.goto(TERMS);
    await expect(listRow(page, term.name)).toBeVisible();
    await expect(warning).toHaveCount(0);

    await sql("update terms set starts_on = $2 where id = $1", [
      term.id,
      addDays(today, 14),
    ]);
    await page.reload();
    await expect(warning).toBeVisible();
    await shot(page, testInfo, "terms-review-warning");
    await click(action(main(page), "Review it"));
    await expect(page).toHaveURL(new RegExp(`${reviewPath(term.id)}$`));
    await click(save(page));
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    await expect(listRow(page, term.name)).toBeVisible();
    await expect(warning).toHaveCount(0);
  });

  test("Confirm Terms says nothing about reviewing a term HQ leaves alone", async ({
    page,
  }) => {
    await fallEndsIn(3);
    const term = await addTerm({
      startsOn: addDays(today, 10),
      leftAlone: "chosen",
    });
    await page.goto(TERMS);
    await expect(listRow(page, term.name)).toBeVisible();
    await expect(main(page).getByText(/nobody has reviewed/i)).toHaveCount(0);
  });

  test("Confirm from 30 days before the last term ends, Terms says nothing comes after it, and says so once it has ended", async ({
    page,
  }) => {
    await fallIsLast();
    await fallEndsIn(40);
    const m = main(page);
    const gap = m.getByText(/there's no term after it/);
    await page.goto(TERMS);
    await expect(listRow(page, FALL_NAME)).toBeVisible();
    await expect(gap).toHaveCount(0);

    await fallEndsIn(30);
    await page.reload();
    await expect(
      m.getByText(
        new RegExp(
          `${FALL_NAME} ends on \\w{3}, ${monthDay(addDays(today, 30))}, and there's no term after it\\. Only admins have their permissions until the next one starts\\.`,
        ),
      ),
    ).toBeVisible();
    await click(
      m
        .getByText(/there's no term after it/)
        .locator("xpath=ancestor::*[.//a or .//button][1]")
        .getByText("New term"),
    );
    await expect(page).toHaveURL(new RegExp(`${TERMS}/new$`));

    await fallEndsIn(-1);
    await page.goto(TERMS);
    await expect(
      m.getByText(
        new RegExp(
          `${FALL_NAME} ended on \\w{3}, ${monthDay(addDays(today, -1))}, and there's no term after it\\. Only admins have their permissions\\.`,
        ),
      ),
    ).toBeVisible();
  });

  test("Confirm making a term current while another runs says the ticked requirements come now, and that nobody has reviewed it", async ({
    page,
  }) => {
    const term = await addTerm();
    const words = `The ones ticked in What carries over come with it. Everything else follows the dates, so it switches on ${monthDay(term.startsOn)}.`;
    let ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(words, { exact: false })).toBeVisible();
    await expect(ask.getByText(UNREVIEWED)).toBeVisible();
    await expect(
      ask.getByRole("link", { name: "Review it first" }),
    ).toHaveAttribute("href", reviewPath(term.id));
    await click(ask.getByRole("button", { name: "Cancel" }));

    await reviewed(term.id);
    ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(words, { exact: false })).toBeVisible();
    await expect(ask.getByText(UNREVIEWED)).toHaveCount(0);
    await click(ask.getByRole("button", { name: "Cancel" }));

    await sql(
      "update term_starts set left_alone_because = 'chosen' where term_id = $1",
      [term.id],
    );
    ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(/What carries over/)).toHaveCount(0);
    await expect(ask.getByText(UNREVIEWED)).toHaveCount(0);
  });

  test("Confirm making a term current in a break says it starts now, and when officers get their permissions", async ({
    page,
  }) => {
    await endFall();
    const term = await addTerm({ startsOn: addDays(today, 10) });
    const words = `${FALL_NAME} stops being current. ${term.name} starts now, with what's ticked in What carries over. Officers get their permissions on ${monthDay(term.startsOn)}, its first day.`;
    let ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(words, { exact: false })).toBeVisible();
    await expect(ask.getByText(UNREVIEWED)).toBeVisible();
    await expect(
      ask.getByRole("link", { name: "Review it first" }),
    ).toBeVisible();
    await click(ask.getByRole("button", { name: "Cancel" }));

    await reviewed(term.id);
    ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(words, { exact: false })).toBeVisible();
    await expect(ask.getByText(UNREVIEWED)).toHaveCount(0);
  });

  test("Confirm making a term current when no term is current asks before it starts, and Cancel changes nothing", async ({
    page,
  }) => {
    await endFall();
    const term = await addTerm({ startsOn: addDays(today, 10) });
    await sql("update terms set is_current = false where is_current");
    const current = () => sql("select id from terms where is_current");
    const words = `${term.name} starts now, with what's ticked in What carries over. Officers get their permissions on ${monthDay(term.startsOn)}, its first day.`;

    let ask = await askToMakeCurrent(page, term);
    await expect(ask.getByText(words, { exact: false })).toBeVisible();
    await click(ask.getByRole("button", { name: "Cancel" }));
    await expect(ask).toBeHidden();
    expect(await current()).toEqual([]);

    ask = await askToMakeCurrent(page, term);
    await click(ask.getByRole("button", { name: "Make current" }));
    await expect.poll(current).toEqual([{ id: term.id }]);
  });

  test("Confirm adding a term that already includes today asks first, Cancel adds nothing, and agreeing starts it and opens its record", async ({
    page,
  }, testInfo) => {
    // It began yesterday: a first day of today is worded as today.
    await fallEndsIn(-2);
    const yesterday = addDays(today, -1);
    const name = `Term ${tag()}`;
    await submitTerm(page, name, yesterday);
    const ask = dialog(page);
    await expect(ask.getByText(`Start ${name} now?`)).toBeVisible();
    await expect(
      ask.getByText(
        new RegExp(
          `Its first day was (\\w{3}, )?${monthDay(yesterday)}\\. Last term's officers, roles, requirements and statuses carry over as soon as you save\\.`,
        ),
      ),
    ).toBeVisible();
    await shot(page, testInfo, "term-start-now");
    await click(ask.getByRole("button", { name: "Cancel" }));
    await expect(ask).toBeHidden();
    expect(await idsNamed(name)).toEqual([]);

    await click(page.getByRole("button", { name: "Create term" }));
    await click(dialog(page).getByRole("button", { name: "Create and start" }));
    await expect(page).toHaveURL(/\/settings\/chapter\/terms\/[^/]+\/start$/);
    made.terms.push(...(await idsNamed(name)));
    await expect(
      page.getByRole("heading", { name: `What carried over to ${name}` }),
    ).toBeVisible();
  });

  test("Confirm adding a term that's already over asks nothing", async ({
    page,
  }) => {
    const name = `Term ${tag()}`;
    await submitTerm(page, name, "2026-06-01");
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    made.terms.push(...(await idsNamed(name)));
    await expect(listRow(page, name)).toBeVisible();
  });

  for (const hasReview of [false, true]) {
    test(`Confirm moving the dates of a term ${hasReview ? "someone has reviewed" : "nobody has reviewed"} to include today asks before it starts`, async ({
      page,
    }) => {
      await endFall();
      const term = await addTerm({ startsOn: addDays(today, 30) });
      if (hasReview) await reviewed(term.id);
      await page.goto(`${TERMS}/${term.id}`);
      await page.getByLabel("First day").fill(today);
      await click(page.getByRole("button", { name: "Save changes" }));
      const ask = dialog(page);
      await expect(ask.getByText(`Start ${term.name} now?`)).toBeVisible();
      await expect(
        ask.getByText(
          "With these dates it includes today, so what's ticked in What carries over takes effect as soon as you save.",
        ),
      ).toBeVisible();
      await expect(ask.getByText(UNREVIEWED)).toHaveCount(hasReview ? 0 : 1);
      await expect(
        ask.getByRole("link", { name: "Review it first" }),
      ).toHaveCount(hasReview ? 0 : 1);

      await click(ask.getByRole("button", { name: "Cancel" }));
      await expect(ask).toBeHidden();
      expect(
        await sql("select id from terms where id = $1 and starts_on = $2", [
          term.id,
          today,
        ]),
      ).toEqual([]);

      await click(page.getByRole("button", { name: "Save changes" }));
      await click(dialog(page).getByRole("button", { name: "Save and start" }));
      await expect(page).toHaveURL(new RegExp(`${reviewPath(term.id)}$`));
      await expect(
        page.getByRole("heading", {
          name: `What carried over to ${term.name}`,
        }),
      ).toBeVisible();
    });
  }

  test("Confirm a position with nobody named for the new term says who carries on, on its page and in Assign positions", async ({
    page,
  }) => {
    const c = await chapter();
    const term = await addTerm();
    const carriesOn = `${c.stays.name} carries on unless you name someone.`;
    const empty = "Nobody carries on. It starts empty.";
    const open = (positionId: string) =>
      page.goto(`/groups/${c.groupId}/positions/${positionId}`);
    const m = main(page);

    await open(c.chair.id);
    await expect(m.getByText(carriesOn)).toBeVisible();
    await open(c.scribe.id);
    await expect(m.getByText(empty)).toBeVisible();
    await page.goto(`/groups/assign?term=${term.id}`);
    await expect(m.getByText(carriesOn).first()).toBeVisible();
    await expect(m.getByText(empty).first()).toBeVisible();

    // Unticked on the review.
    await sql(
      "insert into term_start_choices (term_id, position_id, member_id, carry) values ($1, $2, $3, false)",
      [term.id, c.chair.id, c.stays.id],
    );
    await reviewed(term.id);
    await open(c.chair.id);
    await expect(m.getByText(empty)).toBeVisible();
    await expect(m.getByText(carriesOn)).toHaveCount(0);

    // A term HQ leaves alone says neither.
    await sql(
      "update term_starts set left_alone_because = 'chosen' where term_id = $1",
      [term.id],
    );
    await open(c.chair.id);
    await expect(
      m.getByText(`No one holds this position in ${term.name}.`),
    ).toBeVisible();
    await expect(m.getByText(/carries on/)).toHaveCount(0);
    await page.goto(`/groups/assign?term=${term.id}`);
    await expect(m.getByText(c.chair.name).first()).toBeVisible();
    await expect(m.getByText(/carries on/)).toHaveCount(0);
  });

  test("Confirm the grants of a term that hasn't started say what's ticked starts with it", async ({
    page,
  }) => {
    const term = await addTerm();
    const grants = `/permissions?tab=grants&term=${term.id}`;
    await page.goto(grants);
    await expect(
      main(page).getByText(
        `No grants in ${term.name} yet. What's ticked in What carries over starts with it.`,
      ),
    ).toBeVisible();

    await sql(
      "update term_starts set left_alone_because = 'chosen' where term_id = $1",
      [term.id],
    );
    await page.reload();
    await expect(
      main(page).getByText(`No grants in ${term.name}.`),
    ).toBeVisible();
    await expect(main(page).getByText(/What carries over/)).toHaveCount(0);
  });

  test("Confirm a Spring 2027 that's deleted and added again opens its review while it's ahead, and asks before starting once its dates include today", async ({
    page,
  }) => {
    const c = await chapter();
    const NAME = "Spring 2027";
    await sql("update terms set name = $2 where id = $1", [
      SPRING,
      "Spring 2027 set aside",
    ]);
    const ahead = addDays(await fallEnds(), 30);
    const addAhead = async () => {
      await submitTerm(page, NAME, ahead);
      await expect(page).toHaveURL(/\/start$/);
      made.terms.push(...(await idsNamed(NAME)));
      await expect(
        page.getByRole("heading", { name: `What carries over to ${NAME}` }),
      ).toBeVisible();
      await expect(tick(page, c.chair.name, c.stays.name)).toBeChecked();
      await expect(tick(page, c.keeps.name)).toBeChecked();
      await expect(tick(page, c.hours.name)).toBeChecked();
    };
    const remove = async () => {
      const [id] = await idsNamed(NAME);
      await page.goto(`${TERMS}/${id}`);
      await click(page.getByRole("button", { name: "Delete term…" }));
      await click(dialog(page).getByRole("button", { name: "Delete term" }));
      await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
      expect(await idsNamed(NAME)).toEqual([]);
    };
    await addAhead();
    await remove();
    await addAhead();
    await remove();

    await endFall();
    await submitTerm(page, NAME, today);
    const ask = dialog(page);
    await expect(ask.getByText(`Start ${NAME} now?`)).toBeVisible();
    expect(await idsNamed(NAME)).toEqual([]);
    await click(ask.getByRole("button", { name: "Cancel" }));
    await expect(ask).toBeHidden();
    expect(await idsNamed(NAME)).toEqual([]);
  });

  test("Confirm 'A new term needs you' is in notification settings for people with Change chapter settings only, on to start", async ({
    context,
    page,
  }) => {
    const box = (channel: string) =>
      page.getByRole("checkbox", {
        name: `A new term needs you, ${channel}`,
        exact: true,
      });
    await officer(context, "change-chapter-settings");
    await page.goto("/settings/notifications");
    await expect(box("Push")).toBeChecked();
    await expect(box("Email")).toBeChecked();

    await officer(context, "change-term-dates");
    await page.goto("/settings/notifications");
    await expect(page.getByRole("checkbox").first()).toBeVisible();
    await expect(box("Email")).toHaveCount(0);
  });
});

test("Confirm with Start a new term switched off, no screen says a term will start or carry over by itself", async ({
  context,
  page,
}) => {
  test.skip(
    switchOn("start-a-term"),
    "Only when the run leaves Start a new term off.",
  );
  await signIn(context, SEEDED.admin);
  const claims = /carr(y|ies) (over|on)|starts by itself|nobody has reviewed/i;
  for (const path of [
    TERMS,
    "/",
    `/groups/assign?term=${SPRING}`,
    `/permissions?tab=grants&term=${SPRING}`,
  ]) {
    await page.goto(path);
    await expect(main(page)).toBeVisible();
    await expect(main(page).getByText(claims), path).toHaveCount(0);
  }
  const ask = await askToMakeCurrent(page, {
    id: SPRING,
    name: seedTerms.spring2027.name,
  });
  await expect(ask.getByText(claims)).toHaveCount(0);
});
