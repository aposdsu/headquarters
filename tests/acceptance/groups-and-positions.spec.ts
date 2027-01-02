import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import {
  seedAccountTypes,
  seedGroups,
  seedTerms,
} from "../../server/db/seed.ts";
import { shortDate } from "../../lib/term-dates.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, test, expect } from "../support/test";
import {
  SEEDED,
  click,
  control,
  expectMenuOrder,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { clickReady } from "./events-calendar-helpers";
import { LAST_TERM, THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { seededTerms } from "./seeded-terms-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";
import {
  addField,
  addMember,
  backToList,
  box,
  details,
  dialog,
  groupRow,
  hold,
  holderIds,
  list,
  newGroup,
  newPosition,
  openGroup,
  openGroupDetails,
  openPosition,
  person,
  positionRow,
  query,
  removeButton,
  sweep,
} from "./groups-page-helpers";

// Groups and positions, one page: the list, the details beside it (in its place
// on tablets and phones), and everything done there. The rules themselves are
// tested in the Vitest files; what needs a moved term date or the chapter's
// terms changed is in groups-and-positions.alone.spec.ts and
// position-page.alone.spec.ts. Who carries on into a term waiting to be started
// is in start-a-term.alone.spec.ts: the seed's next term isn't waiting.
//
// SHARED STATE: each test tags the names it makes and sweeps them away after.
// This term is Fall 2026 and next term Spring 2027 (the seed's).

needsDatabase();

const NOW = "Fall 2026";
const NEXT = "Spring 2027";
const BOARD = seedGroups.executiveBoard;
const NEXT_TERM = seedTerms.spring2027.id;

let t = "";
test.beforeEach(() => {
  t = tag();
});
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await sweep(t);
});

const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");

/** A group of the test's own with these positions. */
async function groupWith(name: string, ...positions: string[]) {
  const id = await newGroup(`${name} ${t}`);
  const ids: string[] = [];
  for (const p of positions) ids.push(await newPosition(id, `${p} ${t}`));
  return {
    id,
    name: `${name} ${t}`,
    ids,
    names: positions.map((p) => `${p} ${t}`),
  };
}

const column = async (table: "positions" | "groups", id: string, col: string) =>
  (await query(`select ${col} as v from ${table} where id = $1`, [id]))[0]?.v;

async function roleFor(
  to: { positionId: string } | { memberId: string },
  permission: string,
) {
  const db = getDb();
  const name = `Role ${t}`;
  const [role] = await db.insert(roles).values({ name }).returning();
  await db.insert(rolePermissions).values({ roleId: role!.id, permission });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, ...to });
  return name;
}

test("Confirm the groups one person has opened aren't open for the next person who loads the list", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const g = await groupWith("Private", "Keeper");
  // Someone else who can see the whole list.
  const second = await person(`Pv${t}`);
  const role = await roleFor(
    { memberId: second.id },
    "manage-groups-and-positions",
  );
  await signIn(context, SEEDED.admin);
  await page.goto(`/groups?position=${g.ids[0]}`);
  await expect(details(page, g.names[0]!)).toBeVisible();

  const other = await browser.newContext({ ...testInfo.project.use });
  try {
    await signIn(other, second.email);
    // What the server sends, before the browser has a say.
    const sent = await (await other.request.get("/groups")).text();
    const row = sent.match(
      new RegExp(`<button[^>]*data-row="${g.id}"[^>]*>`),
    )?.[0];
    expect(row, "the server's list has the group").toBeTruthy();
    expect(row).toContain('aria-expanded="false"');

    const theirs = await other.newPage();
    const errors: string[] = [];
    theirs.on("pageerror", (e) => errors.push(e.message));
    await theirs.goto("/groups");
    await expect(groupRow(theirs, g.name)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(positionRow(theirs, g.names[0]!)).toHaveCount(0);
    await shot(theirs, testInfo, "another-persons-groups-stay-closed");
    expect(errors).toEqual([]);
  } finally {
    await other.close();
    await query("delete from roles where name = $1", [role]);
  }
});

test("Confirm a new group and its new positions show in the list, and no form offers to put a group inside another", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await expect(
    page.getByRole("heading", { name: "Groups and positions" }).first(),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "New group" }));
  const form = dialog(page);
  expect((await form.innerText()).toLowerCase()).not.toMatch(
    /inside|parent|belongs to|part of/,
  );
  const name = `Board ${t}`;
  await form.getByLabel("Name").fill(name);
  await click(form.getByRole("button", { name: "Create" }));
  await expect(form).toBeHidden();
  const [made] = await query<{ id: string }>(
    "select id from groups where name = $1",
    [name],
  );

  const pane = await openGroupDetails(page, made!.id, name);
  for (const position of [`President ${t}`, `Treasurer ${t}`]) {
    await page.goto(`/groups?group=${made!.id}`);
    await click(pane.getByRole("button", { name: "New position" }));
    await dialog(page).getByLabel("Name").fill(position);
    await click(dialog(page).getByRole("button", { name: "Add" }));
    // Its details open.
    await expect(details(page, position)).toBeVisible();
    await expect(page).toHaveURL(/\/groups\?position=/);
  }

  await page.goto("/groups");
  await openGroup(page, name);
  for (const position of [`President ${t}`, `Treasurer ${t}`]) {
    await expect(positionRow(page, position)).toHaveAccessibleName(
      `${position}, Not assigned`,
    );
  }
  await shot(page, testInfo, "new-group-in-the-list");
});

