import { createHash } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { codeStep, makePass, typedCodes } from "@/server/check-in/codes.ts";
import { now } from "@/server/clock.ts";
import * as tables from "@/server/db/schema.ts";
import type { Database } from "@/server/db/index.ts";
import type { SettingKind } from "@/server/notifications/kinds.ts";
import { unsubscribeToken } from "@/server/notifications/unsubscribe.ts";
import { PERMISSIONS, type Permission } from "@/server/permissions/list.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";

// One small chapter for every line of the table: a few people, two of each thing
// a permission can be limited to, and what ties them together.

/** Tuesday morning in the made-up term. */
export const TODAY = new Date("2027-03-02T18:00:00Z");
const hours = (n: number) => new Date(TODAY.getTime() + n * 60 * 60 * 1000);

const PEOPLE = {
  admin: "Has every permission",
  plain: "A member with no permission, position or event",
  other: "Another one",
  organiser: "Organises the first events",
  chair: "Chairs the first events",
  goer: "Signed up for the first events",
  otherOrganiser: "Organises the second events",
  editor: "Edits the first calendar",
  otherEditor: "Edits the second calendar",
  inGroup: "Holds a position in the first group",
  inOtherGroup: "Holds a position in the second group",
  onBoard: "On the executive board, with no permission from it",
  suggester:
    "Holds a position in the second group, which can suggest events on the first calendar",
} as const;

export type People = Record<keyof typeof PEOPLE, string>;

export type World = Awaited<ReturnType<typeof makeWorld>>;

