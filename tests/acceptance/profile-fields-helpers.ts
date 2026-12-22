// Helpers for the profile fields specs. Fields are chapter-wide, so every test
// makes fields with names of its own (a random tag in the name), writes answers
// as the member, and looks only at those. Fields and answers are made through
// the same actions the screens use, with the test process's switches turned on
// the way the app server's are.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { positionHolders, positions } from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";

// Loaded when used, so a missing module fails only the tests that need it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): Promise<any> => import(/* @vite-ignore */ path);
const fieldActions = () => load("../../server/actions/profile-fields.ts");
const memberActions = () => load("../../server/actions/members.ts");
import { expect } from "../support/test";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";

export const LIST = "/settings/chapter/profile-fields";

async function withSwitchesOn<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = saved;
  }
}

/** The seeded system admin, who may change chapter settings. */
async function adminActor() {
  const { rows } = await getDb().$client.query(
    "select id from members where email = 'riley.nguyen@example.test'",
  );
  return { memberId: String(rows[0]!.id) };
}

export type FieldInput = {
  kind?: "short-text" | "paragraph" | "date" | "choice";
  options?: string[];
  visibility?: "everyone" | "officers" | "private";
  whoDecides?: "chapter" | "member";
  whoEdits?: "member-and-officers" | "only-officers";
  askDuringOnboarding?: boolean;
};

const made: string[] = [];

/** Adds a chapter field and returns its id and name. Delete with cleanUpFields. */
export async function makeField(label: string, input: FieldInput = {}) {
  const name = `${label} ${tag()}`;
  const result = await withSwitchesOn(async () =>
    (await fieldActions()).addProfileField(getDb(), await adminActor(), {
      kind: "short-text",
      options: [],
      visibility: "everyone",
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      askDuringOnboarding: false,
      ...input,
      name,
    }),
  );
  expect(result.ok, JSON.stringify(result)).toBe(true);
  const id = result.data.id as string;
  made.push(id);
  return { id, name };
}

/** Deletes the fields this worker made, so the chapter's list stays short. */
export async function cleanUpFields() {
  const actor = await adminActor();
  while (made.length) {
    const id = made.pop()!;
    await withSwitchesOn(async () =>
      (await fieldActions()).deleteProfileField(getDb(), actor, { id }),
    );
  }
}

/** Saves answers (and, when given, who sees them) as the member, through the action. */
export async function answer(
  memberId: string,
  answers: Record<string, string | null>,
  visibility?: Record<string, "everyone" | "officers" | "only-me">,
) {
  const result = await withSwitchesOn(async () =>
    (await memberActions()).saveProfileAnswers(
      getDb(),
      { memberId },
      { memberId, answers, ...(visibility ? { visibility } : {}) },
    ),
  );
  expect(result.ok, JSON.stringify(result)).toBe(true);
}

/** A member with a sign-in who holds a position in the executive board this term. */
export async function makeBoardOfficer(lastName: string) {
  const officer = await makeMember({ lastName, signIn: true });
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.executiveBoard.id, name: `Board ${tag()}` })
    .returning({ id: positions.id });
  await getDb().insert(positionHolders).values({
    positionId: position!.id,
    memberId: officer.id,
    termId: THIS_TERM,
  });
  return officer;
}

/** The profile's response body: the page and the data sent with it. */
export async function profileBody(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), path).toBe(200);
  return res!.text();
}

/** A field's row on the list (a list item on phones, a table row on desktop), by its name. */
export const fieldRow = (page: Page, name: string) =>
  main(page)
    .getByRole("listitem")
    .or(main(page).getByRole("row"))
    .filter({ hasText: name })
    .first();

/** True when the middle of the element is on screen with nothing drawn over it. */
export const uncovered = (target: Locator) =>
  target.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(
      document.elementFromPoint(x + width / 2, y + height / 2),
    );
  });