test("Confirm a closed group counts its positions and those not assigned, an open one shows them on its rows, and no banner counts them", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Count", "Lead", "Deputy", "Retired");
  const holder = await person(`Ct${t}`);
  await hold(g.ids[0]!, holder.id, THIS_TERM);
  await query(
    "update positions set disabled_at = now(), deleted_at = now() where id = $1",
    [g.ids[2]],
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");

  await expect(
    list(page).getByRole("heading", { name: NOW, exact: true }),
  ).toBeVisible();
  await expect(groupRow(page, BOARD.name)).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const row = groupRow(page, g.name);
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(row).toContainText("2 positions");
  await expect(row).toContainText("1 not assigned");

  // The pointed-at and the chosen row are darker than the others, and the label
  // on them has to stay readable in both themes. Only beside the details can a
  // row be pointed at or chosen.
  if (!isPhone(page)) {
    const scanBothThemes = async () => {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await checkAccessibility(page);
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    await row.hover();
    await scanBothThemes();

    // Opened and chosen, then closed again, with the pointer elsewhere.
    await click(row);
    await expect(row).toHaveAttribute("aria-current", "true");
    await click(row);
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await page.mouse.move(0, 0);
    await expect(row).toContainText("1 not assigned");
    await scanBothThemes();
  }

  await openGroup(page, g.name);
  await expect(row).not.toContainText("positions");
  await expect(row).not.toContainText("not assigned");
  await expect(positionRow(page, g.names[0]!)).toHaveAccessibleName(
    `${g.names[0]}, ${holder.name}`,
  );
  await expect(positionRow(page, g.names[1]!)).toHaveAccessibleName(
    `${g.names[1]}, Not assigned`,
  );
  // The disabled one is out of the rows, behind the group's last row.
  await expect(positionRow(page, g.names[2]!)).toHaveCount(0);
  await click(
    list(page)
      .getByRole("button", { name: /^1 disabled/ })
      .first(),
  );
  await expect(list(page).getByText(g.names[2]!)).toBeVisible();

  const m = main(page);
  await expect(m.getByText(/\d+ of \d+ (assigned|filled)/)).toHaveCount(0);
  await expect(
    m.getByText(/nobody this term|positions? not assigned/i),
  ).toHaveCount(0);
  await expect(m.getByRole("link", { name: /Fill them|^Assign/ })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "list-open-group");
});

/**
 * The list's rows drawn as the open one: tinted, or with the 3px bar beside
 * them.
 */
const markedRows = (page: import("@playwright/test").Page) =>
  list(page)
    .getByRole("button")
    .evaluateAll((rows) => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.backgroundColor = "var(--accent-muted)";
      const tint = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return rows
        .filter((row) => {
          const bar = getComputedStyle(row, "::before");
          return (
            getComputedStyle(row).backgroundColor === tint ||
            (bar.content !== "none" && bar.width === "3px")
          );
        })
        .map((row) => row.textContent);
    });

test("Confirm choosing a position shows its details and address, a reload and Back keep their place, and on a phone they take the list's place with a way back and the list marks no row as open", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Choose", "Scribe");
  const [name] = g.names;
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  if (isPhone(page)) {
    // No details show beside the list, so no row is the open one, the
    // position a desktop shows by default included.
    await click(list(page).getByRole("button", { name: "Expand all" }));
    await expect(positionRow(page, name!)).toBeVisible();
    await expect
      .configure({ soft: true })
      .poll(() => markedRows(page))
      .toEqual([]);
    // Nor is any row announced as the current one.
    await expect(list(page).locator("[aria-current]")).toHaveCount(0);
  } else {
    // The first position is chosen, so the second column is never empty.
    await expect(list(page).locator('[aria-current="true"]')).toHaveCount(1);
    await expect.poll(() => markedRows(page)).toHaveLength(1);
  }
  await openGroup(page, g.name);
  await click(positionRow(page, name!));
  const pane = details(page, name!);
  await expect(pane).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/groups\\?position=${g.ids[0]}$`));
  await shot(page, testInfo, "position-details");

  if (isPhone(page)) {
    await expect(list(page)).toBeHidden();
    await expect(pane).toContainText(g.name);
    await click(backToList(page));
    await expect(groupRow(page, g.name)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(positionRow(page, name!)).toBeFocused();
    await expect
      .configure({ soft: true })
      .poll(() => markedRows(page))
      .toEqual([]);
    await openPosition(page, g.ids[0]!, name!);
  } else {
    await expect(positionRow(page, name!)).toHaveAttribute(
      "aria-current",
      "true",
    );
    const [left, right] = [
      await list(page).boundingBox(),
      await pane.boundingBox(),
    ];
    expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  }

  await page.reload();
  await expect(pane).toBeVisible();
  await page.goto("/groups");
  await openGroup(page, g.name);
  // On a desktop, pressing a group also chooses it, so Back returns to it; a
  // phone only opens it.
  const before = new RegExp(
    isPhone(page) ? "/groups$" : `/groups\\?group=${g.id}$`,
  );
  await expect(page).toHaveURL(before);
  await click(positionRow(page, name!));
  await expect(pane).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(before);
  await expect(list(page)).toBeVisible();
});

test("Confirm on a tablet the details take the list's place, with Groups and positions as the way back", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Sets its own width");
  await page.setViewportSize({ width: 768, height: 1024 });
  const g = await groupWith("Tablet", "Usher");
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await openGroup(page, g.name);
  await click(positionRow(page, g.names[0]!));
  await expect(details(page, g.names[0]!)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await click(backToList(page));
  await expect(positionRow(page, g.names[0]!)).toBeVisible();
});

test("Confirm choosing a position nobody holds puts the cursor in Add member on a desktop, and never on a phone", async ({
  context,
  page,
}) => {
  const g = await groupWith("Cursor", "Porter");
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await openGroup(page, g.name);
  await click(positionRow(page, g.names[0]!));
  const field = addField(details(page, g.names[0]!), NOW);
  await expect(field).toBeVisible();
  if (isPhone(page)) await expect(field).not.toBeFocused();
  else await expect(field).toBeFocused();
});

test("Confirm on a phone opening a position's or a group's details moves focus to their title", async ({
  context,
  page,
}) => {
  test.skip(
    !isPhone(page),
    "On a phone the details take the list's place, so focus has to follow",
  );
  const g = await groupWith("Title", "Herald");
  const [name] = g.names;
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await openGroup(page, g.name);
  await click(positionRow(page, name!));
  await expect(
    details(page, name!).getByRole("heading", { level: 2, name: name! }),
  ).toBeFocused();

  await click(backToList(page));
  await openGroup(page, g.name);
  // Other groups may be open, the executive board always, each with its own.
  await click(
    list(page)
      .getByRole("listitem")
      .filter({ has: page.locator(`[data-row="${g.id}"]`) })
      .getByRole("button", { name: "Group details" }),
  );
  await expect(
    details(page, g.name).getByRole("heading", { level: 2, name: g.name }),
  ).toBeFocused();
});

test("Confirm a group's address opens its details, saying only what the list doesn't, and the executive board and Testers have no Led by or Delete group", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Plain", "Helper");
  const [testers] = await query<{ id: string; name: string }>(
    "select id, name from groups where is_testers and deleted_at is null",
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await openGroup(page, g.name);
  if (isPhone(page)) {
    await click(
      list(page)
        .getByRole("button", { name: "Group details" })
        .or(list(page).getByRole("link", { name: "Group details" }))
        .last(),
    );
  }
  // On a desktop, the click that opened the group chose it too.
  const pane = details(page, g.name);
  await expect(pane).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/groups\\?group=${g.id}$`));
  await expect(box(pane, "Led by")).toContainText("Not assigned");
  await expect(
    pane.getByRole("button", { name: "Delete group" }),
  ).toBeVisible();
  await expect(pane.getByText(/Created by/)).toHaveCount(0);
  if (!isPhone(page)) {
    await click(groupRow(page, g.name));
    await expect(groupRow(page, g.name)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  }

  for (const [group, says] of [
    [BOARD, "Holders are officers."],
    [testers!, "Holders can use features in testing."],
  ] as const) {
    const shown = await openGroupDetails(page, group.id, group.name);
    await expect(shown.getByText(says)).toBeVisible();
    await expect(box(shown, "Led by")).toHaveCount(0);
    await expect(
      shown.getByRole("button", { name: "Delete group" }),
    ).toHaveCount(0);
    await expect(
      shown.getByRole("button", { name: "New position" }),
    ).toBeVisible();
  }
  await shot(page, testInfo, "group-details");
});

