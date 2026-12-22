// Helpers for the family tree specs. Every test makes its own members, families
// and officers, with names no other test uses, so parallel tests never share
// anything. A tree test puts its lines in its own family, because "No family"
// holds every other test's lines too.
//
// Assumed markup, found by role and visible text:
// - each card in the diagram is a button named "<name>, <term> PNM class, ...";
// - "Add a big", "Add a little" and "Lines" are pickers: a combobox with that
//   name (or "Search members..."), and results as options named by the member;
// - Tree and List are a segmented control (radios);
// - unofficial links are the only dashed strokes on the page.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import * as schema from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { LAST_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { click, isPhone } from "./shell-helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const s = schema as any;

export const TREE = "/members/family-tree";
export const FAMILIES = `${TREE}/families`;

export type Person = { id: string; name: string; last: string; email: string };

/** A test's own world: members of one account type, families and links. */
export async function world() {
  const t = tag();
  const type = await makeAccountType(`Tree type ${t}`);

  /** A member named "<first> <first>son<tag>", in the Fall 2026 PNM class unless told. */
  async function person(
    first: string,
    options: { signIn?: boolean; termId?: string } = {},
  ): Promise<Person> {
    const last = `${first}son${t}`;
    const m = await makeMember({
      firstName: first,
      lastName: last,
      typeId: type.id,
      ...options,
    });
    return { id: m.id, email: m.email, last, name: `${first} ${last}` };
  }

  async function family(word: string) {
    const name = `${word}${t}`;
    const rows = (await getDb()
      .insert(s.families)
      .values({ name })
      .returning()) as { id: string }[];
    return { id: rows[0]!.id, name, title: `${name} family` };
  }

  return { t, person, family, LAST_TERM };
}

type World = Awaited<ReturnType<typeof world>>;

/** Puts the line this member starts into a family. */
export async function lineIn(root: Person, family: { id: string }) {
  await getDb()
    .insert(s.lineFamilies)
    .values({ rootId: root.id, familyId: family.id });
}

/** One big and little link; call in the order the links were made. */
export async function bigOf(big: Person, little: Person, official = true) {
  await getDb()
    .insert(s.familyLinks)
    .values({ bigId: big.id, littleId: little.id, official });
}

/** Signs in as a new member with these permissions and no others. */
export async function signInAs(page: Page, w: World, ...permissions: string[]) {
  const viewer = await w.person("Vic", { signIn: true });
  for (const p of permissions) await grantOnly(viewer.id, p);
  await signIn(page.context(), viewer.email);
  return viewer;
}

/** The person's card in the diagram. */
export const card = (page: Page, person: Person) =>
  page.getByRole("button", { name: new RegExp(`^${person.name},`) }).first();

/** A line's name, with either apostrophe. */
export const lineName = (root: Person) => `${root.name}['’]s line`;

export async function expectBelow(upper: Locator, lower: Locator) {
  await expect(upper).toBeVisible();
  await expect(lower).toBeVisible();
  await expect
    .poll(async () => {
      const [a, b] = [await upper.boundingBox(), await lower.boundingBox()];
      return a && b ? b.y - (a.y + a.height) : null;
    })
    .toBeGreaterThan(0);
}

/** How many dashed strokes are drawn. */
export const dashedLines = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll("svg path, svg line, svg polyline")].filter(
        (el) => {
          const box = el.getBoundingClientRect();
          return (
            box.width + box.height > 0 &&
            getComputedStyle(el).strokeDasharray !== "none"
          );
        },
      ).length,
  );

/** Chooses a member in a picker, whether it opens a popover or a sheet. */
export async function pick(page: Page, field: RegExp, person: Person) {
  const search = page.getByRole("combobox", { name: field }).last();
  await click(search);
  const option = page
    .getByRole("option", { name: new RegExp(person.last) })
    .first();
  // On a phone the field opens a sheet with its own search, which isn't up yet
  // when the click returns; text typed before then lands in the field
  // underneath and the sheet opens unfiltered. So typing and looking for the
  // result repeat as one step, and once the sheet is up the same locator finds
  // its search (the field underneath is hidden from it).
  await expect(async () => {
    await search.fill(person.last);
    await expect(option).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await click(option);
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
}

export async function showList(page: Page) {
  await click(page.getByRole("radio", { name: "List", exact: true }));
}
