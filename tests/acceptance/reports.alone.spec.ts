import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { requirementTerms, terms } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { officerWith, query } from "./officer-table-helpers";
import {
  arrangeDues,
  makeRequirement,
  makeTreasurer,
  openProgress,
  progressScene,
  rowOf,
  searchField,
  slugOf,
} from "./reports-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { needsDatabase, shot } from "./shell-helpers";

// Who may see members' contact phone and contact email is one setting for the
// whole chapter (Profile fields), so these tests run apart from the rest and put
// it back. An officer who may not see a field gets no button to copy it.
//
// Names the screens must carry: Member progress (/reports/progress) and Who owes
// what (/money) have the small buttons "Copy emails" and "Copy phones" (Who owes
// what has no "Copy phones" at all).

needsDatabase();

const emailsButton = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: "Copy emails", exact: true });
const phonesButton = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: "Copy phones", exact: true });

// Every page here lists a whole table of members and each load is followed by
// an accessibility scan, so the tests get three times the usual time.
test.beforeEach(() => {
  test.slow();
});

// What each field was before a test made it private, put back after the test
// however it ended: a timeout stops the body before its own cleanup would run,
// and a field left private would break the next test.
const before = new Map<string, string>();

test.afterEach(async () => {
  for (const [key, visibility] of before) {
    await query("update profile_fields set visibility = $2 where key = $1", [
      key,
      visibility,
    ]);
  }
  before.clear();
});

/** Makes the chapter's built-in field private for everyone, for the body only. */
async function whilePrivate(key: "phone" | "email", body: () => Promise<void>) {
  if (!before.has(key)) {
    const [row] = await query<{ visibility: string }>(
      "select visibility from profile_fields where key = $1",
      [key],
    );
    before.set(key, row!.visibility);
  }
  await query(
    "update profile_fields set visibility = 'private' where key = $1",
    [key],
  );
  try {
    await body();
  } finally {
    await query("update profile_fields set visibility = $2 where key = $1", [
      key,
      before.get(key)!,
    ]);
  }
}

test("Confirm Member progress gives an officer a Copy button only for a contact field they may see, so no Copy phones while phone numbers are private and no Copy emails while emails are", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("view-reports");
  const s = await progressScene();
  await signIn(context, officer.email);

  await openProgress(page, s.t);
  await expect(rowOf(page, s.behind)).toHaveCount(1);
  await expect(emailsButton(page)).toBeVisible();
  await expect(phonesButton(page)).toBeVisible();

  await whilePrivate("phone", async () => {
    await openProgress(page, s.t);
    await expect(rowOf(page, s.behind)).toHaveCount(1);
    await expect(emailsButton(page)).toBeVisible();
    await expect(phonesButton(page)).toHaveCount(0);
    await shot(page, testInfo, "member-progress-phones-private");
  });

  await whilePrivate("email", async () => {
    await openProgress(page, s.t);
    await expect(rowOf(page, s.behind)).toHaveCount(1);
    await expect(phonesButton(page)).toBeVisible();
    await expect(emailsButton(page)).toHaveCount(0);
  });
});

test("Confirm Who owes what has no Copy emails while members' contact emails are private to the Treasurer", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Private type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await signIn(context, treasurer.email);

  const open = async () => {
    await page.goto("/money");
    await searchField(page).fill(t);
    await expect(
      page
        .getByRole("main")
        .getByRole("row", { name: new RegExp(owes.lastName) }),
    ).toBeVisible();
  };
  await open();
  await expect(emailsButton(page).first()).toBeVisible();

  await whilePrivate("email", async () => {
    await open();
    await expect(emailsButton(page)).toHaveCount(0);
    await shot(page, testInfo, "who-owes-emails-private");
  });
});

// A term of its own long ago, with a requirement nobody owes, so that nobody is
// behind in it whatever else the shared database holds. Terms never overlap, so
// the day is drawn again while one already covers it.
async function freeDay() {
  const pad = (n: number) => String(n).padStart(2, "0");
  for (;;) {
    const day = `${randomInt(1900, 2000)}-${pad(randomInt(1, 13))}-${pad(randomInt(1, 29))}`;
    const rows = await query(
      "select 1 from terms where starts_on <= $1 and ends_on >= $1 limit 1",
      [day],
    );
    if (rows.length === 0) return day;
  }
}

/** A term on a free day, removed with its requirements once `body` is done. */
async function inOwnTerm(body: (id: string, slug: string) => Promise<void>) {
  const day = await freeDay();
  const name = `Quiet ${tag()}`;
  const [term] = await getDb()
    .insert(terms)
    .values({ name, startsOn: day, endsOn: day, isCurrent: false })
    .returning({ id: terms.id });
  try {
    await body(term!.id, slugOf(name));
  } finally {
    await getDb()
      .delete(requirementTerms)
      .where(eq(requirementTerms.termId, term!.id));
    await getDb().delete(terms).where(eq(terms.id, term!.id));
  }
}

test("Confirm Who's behind says No one is behind when nobody is", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  await inOwnTerm(async (termId, slug) => {
    await makeRequirement(`Service ${tag()}`, "hours", [], termId);
    await page.goto(`/reports?term=${slug}`);
    const box = page
      .getByRole("main")
      .getByRole("region", { name: /^Who.s behind/ });
    await expect(
      box.getByText("No one is behind.", { exact: true }),
    ).toBeVisible();
    await expect(box.getByRole("link")).toHaveCount(0);
    await shot(page, testInfo, "no-one-behind");
  });
});

test("Confirm Overview for a term with no requirements says so, with Set requirements only for someone who can set them", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  const reader = await officerWith("view-reports");
  const setter = await officerWith("view-reports", "set-requirements");
  const main = page.getByRole("main");
  const button = main.getByRole("link", { name: "Set requirements" });
  await inOwnTerm(async (_, slug) => {
    for (const [officer, canSet] of [
      [reader, false],
      [setter, true],
    ] as const) {
      await context.clearCookies();
      await signIn(context, officer.email);
      await page.goto(`/reports?term=${slug}`);
      await expect(
        main.getByText("No requirements yet", { exact: true }),
      ).toBeVisible();
      await expect(
        main.getByText(
          "Each requirement shows here with how the chapter is doing.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(main.getByRole("heading", { name: /behind/i })).toHaveCount(
        0,
      );
      await expect(button).toHaveCount(canSet ? 1 : 0);
    }
    await expect(button).toHaveAttribute("href", "/requirements");
    await shot(page, testInfo, "overview-no-requirements");
  });
});