test("Confirm the old group, position and Assign positions addresses open the same place on Groups and positions", async ({
  context,
  page,
}) => {
  const g = await groupWith("Old", "Clerk", "Gone");
  await query(
    "update positions set disabled_at = now(), deleted_at = now() where id = $1",
    [g.ids[1]],
  );
  await signIn(context, SEEDED.admin);
  const opens = async (from: string, to: RegExp) => {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  };
  await opens(`/groups/${g.id}`, new RegExp(`/groups\\?group=${g.id}$`));
  await expect(details(page, g.name)).toBeVisible();
  for (const [i, id] of g.ids.entries()) {
    // The group in the old address doesn't have to be the position's own now.
    await opens(
      `/groups/${BOARD.id}/positions/${id}`,
      new RegExp(`/groups\\?position=${id}$`),
    );
    await expect(details(page, g.names[i]!)).toBeVisible();
  }
  await opens("/groups/assign", /\/groups$/);
  await opens(`/groups/assign?term=${LAST_TERM}`, /\/groups(\?(?!term=).*)?$/);
  await expect(list(page).getByRole("heading", { name: NOW })).toBeVisible();

  await page.goto(`/groups/assign?term=${NEXT_TERM}`);
  await expect(page).not.toHaveURL(/\/groups\/assign/);
  if (!isPhone(page)) {
    await expect(list(page).getByRole("heading", { name: NEXT })).toBeVisible();
    await expect(
      list(page).getByRole("button", { name: "Done" }),
    ).toBeVisible();
  }

  await query("update groups set deleted_at = now() where id = $1", [g.id]);
  await opens(`/groups/${g.id}`, /\/groups/);
  await expect(list(page)).toBeVisible();
});

test("Confirm adding and removing someone on a position saves at once, with Undo putting back a removal as it was", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Add", "Historian");
  const [name] = g.names;
  const id = g.ids[0]!;
  const [a, b] = [await person(`Aa${t}`), await person(`Bb${t}`)];
  const none = await person(`Na${t}`, false);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name!);
  const holders = box(pane, "Holders");
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);

  await addMember(page, holders, NOW, a.lastName);
  await expect(page.getByText(`Added ${a.name}.`)).toBeVisible();
  await expect(removeButton(holders, a.name)).toBeVisible();
  expect(await holderIds(id, THIS_TERM)).toEqual([a.id]);
  // The field is ready for the next.
  await expect(addField(holders, NOW)).toHaveValue("");
  await addMember(page, holders, NOW, b.lastName);
  await expect.poll(() => holderIds(id, THIS_TERM)).toHaveLength(2);

  await addField(holders, NOW).fill(a.lastName);
  await expect(page.getByText("Already added")).toBeVisible();
  await addField(holders, NOW).fill(`Zzq${t}`);
  await expect(page.getByText("No match")).toBeVisible();
  await addField(holders, NOW).fill(none.lastName);
  await expect(page.getByText(`${none.name} has no account yet`)).toBeVisible();
  await page.keyboard.press("Escape");

  await query(
    "update position_holders set held_from = '2026-10-02' where position_id = $1 and member_id = $2",
    [id, a.id],
  );
  await page.reload();
  await click(removeButton(holders, a.name));
  await expect(page.getByText(`Removed ${a.name}.`)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await holderIds(id, THIS_TERM)).toEqual([b.id]);
  await shot(page, testInfo, "holder-removed");
  await click(page.getByRole("button", { name: "Undo" }));
  await expect.poll(() => holderIds(id, THIS_TERM)).toHaveLength(2);
  const [back] = await query<{ from: string }>(
    "select held_from::text as from from position_holders where position_id = $1 and member_id = $2",
    [id, a.id],
  );
  expect(back!.from).toBe("2026-10-02");
  expect(
    await query(
      "select 1 from ended_position_holdings where position_id = $1",
      [id],
    ),
  ).toEqual([]);
});

test.describe("a save that fails", () => {
  // The service worker would save where the test can't stop it.
  test.use({ serviceWorkers: "block" });

  test("Confirm a failed add says who couldn't be added and leaves the holders as they were", async ({
    context,
    page,
  }) => {
    const g = await groupWith("Fail", "Courier");
    const a = await person(`Fa${t}`);
    await signIn(context, SEEDED.admin);
    const pane = await openPosition(page, g.ids[0]!, g.names[0]!);
    await page.route("**/groups**", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await addMember(page, box(pane, "Holders"), NOW, a.lastName);
    await expect(
      page.getByText(`Couldn't add ${a.name}. Try again.`),
    ).toBeVisible();
    await expect(removeButton(pane, a.name)).toHaveCount(0);
    expect(await holderIds(g.ids[0]!, THIS_TERM)).toEqual([]);
  });
});

test("Confirm removing someone from an executive board position this term asks, and Added in error keeps no record", async ({
  context,
  page,
}, testInfo) => {
  const name = `Envoy ${t}`;
  const id = await newPosition(BOARD.id, name);
  const [a, b] = [await person(`Ea${t}`), await person(`Eb${t}`)];
  await hold(id, a.id, THIS_TERM);
  await hold(id, b.id, THIS_TERM);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name);

  await click(removeButton(pane, a.name));
  const ask = dialog(page);
  await expect(ask).toContainText(`Remove ${a.name} from ${name}?`);
  await expect(ask).toContainText("No longer an officer.");
  await expect(ask).toContainText("No record is kept.");
  await shot(page, testInfo, "remove-officer-asks");
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toBeHidden();
  expect(await holderIds(id, THIS_TERM)).toHaveLength(2);

  for (const [who, mistake] of [
    [a, false],
    [b, true],
  ] as const) {
    await click(removeButton(pane, who.name));
    const box = ask.getByRole("checkbox", { name: /^Added in error/ });
    await expect(box).not.toBeChecked();
    if (mistake) await click(box);
    await click(ask.getByRole("button", { name: "Remove", exact: true }));
    await expect(ask).toBeHidden();
  }
  expect(await holderIds(id, THIS_TERM)).toEqual([]);
  const kept = await query<{ member_id: string }>(
    "select member_id from ended_position_holdings where position_id = $1",
    [id],
  );
  expect(kept.map((k) => k.member_id)).toEqual([a.id]);
});

