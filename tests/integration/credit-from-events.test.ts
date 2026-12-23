import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  CreditTab,
  type ShownCredit,
} from "../../app/(app)/(shell)/requirements/[id]/credit.tsx";
import { closeEvent, saveDecisions } from "@/server/actions/closing.ts";
import { addCredit } from "@/server/actions/credit.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { listCredits } from "@/server/credit.ts";
import {
  admins,
  eventCredits,
  events,
  eventSignUps,
  featureSwitches,
  groups,
  members,
  requirements,
  requirementTerms,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The Credit tab is where an officer checks where hours came from, so credit
// from closing an event names that event, and only credit someone typed in
// says it was added by hand.

const NOW = new Date("2027-03-12T20:00:00Z");
let t: Awaited<ReturnType<typeof createTestDb>>;
let requirementId: string;
let termId: string;
let officer: string;
let plain: string;
let student: string;
let groupId: string;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(NOW);
  [{ id: officer }, { id: plain }, { id: student }] = await t.db
    .insert(members)
    .values([
      { firstName: "Priya", lastName: "Raman" },
      { firstName: "Sam", lastName: "Okafor" },
      { firstName: "Jordan", lastName: "Lee" },
    ])
    .returning({ id: members.id });
  await t.db.insert(admins).values({ memberId: officer });
  [{ id: termId }] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning({ id: terms.id });
  [{ id: requirementId }] = await t.db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "hours" })
    .returning({ id: requirements.id });
  await t.db.insert(requirementTerms).values({ requirementId, termId });
  [{ id: groupId }] = await t.db
    .insert(groups)
    .values({ name: "Pledge class" })
    .returning({ id: groups.id });
  await t.db.insert(featureSwitches).values(
    ["events", "requirements"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

/** An event that ended today, closed with the student approved. */
async function closedEvent(title: string, forGroup = false) {
  const [{ id }] = await t.db
    .insert(events)
    .values({
      title,
      startsAt: new Date("2027-03-12T16:00:00Z"),
      endsAt: new Date("2027-03-12T18:00:00Z"),
      whoCanSee: forGroup
        ? { accountTypeIds: [], groupIds: [groupId], positionIds: [] }
        : null,
    })
    .returning({ id: events.id });
  await t.db.insert(eventCredits).values({
    eventId: id,
    kind: "attending",
    position: 0,
    requirementId,
    amount: 120,
  });
  await t.db.insert(eventSignUps).values({ eventId: id, memberId: student });
  const actor = { memberId: officer };
  for (const r of [
    await saveDecisions(t.db, actor, {
      eventId: id,
      decisions: [{ memberId: student, decision: "approved", drove: false }],
    }),
    await closeEvent(t.db, actor, { eventId: id }),
  ]) {
    expect(r.ok, JSON.stringify(r)).toBe(true);
  }
  return id;
}

const list = async (viewer: string) =>
  listCredits(t.db, {
    requirementId,
    termId,
    viewer: await loadAccess(t.db, viewer),
  });

function tab(credits: Awaited<ReturnType<typeof listCredits>>) {
  return renderToStaticMarkup(
    createElement(CreditTab, {
      requirement: {
        id: requirementId,
        name: "Service",
        color: "blue",
        kind: "hours",
        cap: null,
        parts: [],
      },
      credits: credits.map((c): ShownCredit => ({ ...c, date: "Mar 12" })),
      blocked: false,
      canDelete: true,
      meId: officer,
    }),
  );
}

it("names the event credit came from and links to it", async () => {
  const id = await closedEvent("Beach cleanup at Mission Bay");
  const rows = await list(officer);
  expect(rows).toMatchObject([
    {
      fromEvent: true,
      addedBy: null,
      event: { id, title: "Beach cleanup at Mission Bay" },
    },
  ]);
  const html = tab(rows);
  expect(html).toMatch(
    new RegExp(
      `<a [^>]*href="/events/${id}"[^>]*>Beach cleanup at Mission Bay`,
    ),
  );
  expect(html).not.toContain("Added by hand");
});

it("says who added credit by hand, and Added by hand only once they're gone", async () => {
  const added = await addCredit(
    t.db,
    { memberId: officer },
    { requirementId, memberId: student, amount: "2h", note: "Tutoring" },
  );
  expect(added.ok, JSON.stringify(added)).toBe(true);
  const rows = await list(officer);
  expect(rows[0]).toMatchObject({ fromEvent: false, event: null });
  expect(tab(rows)).toContain("Added by Priya Raman");
  expect(tab(rows.map((r) => ({ ...r, addedBy: null })))).toContain(
    "Added by hand",
  );
});

it("doesn't tell someone the name of an event they can't see", async () => {
  await closedEvent("Pledge review", true);
  const rows = await list(plain);
  expect(rows).toMatchObject([{ fromEvent: true, event: null }]);
  const html = tab(rows);
  expect(html).toContain("From an event you can&#x27;t see");
  expect(html).not.toContain("<a ");
  expect(html).not.toContain("Added by hand");
  expect(html).not.toContain("Pledge review");
  // Whoever can see it still gets the name.
  expect((await list(officer))[0]!.event?.title).toBe("Pledge review");
});
