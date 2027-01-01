import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  memberAccountTypes,
  requirementTerms,
  terms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { officerWith, query } from "./officer-table-helpers";
import {
  addCredit,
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
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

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
  // Kept here because a timeout runs the cleanup above, which empties `before`
  // while the body is still going.
  const original = before.get(key)!;
  await query(
    "update profile_fields set visibility = 'private' where key = $1",
    [key],
  );
  try {
    await body();
  } finally {
    await query("update profile_fields set visibility = $2 where key = $1", [
      key,
      original,
    ]);
  }
}

test("Confirm Member progress gives an officer a Copy button only for a contact field they may see, so no Copy phones while phone numbers are private and no Copy emails while emails are", async ({
  context,
  page,
}, testInfo) => {
  // Three loads of a table listing every member on record, each followed by a
  // search, run past the tripled default on a slow CI phone runner.
  test.setTimeout(240_000);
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
    // A table row on tablets and desktops, a list item on phones.
    const main = page.getByRole("main");
    await expect(
      isPhone(page)
        ? main.getByRole("listitem").filter({ hasText: owes.lastName })
        : main.getByRole("row", { name: new RegExp(owes.lastName) }),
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
async function inOwnTerm(
  body: (
    id: string,
    slug: string,
    term: { name: string; day: string },
  ) => Promise<void>,
) {
  const day = await freeDay();
  const name = `Quiet ${tag()}`;
  const [term] = await getDb()
    .insert(terms)
    .values({
      name,
      startsOn: day,
      requirementsStartOn: day,
      endsOn: day,
      isCurrent: false,
    })
    .returning({ id: terms.id });
  try {
    await body(term!.id, slugOf(name), { name, day });
  } finally {
    await getDb()
      .delete(memberAccountTypes)
      .where(eq(memberAccountTypes.termId, term!.id));
    await getDb()
      .delete(requirementTerms)
      .where(eq(requirementTerms.termId, term!.id));
    await getDb().delete(terms).where(eq(terms.id, term!.id));
  }
}

test("Confirm Members behind says No members behind when nobody is", async ({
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
      .getByRole("region", { name: /^Members behind/ });
    await expect(
      box.getByText("No members behind.", { exact: true }),
    ).toBeVisible();
    await expect(box.getByRole("link")).toHaveCount(0);
    await shot(page, testInfo, "no-members-behind");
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
  await inOwnTerm(async (_, slug, term) => {
    const box = main.getByRole("region", { name: /^Requirements/ });
    for (const [officer, canSet] of [
      [reader, false],
      [setter, true],
    ] as const) {
      await context.clearCookies();
      await signIn(context, officer.email);
      await page.goto(`/reports?term=${slug}`);
      await expect(
        box.getByText("No requirements yet", { exact: true }),
      ).toBeVisible();
      await expect(
        box.getByText("The chapter's progress on each requirement.", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(main.getByRole("heading", { name: /behind/i })).toHaveCount(
        0,
      );
      await expect(button).toHaveCount(canSet ? 1 : 0);
      // The term's box still shows, with nobody in it.
      const summary = main.getByRole("region", {
        name: term.name,
        exact: true,
      });
      for (const label of ["Members", "On pace", "All met"]) {
        await expect(summary).toContainText(new RegExp(`${label}\\s*0(?!\\d)`));
      }
    }
    await expect(button).toHaveAttribute("href", "/requirements");
    await shot(page, testInfo, "overview-no-requirements");
  });
});

test("Confirm Member progress with nobody owing anything says so, with Set requirements only for someone who can set them", async ({
  context,
  page,
}, testInfo) => {
  const reader = await officerWith("view-reports");
  const setter = await officerWith("view-reports", "set-requirements");
  const main = page.getByRole("main");
  await inOwnTerm(async (termId, slug) => {
    await makeRequirement(`Service ${tag()}`, "hours", [], termId);
    for (const [officer, canSet] of [
      [reader, false],
      [setter, true],
    ] as const) {
      await context.clearCookies();
      await signIn(context, officer.email);
      await page.goto(`/reports/progress?term=${slug}`);
      await expect(main).toContainText("Nobody owes a requirement this term.");
      const link = main.getByRole("link", { name: "Set requirements" });
      await expect(link).toHaveCount(canSet ? 1 : 0);
      if (canSet) await expect(link).toHaveAttribute("href", "/requirements");
    }
    await shot(page, testInfo, "progress-nobody-owes");
  });
});

test("Confirm Overview's percentage requirement nobody owes says No required amount, and offers Set required amounts, opening that tab of the requirement, only to someone who can set requirements", async ({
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
  await inOwnTerm(async (termId, slug) => {
    const turnout = await makeRequirement(
      `Turnout ${tag()}`,
      "percentage",
      [],
      termId,
    );
    const row = main
      .getByRole("region", { name: /^Requirements/ })
      .getByRole("listitem")
      .filter({ hasText: turnout.name });
    for (const [officer, canSet] of [
      [reader, false],
      [setter, true],
    ] as const) {
      await context.clearCookies();
      await signIn(context, officer.email);
      await page.goto(`/reports?term=${slug}`);
      await expect(row.getByText("No required amount")).toBeVisible();
      await expect(row).not.toContainText("Nobody owes this yet");
      await expect(row.getByText("Set required amounts")).toHaveCount(
        canSet ? 1 : 0,
      );
      const href = await row.getByRole("link").getAttribute("href");
      if (canSet) {
        const url = new URL(href!, "http://app.test");
        expect(url.pathname).toBe(`/requirements/${turnout.id}`);
        expect(url.searchParams.get("tab")).toBe("required-amounts");
      } else {
        expect(href).toContain("/reports/progress");
      }
    }
    await shot(page, testInfo, "overview-nobody-owes-it");
    await click(row.getByRole("link"));
    await expect(page).toHaveURL(
      new RegExp(`/requirements/${turnout.id}\\?.*tab=required-amounts`),
    );
  });
});

test("Confirm Overview for a term that has ended sums it up: the requirements counted with the date it ended, the average attendance, who can't meet one, and Members split into behind, on pace and met", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  const t = tag();
  const type = await makeAccountType(`Summed type ${t}`);
  const main = page.getByRole("main");

  await inOwnTerm(async (termId, slug, term) => {
    const service = await makeRequirement(
      `Service ${t}`,
      "hours",
      [[type.id, 600]],
      termId,
    );
    const meetings = await makeRequirement(
      `Meetings ${t}`,
      "percentage",
      [[type.id, 75]],
      termId,
    );
    const visits = await makeRequirement(`Visits ${t}`, "counter", [], termId);
    const people = await Promise.all(
      ["Ann", "Bob", "Cal", "Dan"].map((who) =>
        makeMember({ lastName: `${who}${t}`, typeId: type.id, termId }),
      ),
    );
    // Someone who owes nothing and only has credit isn't one of the Members.
    const visitor = await makeMember({ lastName: `Visitor${t}` });
    await addCredit(visits.id, visitor.id, 46, termId);
    for (const [i, hours] of [10, 10, 2].entries()) {
      await addCredit(service.id, people[i]!.id, hours * 60, termId);
    }
    const db = getDb();
    const made: string[] = [];
    try {
      // Four meetings, all done; they went to 4, 4, 3 and 1 of them, 75% on
      // average. The last can no longer reach 3.
      for (let i = 0; i < 4; i++) {
        const startsAt = new Date(`${term.day}T${18 + i}:00:00Z`);
        const [event] = await db
          .insert(events)
          .values({
            title: `Summed ${i} ${t}`,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 1_800_000),
            closedAt: startsAt,
            closeApprovedAt: startsAt,
          })
          .returning({ id: events.id });
        made.push(event!.id);
        await db.insert(eventCredits).values({
          eventId: event!.id,
          kind: "attending",
          position: 0,
          requirementId: meetings.id,
          amount: 1,
        });
        await db.insert(eventAttendanceDecisions).values(
          [4, 4, 3, 1].flatMap((went, who) =>
            i < went
              ? {
                  eventId: event!.id,
                  memberId: people[who]!.id,
                  decision: "approved" as const,
                }
              : [],
          ),
        );
      }

      await page.goto(`/reports?term=${slug}`);
      const box = main.getByRole("region", { name: /^Requirements/ });
      const rows = box.getByRole("listitem");
      await expect(rows).toHaveText([
        new RegExp(service.name),
        new RegExp(meetings.name),
        new RegExp(visits.name),
      ]);
      await expect(box.getByText("3", { exact: true })).toBeVisible();
      const ended = new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${term.day}T00:00:00Z`));
      await expect(
        box.getByText(`Ended ${ended}`, { exact: true }),
      ).toBeVisible();

      const has = async (row: number, words: string[]) => {
        for (const text of words) {
          await expect(
            rows.nth(row).getByText(text, { exact: true }),
          ).toBeVisible();
        }
      };
      await has(0, ["22h done", "2 met · 0 on pace", "2 behind"]);
      await has(1, [
        "75% average attendance",
        "3 met · 0 on pace",
        "1 behind, 1 of them can't meet it",
      ]);
      await has(2, ["46 this term"]);
      await expect(
        rows.nth(0).getByRole("img", {
          name: `${service.name}: of 4 members, 2 met, 0 on pace, 2 behind`,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        rows.nth(1).getByRole("img", {
          name: `${meetings.name}: of 4 members, 3 met, 0 on pace, 1 behind, 1 of them can't meet it`,
          exact: true,
        }),
      ).toBeVisible();

      const summary = main.getByRole("region", {
        name: term.name,
        exact: true,
      });
      for (const [label, count] of [
        ["Members", 4],
        ["On pace", 0],
        ["All met", 2],
      ] as const) {
        await expect(summary).toContainText(
          new RegExp(`${label}\\s*${count}(?!\\d)`),
        );
      }
      // How many are behind is said on Members behind, not in the term's box.
      await expect(summary).not.toContainText(/behind/i);
      await expect(
        main.getByRole("region", { name: /^Members behind/ }),
      ).toContainText(/Members behind\s*2(?!\d)/);
      await shot(page, testInfo, "overview-ended-term");
    } finally {
      for (const id of made) await db.delete(events).where(eq(events.id, id));
    }
  });
});