test("Confirm someone taken off during the term stays listed with the dates, and their record can be deleted", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Kept", "Warden");
  const [name] = g.names;
  const a = await person(`Kp${t}`);
  await query(
    "insert into position_holders (position_id, member_id, term_id, held_from) values ($1, $2, $3, '2026-10-02')",
    [g.ids[0], a.id, THIS_TERM],
  );
  const { timeZone } = await getChapterSettings(getDb());
  const today = chapterToday(timeZone);
  const from = today.startsWith("2026") ? "Oct 2" : "Oct 2, 2026";
  const dates = `${from} to ${shortDate(today)}`;

  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, g.ids[0]!, name!);
  await click(removeButton(pane, a.name));
  await expect(page.getByText(`Removed ${a.name}.`)).toBeVisible();
  await page.reload();
  await expect(pane).toContainText(a.name);
  await expect(pane).toContainText(dates);
  await shot(page, testInfo, "taken-off-holder");
  await page.goto(`/members/${a.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await expect(timeline).toContainText(dates);

  await openPosition(page, g.ids[0]!, name!);
  await click(
    pane.getByRole("button", { name: `Delete the record of ${a.name}` }),
  );
  const ask = dialog(page);
  await expect(ask).toContainText(`Delete the record of ${a.name}?`);
  await click(ask.getByRole("button", { name: "Delete" }));
  await expect(ask).toBeHidden();
  await expect(pane).not.toContainText(dates);
  expect(
    await query(
      "select 1 from ended_position_holdings where position_id = $1",
      [g.ids[0]],
    ),
  ).toEqual([]);
});

test("Confirm Holders lists next term, this term and past terms, and next term's added holder starts the hand-over", async ({
  context,
  page,
}, testInfo) => {
  const { fall2026, spring2027 } = await seededTerms();
  const g = await groupWith("Terms", "Marshal");
  const [now, next, past] = [
    await person(`Tn${t}`),
    await person(`Tx${t}`),
    await person(`Tp${t}`),
  ];
  await hold(g.ids[0]!, now.id, THIS_TERM);
  await hold(g.ids[0]!, past.id, LAST_TERM);
  await signIn(context, SEEDED.admin);
  const holders = box(
    await openPosition(page, g.ids[0]!, g.names[0]!),
    "Holders",
  );

  await expect(holders.getByRole("heading", { name: NEXT })).toBeVisible();
  await expect(holders.getByRole("heading", { name: NOW })).toBeVisible();
  await expect(
    holders.getByText(`From ${monthDay(spring2027.startsOn)}`),
  ).toBeVisible();
  await expect(holders.getByText("Current", { exact: true })).toBeVisible();
  await expect(
    holders.getByText(
      `${monthDay(fall2026.startsOn)} to ${monthDay(fall2026.endsOn)}`,
    ),
  ).toBeVisible();
  await expect(
    holders.getByRole("button", {
      name: new RegExp(`Spring 2026.*${past.name}`),
    }),
  ).toBeVisible();
  // Newest first.
  const top = async (text: string) =>
    (await holders.getByText(text).first().boundingBox())!.y;
  expect(await top(NEXT)).toBeLessThan(await top(NOW));
  expect(await top(NOW)).toBeLessThan(await top("Spring 2026"));
  await expect(holders.getByText("Hand-over")).toHaveCount(0);

  await addMember(page, holders, NEXT, next.lastName);
  await expect.poll(() => holderIds(g.ids[0]!, NEXT_TERM)).toEqual([next.id]);
  if (switchOn("transitions")) {
    await expect(holders.getByText("Hand-over", { exact: true })).toBeVisible();
    await expect(holders.getByText(/^Waiting for /)).toBeVisible();
    await expect(holders.getByRole("link", { name: "Open" })).toBeVisible();
  }
  await shot(page, testInfo, "holders-by-term");
});

test("Confirm a renamed position keeps its old name in past terms and on profiles, unless past terms are changed too", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Names", "Chair", "Other");
  const [old, other] = g.names;
  const past = await person(`Rn${t}`);
  await hold(g.ids[0]!, past.id, LAST_TERM);
  await signIn(context, SEEDED.admin);
  const rename = async (from: string, to: string, spelling: boolean) => {
    await click(details(page, from).getByRole("button", { name: "Rename" }));
    const form = dialog(page);
    await expect(form).toContainText("Past terms keep the old name.");
    await form.getByLabel("Name", { exact: true }).fill(to);
    const also = form.getByRole("checkbox", {
      name: /^Also change past terms/,
    });
    await expect(also).not.toBeChecked();
    if (spelling) await click(also);
    await click(form.getByRole("button", { name: "Save" }));
    return form;
  };

  await openPosition(page, g.ids[0]!, old!);
  const taken = await rename(old!, other!, false);
  await expect(taken).toContainText(/already (has|a position called)/);
  await click(taken.getByRole("button", { name: "Cancel" }));

  const renamed = `Director ${t}`;
  await expect(await rename(old!, renamed, false)).toBeHidden();
  const holders = box(details(page, renamed), "Holders");
  await expect(
    holders.getByText(new RegExp(`${old} · ${g.name}`)),
  ).toBeVisible();
  await shot(page, testInfo, "past-term-old-name");
  await page.goto(`/members/${past.id}`);
  await expect(
    page.getByRole("region", { name: "Timeline", exact: true }),
  ).toContainText(old!);

  // A spelling correction reaches the terms that had the name being replaced.
  await openPosition(page, g.ids[0]!, renamed);
  await expect(await rename(renamed, old!, false)).toBeHidden();
  await expect(await rename(old!, `Chairman ${t}`, true)).toBeHidden();
  await expect
    .poll(
      async () =>
        (
          await query(
            "select name from position_terms where position_id = $1 and term_id = $2",
            [g.ids[0], LAST_TERM],
          )
        )[0]?.name,
    )
    .toBe(`Chairman ${t}`);
});

test("Confirm a past term opens in place, takes someone with no account, and Edit corrects what it was without changing today", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Past", "Herald");
  const [name] = g.names;
  const id = g.ids[0]!;
  const past = await person(`Pa${t}`);
  const old = await person(`Ol${t}`, false);
  await hold(id, past.id, LAST_TERM);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name!);
  const holders = box(pane, "Holders");
  await click(
    holders.getByRole("button", {
      name: new RegExp(`Spring 2026.*${past.name}`),
    }),
  );
  await expect(removeButton(holders, past.name)).toBeVisible();

  await addMember(page, holders, "Spring 2026", old.lastName);
  await expect.poll(() => holderIds(id, LAST_TERM)).toHaveLength(2);
  await click(removeButton(holders, old.name));
  await expect(page.getByText(`Removed ${old.name}.`)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await holderIds(id, LAST_TERM)).toEqual([past.id]);

  await click(control(holders, /^Edit( the name and group in Spring 2026)?$/));
  const form = dialog(page);
  await expect(form).toContainText("Spring 2026");
  await form.getByLabel("Name", { exact: true }).fill(`Crier ${t}`);
  await form.getByLabel("Group", { exact: true }).fill(`Old crew ${t}`);
  await click(form.getByRole("checkbox", { name: "Holders were officers" }));
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toBeHidden();
  await expect(
    holders.getByText(new RegExp(`Crier ${t} · Old crew ${t}, officers`)),
  ).toBeVisible();
  await shot(page, testInfo, "past-term-corrected");
  await click(holders.getByRole("button", { name: "Done" }));
  await expect(removeButton(holders, past.name)).toHaveCount(0);
  expect(await column("positions", id, "name")).toBe(name);
  expect(
    await query(
      "select name, group_name, officers from position_terms where position_id = $1 and term_id = $2",
      [id, LAST_TERM],
    ),
  ).toEqual([
    { name: `Crier ${t}`, group_name: `Old crew ${t}`, officers: true },
  ]);
});

test("Confirm disabling a position asks when someone holds it, saying who loses what, and keeps its history", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Held", "Keeper");
  const [name] = g.names;
  const id = g.ids[0]!;
  const [now, next] = [await person(`Dn${t}`), await person(`Dx${t}`)];
  await hold(id, now.id, THIS_TERM);
  await hold(id, next.id, NEXT_TERM);
  const role = await roleFor({ positionId: id }, "manage-the-roster");
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name!);
  await expect(
    pane.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveCount(0);

  await click(pane.getByRole("button", { name: "Disable" }));
  const ask = dialog(page);
  await expect(ask).toContainText(`Disable ${name}?`);
  await expect(ask).toContainText(now.name);
  await expect(ask).toContainText(`Loses permissions: ${role}`);
  await expect(ask).toContainText(next.name);
  await expect(ask).toContainText(`Removed from ${NEXT}.`);
  await shot(page, testInfo, "disable-asks");
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toBeHidden();
  expect(await column("positions", id, "disabled_at")).toBeNull();

  await click(pane.getByRole("button", { name: "Disable" }));
  await click(ask.getByRole("button", { name: "Disable" }));
  await expect(ask).toBeHidden();
  await expect(pane.getByText("Disabled", { exact: true })).toBeVisible();
  await expect(pane.getByRole("button", { name: "Enable" })).toBeVisible();
  await expect(addField(pane, NOW)).toHaveCount(0);
  await expect(pane).toContainText(now.name);
  expect(await column("positions", id, "disabled_at")).not.toBeNull();
  expect(await holderIds(id, NEXT_TERM)).toEqual([]);
});

test("Confirm a position nobody holds is disabled at once with Undo, and enabling it again brings its history with nobody in it", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Spare", "Archivist", "Twin");
  const [name] = g.names;
  const id = g.ids[0]!;
  const past = await person(`Sp${t}`);
  await hold(id, past.id, LAST_TERM);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name!);
  const disable = async () => {
    await click(pane.getByRole("button", { name: "Disable" }));
    await expect(page.getByText(`Disabled ${name}.`)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // The message can come before the details are read again.
    await expect(pane.getByRole("button", { name: "Enable" })).toBeVisible();
  };

  await disable();
  await click(page.getByRole("button", { name: "Undo" }));
  await expect(pane.getByRole("button", { name: "Disable" })).toBeVisible();
  expect(await column("positions", id, "disabled_at")).toBeNull();

  await disable();
  await page.goto("/groups");
  await openGroup(page, g.name);
  await click(
    list(page)
      .getByRole("button", { name: /^1 disabled/ })
      .first(),
  );
  await expect(list(page).getByText("Last held Spring 2026")).toBeVisible();
  await click(list(page).getByRole("button", { name: new RegExp(`^${name}`) }));
  await click(pane.getByRole("button", { name: "Enable" }));
  await expect(page.getByText(`Enabled ${name}.`)).toBeVisible();
  await expect(box(pane, "Permissions")).toBeVisible();
  await expect(pane).toContainText(past.name);
  await shot(page, testInfo, "position-enabled");
  expect(await column("positions", id, "disabled_at")).toBeNull();
  expect(await holderIds(id, THIS_TERM)).toEqual([]);

  // Another position took its name meanwhile, so enabling asks for one.
  await disable();
  await query("update positions set name = $2 where id = $1", [g.ids[1], name]);
  await page.reload();
  await click(pane.getByRole("button", { name: "Enable" }));
  const ask = dialog(page);
  await expect(ask).toContainText(`Enable ${name}`);
  await click(ask.getByRole("button", { name: "Enable" }));
  await expect(ask).toContainText(`${g.name} already has ${name}.`);
  await ask.getByLabel("Name").fill(`Second ${t}`);
  await click(ask.getByRole("button", { name: "Enable" }));
  await expect(ask).toBeHidden();
  expect(await column("positions", id, "name")).toBe(`Second ${t}`);
});

test("Confirm a position nobody has held is deleted, and a new one with a disabled one's name offers to enable it", async ({
  context,
  page,
}) => {
  const g = await groupWith("Mistake", "Extra", "Shelved");
  const [extra, shelved] = g.names;
  await query(
    "update positions set disabled_at = now(), deleted_at = now() where id = $1",
    [g.ids[1]],
  );
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, g.ids[0]!, extra!);
  await expect(pane.getByRole("button", { name: "Disable" })).toHaveCount(0);
  await click(pane.getByRole("button", { name: "Delete", exact: true }));
  const ask = dialog(page);
  await expect(ask).toContainText(`Delete ${extra}?`);
  await click(ask.getByRole("button", { name: "Delete" }));
  await expect(ask).toBeHidden();
  expect(await column("positions", g.ids[0]!, "deleted_at")).not.toBeNull();

  const group = await openGroupDetails(page, g.id, g.name);
  await click(group.getByRole("button", { name: "New position" }));
  await ask.getByLabel("Name").fill(shelved!);
  await click(ask.getByRole("button", { name: "Add" }));
  await expect(ask).toContainText(`${shelved} is disabled.`);
  await click(control(ask, "Enable it"));
  await expect(ask).toBeHidden();
  await expect
    .poll(() => column("positions", g.ids[1]!, "disabled_at"))
    .toBeNull();
});

test("Confirm moving a position takes it to the other group with Undo, and into the executive board first shows who becomes an officer", async ({
  context,
  page,
}, testInfo) => {
  const from = await groupWith("From", "Mover", "Clash");
  const to = await groupWith("To", "Clash2");
  const [name, clash] = from.names;
  await query("update positions set name = $2 where id = $1", [
    to.ids[0],
    clash,
  ]);
  const holder = await person(`Mv${t}`);
  await hold(from.ids[0]!, holder.id, THIS_TERM);
  await signIn(context, SEEDED.admin);
  const move = async (position: string, group: string) => {
    await click(
      details(page, position).getByRole("button", {
        name: "Move",
        exact: true,
      }),
    );
    const form = dialog(page);
    await form.getByLabel("Group").selectOption({ label: group });
    await click(form.getByRole("button", { name: "Move", exact: true }));
    return form;
  };
  const groupOf = () => column("positions", from.ids[0]!, "group_id");

  await openPosition(page, from.ids[1]!, clash!);
  await expect(await move(clash!, to.name)).toContainText(
    `${to.name} already has ${clash}.`,
  );

  await openPosition(page, from.ids[0]!, name!);
  await expect(await move(name!, to.name)).toBeHidden();
  await expect(page.getByText(`Moved to ${to.name}.`)).toBeVisible();
  expect(await groupOf()).toBe(to.id);
  await click(page.getByRole("button", { name: "Undo" }));
  await expect.poll(groupOf).toBe(from.id);

  const form = await move(name!, BOARD.name);
  await expect(form).toContainText(holder.name);
  await expect(form).toContainText("Becomes an officer.");
  await shot(page, testInfo, "move-shows-who");
  expect(await groupOf()).toBe(from.id);
  await click(form.getByRole("button", { name: "Move", exact: true }));
  await expect(form).toBeHidden();
  expect(await groupOf()).toBe(BOARD.id);
});

test("Confirm a change someone else made meanwhile is refused, saying what happened", async ({
  context,
  page,
}) => {
  const g = await groupWith("Stale", "Purser");
  const a = await person(`St${t}`);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, g.ids[0]!, g.names[0]!);
  await query(
    "update positions set disabled_at = now(), deleted_at = now() where id = $1",
    [g.ids[0]],
  );
  await addMember(page, box(pane, "Holders"), NOW, a.lastName);
  await expect(
    page.getByText(`${g.names[0]} was disabled, so ${a.name} wasn't added.`),
  ).toBeVisible();
  await expect(pane.getByRole("button", { name: "Enable" })).toBeVisible();
  expect(await holderIds(g.ids[0]!, THIS_TERM)).toEqual([]);
});

