import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventCredits,
  events,
  eventSignUps,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { needsDatabase, shot } from "./shell-helpers";

// The parts of a member's own progress rows that go beyond the plain figures
// (those are in member-progress.spec.ts): the line saying what counts, the
// hatched "signed up" part and its wording, and the Sort menu that Home and
// Requirements share. Every test makes its own account type, member and
// requirements with unique names; amounts are chosen to give the same answer
// on any day of the term (1h of 100h is always behind, enough credit is met).
//
// What the tests expect on screen: under each row on Requirements (and not on
// Home) a line starting "Counts:"; on a member's own row "1h of 100h done · 6h
// signed up" with the bar named like "1%, behind, 6h signed up", and nothing
// about signing up when nothing is; a "…" button named "More for ..." the
// progress box's title opening a menu with the heading "Sort" and radio items
// "Most behind first" (checked to start), "Most still needed" and "Name".

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");

async function requirement(
  typeId: string,
  name: string,
  target: number,
  credit: number,
  memberId: string,
) {
  const db = getDb();
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  await db.insert(requirementTargets).values({
    requirementId: r!.id,
    termId: THIS_TERM,
    accountTypeId: typeId,
    amount: target,
  });
  if (credit)
    await db.insert(credits).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      memberId,
      amount: credit,
    });
  return r!.id;
}

async function owing(
  ...rows: { suffix: string; target: number; credit: number }[]
) {
  const t = tag();
  const type = await makeAccountType(`Detail type ${t}`);
  const member = await makeMember({
    lastName: `Detail${t}`,
    signIn: true,
    typeId: type.id,
  });
  const ids: string[] = [];
  const names: string[] = [];
  for (const row of rows) {
    const name = `${row.suffix} ${t}`;
    names.push(name);
    ids.push(
      await requirement(type.id, name, row.target, row.credit, member.id),
    );
  }
  return { member, ids, names, t };
}

/** An event starting within the next two hours, giving 6h of this requirement, that the member is signed up for. */
async function signUp(memberId: string, requirementId: string) {
  const db = getDb();
  const startsAt = new Date(Date.now() + 60 * 60_000);
  const [event] = await db
    .insert(events)
    .values({
      title: `Detail event ${tag()}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60_000),
    })
    .returning({ id: events.id });
  await db.insert(eventCredits).values({
    eventId: event!.id,
    kind: "attending",
    position: 0,
    requirementId,
    amount: 360,
  });
  await db.insert(eventSignUps).values({ eventId: event!.id, memberId });
}

const moreButton = (page: Page) =>
  MAIN(page).getByRole("button", { name: /^More for .*progress$/i });

test("Confirm each progress row on Requirements has a Counts line saying which credit counts, and Home's rows don't", async ({
  context,
  page,
}, testInfo) => {
  const s = await owing({ suffix: "Counted", target: 6000, credit: 60 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  await expect(MAIN(page).getByText(/^Counts: /)).toHaveCount(1);
  await shot(page, testInfo, "what-counts");
  await page.goto("/");
  await expect(
    MAIN(page).getByText(s.names[0]!, { exact: true }),
  ).toBeVisible();
  await expect(MAIN(page).getByText(/^Counts: /)).toHaveCount(0);
});

test("Confirm what a member has signed up for shows after what they've done, in the figures and the bar's name", async ({
  context,
  page,
}, testInfo) => {
  const s = await owing({ suffix: "Signed", target: 6000, credit: 60 });
  await signUp(s.member.id, s.ids[0]!);
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/1h of 100h done · 6h signed up/)).toBeVisible();
  await expect(
    main.getByRole("img", { name: /^1%, behind, 6h signed up/ }),
  ).toBeVisible();
  await expect(
    main.getByText(/more to sign up for|Signed up for enough/),
  ).toBeVisible();
  await shot(page, testInfo, "signed-up");
});

test("Confirm a row with nothing signed up says nothing about signing up in its figures", async ({
  context,
  page,
}) => {
  const s = await owing({ suffix: "Unsigned", target: 6000, credit: 60 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  await expect(MAIN(page).getByText("1h of 100h done")).toBeVisible();
  await expect(MAIN(page).getByText(/0 signed up|· .* signed up/)).toHaveCount(
    0,
  );
});

test("Confirm the Sort menu offers Most behind first, Most still needed and Name, and the choice orders the rows and is kept for Home", async ({
  context,
  page,
}, testInfo) => {
  // Aaa is met, Zzz is behind: most behind first lists Zzz first, Name lists Aaa first.
  const s = await owing(
    { suffix: "Aaa", target: 600, credit: 650 },
    { suffix: "Zzz", target: 6000, credit: 60 },
  );
  const [aaa, zzz] = s.names;
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  const y = async (name: string) =>
    (await main.getByText(name, { exact: true }).boundingBox())!.y;
  expect(await y(zzz!)).toBeLessThan(await y(aaa!));

  await moreButton(page).click();
  await expect(page.getByText("Sort", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("menuitemradio", { name: "Most behind first" }),
  ).toBeChecked();
  await expect(
    page.getByRole("menuitemradio", { name: "Most still needed" }),
  ).toBeVisible();
  await shot(page, testInfo, "sort-menu");
  await page.getByRole("menuitemradio", { name: "Name" }).click();
  await expect.poll(async () => (await y(aaa!)) < (await y(zzz!))).toBe(true);

  // Saved to the member's account: Home and a fresh load use it too.
  await page.reload();
  await expect.poll(async () => (await y(aaa!)) < (await y(zzz!))).toBe(true);
  await page.goto("/");
  const homeY = async (name: string) =>
    (await MAIN(page).getByText(name, { exact: true }).boundingBox())!.y;
  await expect(MAIN(page).getByText(aaa!, { exact: true })).toBeVisible();
  expect(await homeY(aaa!)).toBeLessThan(await homeY(zzz!));
});

test("Confirm what's left to sign up for on Home and Requirements opens Events showing what gives that requirement's credit", async ({
  context,
  page,
}, testInfo) => {
  const s = await owing({ suffix: "Way", target: 6000, credit: 60 });
  await signIn(context, s.member.email);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    const link = MAIN(page).getByRole("link", {
      name: `99h more to sign up for, ${s.names[0]}`,
      exact: true,
    });
    await expect(link).toBeVisible();
    await shot(page, testInfo, "sign-up-link");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/events\\?credit=${s.ids[0]}$`));
    await expect(
      MAIN(page).getByRole("link", {
        name: `Remove filter: gives credit for ${s.names[0]}`,
        exact: true,
      }),
    ).toBeVisible();
  }
});