export async function makeWorld(db: Database) {
  const t = tables;
  const id = () => crypto.randomUUID();
  const people = Object.fromEntries(
    Object.keys(PEOPLE).map((name) => [name, id()]),
  ) as People;
  /** For each permission, someone with only that one and someone with all the others. */
  const only = {} as Record<Permission, string>;
  const allBut = {} as Record<Permission, string>;
  for (const { name } of PERMISSIONS) {
    only[name] = id();
    allBut[name] = id();
  }
  const named: [string, string][] = [
    ...Object.entries(people),
    ...PERMISSIONS.flatMap(({ name }): [string, string][] => [
      [`only ${name}`, only[name]],
      [`all but ${name}`, allBut[name]],
    ]),
  ];
  const accountOf = new Map(named.map(([, memberId]) => [memberId, id()]));
  await db.insert(t.accounts).values(
    named.map(([name, memberId], i) => ({
      id: accountOf.get(memberId)!,
      name,
      email: `person-${i}@example.test`,
      emailVerified: true,
    })),
  );
  await db.insert(t.members).values(
    named.map(([name, memberId], i) => ({
      id: memberId,
      firstName: name,
      lastName: "Test",
      email: `person-${i}@example.test`,
      accountId: accountOf.get(memberId)!,
    })),
  );
  await db.insert(t.admins).values({ memberId: people.admin });

  const term = id();
  await db.insert(t.terms).values({
    id: term,
    name: "Spring 2027",
    startsOn: "2027-01-01",
    endsOn: "2027-06-30",
    isCurrent: true,
  });
  const type = id();
  await db
    .insert(t.accountTypes)
    .values({ id: type, name: "Made-up type", pluralName: "Made-up types" });
  await db.insert(t.memberAccountTypes).values(
    named.map(([, memberId]) => ({
      memberId,
      termId: term,
      accountTypeId: type,
    })),
  );

  // A role for each permission, and one for all the others.
  const roles = PERMISSIONS.flatMap(({ name }) => [
    { id: id(), name: `Only ${name}`, holder: only[name], has: [name] },
    {
      id: id(),
      name: `All but ${name}`,
      holder: allBut[name],
      has: PERMISSIONS.map((p) => p.name).filter((p) => p !== name),
    },
  ]);
  await db
    .insert(t.roles)
    .values(roles.map((r) => ({ id: r.id, name: r.name })));
  await db
    .insert(t.rolePermissions)
    .values(
      roles.flatMap((r) =>
        r.has.map((permission) => ({ roleId: r.id, permission })),
      ),
    );
  await db
    .insert(t.grants)
    .values(
      roles.map((r) => ({ roleId: r.id, termId: term, memberId: r.holder })),
    );

  const [group, otherGroup, board] = [id(), id(), id()];
  await db.insert(t.groups).values([
    { id: group, name: "First group" },
    { id: otherGroup, name: "Second group" },
    { id: board, name: "Board", isExecutiveBoard: true },
  ]);
  const [position, otherPosition, boardPosition, suggestingPosition] = [
    id(),
    id(),
    id(),
    id(),
  ];
  await db.insert(t.positions).values([
    { id: position, groupId: group, name: "First position" },
    { id: otherPosition, groupId: otherGroup, name: "Second position" },
    { id: boardPosition, groupId: board, name: "Board position" },
    {
      id: suggestingPosition,
      groupId: otherGroup,
      name: "Suggesting position",
    },
  ]);
  await db.insert(t.positionHolders).values([
    { positionId: position, memberId: people.inGroup, termId: term },
    { positionId: otherPosition, memberId: people.inOtherGroup, termId: term },
    { positionId: boardPosition, memberId: people.onBoard, termId: term },
    {
      positionId: suggestingPosition,
      memberId: people.suggester,
      termId: term,
    },
  ]);

  const requirement = id();
  await db.insert(t.requirements).values({
    id: requirement,
    name: "Service",
    color: "blue",
    kind: "count",
  });
  await db
    .insert(t.requirementTerms)
    .values({ requirementId: requirement, termId: term });

  const [calendar, otherCalendar] = [id(), id()];
  await db.insert(t.calendars).values([
    { id: calendar, name: "First calendar", color: "blue" },
    { id: otherCalendar, name: "Second calendar", color: "green" },
  ]);
  await db.insert(t.calendarEditors).values([
    { calendarId: calendar, memberId: people.editor },
    { calendarId: otherCalendar, memberId: people.otherEditor },
  ]);
  // Members may suggest events, and the suggesting position may on the first calendar.
  await db
    .insert(t.chapterSettings)
    .values({ name: "suggestingEvents", value: "true" });
  await db
    .insert(t.calendarSuggesters)
    .values({ calendarId: calendar, positionId: suggestingPosition });

  // Two of each event, run by different people: one still to come and one over.
  // A third is only for the first group.
  const events = {
    coming: id(),
    otherComing: id(),
    past: id(),
    otherPast: id(),
    forGroup: id(),
  };
  const event = (
    eventId: string,
    organiserMemberId: string,
    first: boolean,
    starts: number,
  ) => ({
    id: eventId,
    title: "Beach cleanup",
    calendarId: first ? calendar : otherCalendar,
    organiserMemberId,
    startsAt: hours(starts),
    endsAt: hours(starts + 2),
    volunteerChairs: 3,
  });
  await db.insert(t.events).values([
    event(events.coming, people.organiser, true, 24),
    event(events.otherComing, people.otherOrganiser, false, 24),
    event(events.past, people.organiser, true, -24),
    event(events.otherPast, people.otherOrganiser, false, -24),
    {
      ...event(events.forGroup, people.otherOrganiser, false, 24),
      whoCanSee: { accountTypeIds: [], groupIds: [group], positionIds: [] },
    },
  ]);
  await db.insert(t.eventChairs).values(
    [events.coming, events.past].map((eventId) => ({
      eventId,
      memberId: people.chair,
    })),
  );
  await db.insert(t.eventSignUps).values(
    [events.coming, events.past].map((eventId) => ({
      eventId,
      memberId: people.goer,
    })),
  );

  return {
    db,
    tables,
    people,
    only,
    allBut,
    accountOf,
    term,
    type,
    group,
    otherGroup,
    board,
    position,
    otherPosition,
    boardPosition,
    requirement,
    calendar,
    otherCalendar,
    events,
    hours,
    /** Where uploads are kept. */
    r2: createFakeR2({ now }),
    /** How HQ keeps a link's token. */
    sha256: (token: string) => createHash("sha256").update(token).digest("hex"),
    /** The link in an email that turns emails like it off. */
    unsubscribe: (memberId: string, kind: SettingKind) =>
      unsubscribeToken(memberId, kind),
    is: eq,
    isOneOf: inArray,
    /** What HQ gives someone who scanned an event's code just now. */
    pass: (eventId: string, memberId: string, key: string) =>
      makePass(eventId, memberId, key, TODAY),
    /** The code an organiser's screen shows now, for typing in. */
    typed: (eventId: string, key: string) =>
      typedCodes([{ id: eventId, key }], codeStep(TODAY)).get(eventId)!,
  };
}