test("Confirm Assign next term switches the list to that term until Done, and goes from one empty position to the next", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no Assign button");
  const g = await groupWith("Assign", "First", "Second");
  const [now, next] = [await person(`An${t}`), await person(`Ax${t}`)];
  await hold(g.ids[0]!, now.id, THIS_TERM);
  await hold(g.ids[0]!, next.id, NEXT_TERM);
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  // The server's HTML already shows the button, and it does nothing until the
  // page's scripts have taken it over.
  await clickReady(list(page).getByRole("button", { name: `Assign ${NEXT}` }));

  await expect(list(page).getByRole("heading", { name: NEXT })).toBeVisible();
  await expect(
    list(page).getByRole("button", { name: `Assign ${NEXT}` }),
  ).toHaveCount(0);
  await expect(groupRow(page, g.name)).toContainText("1 not assigned");
  await expect(page.locator(":focus")).toHaveAccessibleName(
    `Add member, ${NEXT}`,
  );
  await expect(page.getByText(/^Next: .+ \(Enter\)$/)).toBeVisible();
  await expect(page.getByText(/\d+ (left|to go)/)).toHaveCount(0);
  await openGroup(page, g.name);
  await expect(positionRow(page, g.names[0]!)).toHaveAccessibleName(
    `${g.names[0]}, ${next.name}`,
  );
  await click(positionRow(page, g.names[1]!));
  const chosen = await list(page).locator('[aria-current="true"]').innerText();
  await expect(addField(details(page, g.names[1]!), NEXT)).toBeFocused();
  await shot(page, testInfo, "assign-next-term");
  await page.keyboard.press("Enter");
  await expect(list(page).locator('[aria-current="true"]')).not.toHaveText(
    chosen,
  );

  await click(list(page).getByRole("button", { name: "Done" }));
  await expect(list(page).getByRole("heading", { name: NOW })).toBeVisible();
  await expect(positionRow(page, g.names[0]!)).toHaveAccessibleName(
    `${g.names[0]}, ${now.name}`,
  );
});

test("Confirm Led by names an executive board position, asks who starts, and shows on the group, in the list and on the position", async ({
  context,
  page,
}, testInfo) => {
  const lead = `Vice ${t}`;
  const leadId = await newPosition(BOARD.id, lead);
  const holder = await person(`Ld${t}`);
  await hold(leadId, holder.id, THIS_TERM);
  const g = await groupWith("Team", "Member");
  await signIn(context, SEEDED.admin);
  const pane = await openGroupDetails(page, g.id, g.name);
  await click(box(pane, "Led by").getByRole("button", { name: "Assign" }));
  const form = dialog(page);
  await expect(form).toContainText("Gets the group's permissions.");
  await form.getByLabel("Led by").selectOption({ label: lead });
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toContainText(`Change who leads ${g.name}?`);
  await expect(form).toContainText(holder.name);
  await shot(page, testInfo, "change-leader-asks");
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toBeHidden();

  const ledBy = box(pane, "Led by");
  await expect(ledBy.getByRole("link", { name: lead })).toBeVisible();
  await expect(ledBy).toContainText(holder.name);
  await expect(ledBy.getByRole("button", { name: "Change" })).toBeVisible();
  await page.goto("/groups");
  await expect(groupRow(page, g.name)).toContainText(`Led by ${holder.name}`);
  // Leading it makes them no holder of any of its positions.
  await openGroup(page, g.name);
  await expect(positionRow(page, g.names[0]!)).toHaveAccessibleName(
    `${g.names[0]}, Not assigned`,
  );
  const position = await openPosition(page, leadId, lead);
  await expect(position).toContainText(`Leads ${g.name}`);
  await click(position.getByRole("link", { name: g.name }));
  await expect(details(page, g.name)).toBeVisible();
});

test("Confirm making a group the executive board says who becomes an officer, in the singular for one, on the group and in the setup step, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Candidate", "Lead");
  const one = await person(`Cd${t}`);
  await hold(g.ids[0]!, one.id, THIS_TERM);
  await signIn(context, SEEDED.admin);
  const becomes = /\b1 (person|member) becomes an officer\b/;

  const pane = await openGroupDetails(page, g.id, g.name);
  await click(pane.getByRole("button", { name: /^Edit/ }));
  const form = dialog(page);
  await click(form.getByRole("checkbox", { name: /^Executive board/ }));
  await expect(form.getByLabel("Led by")).toHaveCount(0);
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toContainText(`Make ${g.name} the executive board?`);
  await expect(form).toContainText(becomes);
  await expect(form).toContainText(
    /no longer officers|stops? being (an )?officers?/,
  );
  await shot(page, testInfo, "new-executive-board-one");
  await click(form.getByRole("button", { name: "Cancel" }));

  await page.goto("/setup/leaders");
  await page.getByLabel("Executive board").selectOption({ label: g.name });
  await page.getByLabel("Treasurer").selectOption(g.ids[0]!);
  await click(page.getByRole("button", { name: /^Save/ }));
  await expect(dialog(page)).toContainText(becomes);
  await click(dialog(page).getByRole("button", { name: "Cancel" }));
  expect(await column("groups", g.id, "is_executive_board")).toBe(false);
});

test("Confirm deleting a group says what happens to its positions, and refuses when someone was added since it asked", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Doomed", "Held", "Unused");
  const [held, unused] = g.ids;
  const [a, late] = [await person(`Dg${t}`), await person(`Dl${t}`)];
  await hold(held!, a.id, THIS_TERM);
  await signIn(context, SEEDED.admin);
  const pane = await openGroupDetails(page, g.id, g.name);
  const ask = dialog(page);
  await click(pane.getByRole("button", { name: "Delete group" }));
  await expect(ask).toContainText(`Delete ${g.name}?`);
  await expect(ask).toContainText(
    /1 (member|person) loses? (this|these) positions?/,
  );
  await expect(ask).toContainText(a.name);
  await expect(ask).toContainText("1 position disabled");
  await expect(ask).toContainText("History is kept.");
  await expect(ask).toContainText("1 position deleted");
  await expect(ask).toContainText("No holders on record.");
  await shot(page, testInfo, "delete-group-asks");

  await hold(held!, late.id, THIS_TERM);
  await click(ask.getByRole("button", { name: "Delete" }));
  await expect(ask).toContainText(`Someone was added to ${g.names[0]}.`);
  expect(await column("groups", g.id, "deleted_at")).toBeNull();
  expect(await holderIds(held!, THIS_TERM)).toHaveLength(2);
  await click(ask.getByRole("button", { name: "Cancel" }));

  await page.reload();
  await click(pane.getByRole("button", { name: "Delete group" }));
  await click(ask.getByRole("button", { name: "Delete" }));
  await expect(ask).toBeHidden();
  expect(await column("groups", g.id, "deleted_at")).not.toBeNull();
  expect(await column("positions", held!, "disabled_at")).not.toBeNull();
  expect(await column("positions", unused!, "disabled_at")).toBeNull();
  expect(await column("positions", unused!, "deleted_at")).not.toBeNull();
  await expect(
    list(page).getByRole("button", { name: /disabled in deleted groups/ }),
  ).toBeVisible();
});

test("Confirm the Testers group takes and loses a member like any other", async ({
  context,
  page,
}) => {
  const [testers] = await query<{ id: string }>(
    "select id from groups where is_testers and deleted_at is null",
  );
  const name = `Early ${t}`;
  const id = await newPosition(testers!.id, name);
  const a = await person(`Te${t}`);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name);
  await addMember(page, box(pane, "Holders"), NOW, a.lastName);
  await expect.poll(() => holderIds(id, THIS_TERM)).toEqual([a.id]);
  await click(removeButton(pane, a.name));
  await expect.poll(() => holderIds(id, THIS_TERM)).toEqual([]);
});

test("Confirm an admin sets a position's account in the chapter's domain, and removes it with Undo", async ({
  context,
  page,
}, testInfo) => {
  const release = await holdChapterSettings(testInfo, "shared");
  await query(
    "insert into chapter_settings (name, value) values ('workspaceDomain', 'example.org') on conflict (name) do nothing",
  );
  try {
    const g = await groupWith("Account", "Registrar");
    const id = g.ids[0]!;
    await signIn(context, SEEDED.admin);
    const account = box(
      await openPosition(page, id, g.names[0]!),
      "Position account",
    );
    await expect(account).toContainText("Not set");
    await click(account.getByRole("button", { name: "Set" }));
    const form = dialog(page);
    await form.getByLabel("Chapter Google account").fill(`r${t}@gmail.com`);
    await click(form.getByRole("button", { name: "Save" }));
    await expect(form).toContainText("Use an @example.org address.");
    await form.getByLabel("Chapter Google account").fill(`r${t}@example.org`);
    await click(form.getByRole("button", { name: "Save" }));
    await expect(form).toBeHidden();
    await expect(account).toContainText(`r${t}@example.org`);
    await expect(
      account.getByRole("button", { name: "Copy address" }),
    ).toBeVisible();

    await click(account.getByRole("button", { name: "Change" }));
    await click(form.getByRole("button", { name: "Remove" }));
    await expect(page.getByText("Removed the account.")).toBeVisible();
    await expect(account).toContainText("Not set");
    await shot(page, testInfo, "position-account-removed");
    await click(page.getByRole("button", { name: "Undo" }));
    await expect
      .poll(() => column("positions", id, "account_email"))
      .toBe(`r${t}@example.org`);
  } finally {
    await release();
  }
});

test("Confirm a holder without the permission reads their position from their profile with nothing to change, and has no list or menu entry", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Read", "Scribe");
  const [name] = g.names;
  const holder = await person(`Hd${t}`);
  await hold(g.ids[0]!, holder.id, THIS_TERM);
  await query("update positions set account_email = $2 where id = $1", [
    g.ids[0],
    `s${t}@example.org`,
  ]);
  const role = await roleFor({ positionId: g.ids[0]! }, "edit-all-calendars");

  await signIn(context, holder.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Groups and positions" }),
  ).toHaveCount(0);
  await page.goto("/profile");
  await click(
    main(page)
      .getByRole("region", { name: "Positions" })
      .getByRole("link", { name: new RegExp(name!) }),
  );
  const pane = details(page, name!);
  await expect(pane).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  for (const title of ["Holders", "Position account", "Permissions"]) {
    await expect(box(pane, title)).toBeVisible();
  }
  await expect(pane).toContainText(g.name);
  await expect(pane).toContainText(role);
  await expect(
    pane.getByRole("button", { name: "Copy address" }),
  ).toBeVisible();
  await expect(pane.getByRole("combobox")).toHaveCount(0);
  await expect(
    pane.getByRole("button", {
      name: /^(Remove|Edit|Change|Set|Rename|Move|Disable|Delete|Enable|Add)/,
    }),
  ).toHaveCount(0);
  await expect(control(pane, /^(Edit|Add past term)$/)).toHaveCount(0);
  await shot(page, testInfo, "holder-reads-position");
  await click(control(page, "Your profile"));
  await expect(page).toHaveURL(new RegExp(`/(profile|members/${holder.id})$`));

  const stranger = await person(`Sg${t}`);
  await context.clearCookies();
  await signIn(context, stranger.email);
  const res = await page.goto(`/groups?position=${g.ids[0]}`);
  const text = (await page.locator("body").innerText()).toLowerCase();
  expect(
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text),
  ).toBe(true);
  await expect(page.getByText(`s${t}@example.org`)).toHaveCount(0);
});

const positionsBox = (page: import("@playwright/test").Page) =>
  main(page).getByRole("region", { name: "Positions" });

test("Confirm a profile's Positions box lists this term's and next term's, as links only for the person and for managers", async ({
  context,
  page,
}, testInfo) => {
  const { spring2027 } = await seededTerms();
  const later = `${NEXT}, from ${monthDay(spring2027.startsOn)}`;
  // Named so that sorting by name alone would put next term's first.
  const g = await groupWith("Own", "Zed", "Abe", "Gone");
  const [now, next] = g.names;
  const holder = await person(`Ow${t}`);
  const viewer = await person(`Vw${t}`);
  const former = await person(`Fm${t}`);
  await hold(g.ids[0]!, holder.id, THIS_TERM);
  await hold(g.ids[1]!, holder.id, NEXT_TERM);
  await hold(g.ids[2]!, former.id, LAST_TERM);
  const box = positionsBox(page);
  const rows = [
    new RegExp(`${now}.*${g.name} · ${NOW}`),
    new RegExp(`${next}.*${g.name} · ${later}`),
  ];

  await signIn(context, holder.email);
  await page.goto("/profile");
  await expect(box.getByRole("listitem")).toHaveText(rows);
  await click(box.getByRole("link", { name: new RegExp(next!) }));
  await expect(details(page, next!)).toBeVisible();

  await context.clearCookies();
  await signIn(context, viewer.email);
  await page.goto(`/members/${holder.id}`);
  await expect(box.getByRole("listitem")).toHaveText(rows);
  await expect(box.getByRole("link")).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto(`/members/${holder.id}`);
  await expect(box.getByRole("link")).toHaveCount(2);
  await shot(page, testInfo, "profile-positions-for-a-manager");

  await context.clearCookies();
  await signIn(context, former.email);
  await page.goto("/profile");
  await expect(
    page.getByRole("heading", { name: new RegExp(former.lastName), level: 1 }),
  ).toBeVisible();
  await expect(box).toHaveCount(0);
});

test("Confirm Groups and positions is in the Officer group of the menu for someone who can manage groups, and a member without the permission has no entry and is refused its address", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    heading("Officer"),
    link("Groups and positions"),
  ]);
  await shot(page, testInfo, "menu-officer-group");

  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const plainMenu = await openMenu(page);
  await expect(
    plainMenu.getByRole("link", { name: "Groups and positions" }),
  ).toHaveCount(0);
  const res = await page.goto("/groups");
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, "/groups refuses this member").toBe(true);
  await expect(page.getByRole("button", { name: "New group" })).toHaveCount(0);
});

test("Confirm adding a holder to a past term lists the chapter's former members first, and never treats a PNM class with Alumni in its name as former", async ({
  context,
  page,
}, testInfo) => {
  const g = await groupWith("Former", "Herald");
  const [name] = g.names;
  const first = `Quill${t}`;
  const past = await person(`Fo${t}`);
  await hold(g.ids[0]!, past.id, LAST_TERM);
  // The active member's name sorts first, so only the former status can put the
  // other one above.
  const active = await makeMember({
    firstName: first,
    lastName: "Aardvark",
    typeId: seedAccountTypes.active.id,
  });
  await query("update members set imported_pnm_class = $2 where id = $1", [
    active.id,
    "Alumni Weekend '26",
  ]);
  await makeMember({
    firstName: first,
    lastName: "Zephyr",
    typeId: seedAccountTypes.alumni.id,
  });
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, g.ids[0]!, name!);
  const holders = box(pane, "Holders");
  await click(
    holders.getByRole("button", {
      name: new RegExp(`Spring 2026.*${past.name}`),
    }),
  );
  await addField(holders, "Spring 2026").fill(first);
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText("Zephyr");
  await expect(options.nth(1)).toContainText("Aardvark");
  await shot(page, testInfo, "past-term-former-first");
});
