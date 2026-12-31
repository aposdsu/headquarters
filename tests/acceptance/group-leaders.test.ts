// Acceptance tests for who leads a group, server side. A group can be led by one
// position on the executive board, and whoever holds it is part of the group
// without holding a position in it.
//
// The interface these tests build to, beyond what's there already:
//   server/actions/groups.ts
//     updateGroup { groupId, ledByPositionId }   a position's id, or null for
//                   nobody; left out, the leader stays as it is
//     createGroup { name, ledByPositionId? }
//   A position that isn't a live one on the executive board is refused under
//   the field "ledByPositionId".
// Everything else is read the way the app already reads it: audiences,
// permissions, budgets, chats, group email and the audit log.
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { createChapterChat } from "@/server/actions/chapter-chats.ts";
import {
  addHolders,
  createGroup,
  deleteGroup,
  removeHolder,
  updateGroup,
} from "@/server/actions/groups.ts";
import { disablePosition } from "@/server/actions/position-changes.ts";
import { chooseLeaders } from "@/server/actions/setup.ts";
import { listAnnouncements, audienceMembers } from "@/server/announcements.ts";
import {
  canSeeCalendar,
  heldToday,
  reachedMembers,
  reachesMember,
} from "@/server/audience.ts";
import { listBudgets } from "@/server/budgets.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  announcements,
  auditLog,
  budgets,
  calendarAudiences,
  calendarEditors,
  calendars,
  chatMembers,
  chapterSettings,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  signInMethods,
  taskAudiences,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { coveredMembers, groupEmailChoices } from "@/server/group-email.ts";
import {
  executiveBoardChange,
  listGroups,
  officerIds,
} from "@/server/groups.ts";
import { can, loadAccess, loadTermAccess } from "@/server/permissions/check.ts";
import { loadPermissionSources } from "@/server/permissions/sources.ts";
import { listOwnTasks, taskAudience } from "@/server/tasks.ts";
import { createTestDb } from "../support/db.ts";

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

const SERVICE = "https://messages.test";
const IN_FALL = new Date("2026-10-01T20:00:00Z");
const IN_SPRING = new Date("2027-02-10T20:00:00Z");

/** A refusal whose words are these, as a whole. */
const refused = (words: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { "": [words] },
});
const GIVERS = (group: string) =>
  refused(
    `Only someone who can change permissions can do this, because ${group} lets whoever is part of it change them.\nAsk an admin to do it.`,
  );
const LAST_ADMIN = refused(
  "The app can't do this. Ann Lee is the only person who can change permissions.\nMake someone else an admin first.",
);

let t: Awaited<ReturnType<typeof createTestDb>>;
let w: Awaited<ReturnType<typeof world>>;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  const service = createStandIn({ start: null, now: () => Date.now() });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) =>
    service.fetch(new Request(input, init)),
  );
  clearSwitchCache();
  pinClock(IN_SPRING);
  t = await createTestDb();
  w = await world();
});
afterEach(async () => {
  await settled();
  unpinClock();
  clearSwitchCache();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await t.close();
});

const one = async <T>(rows: Promise<T[]>) => (await rows)[0]!;

/**
 * Two terms; an executive board with two positions; two committees; an admin,
 * and an officer who manages groups but can't change permissions. Ann holds
 * VP Service and Cal holds VP Fellowship in both terms.
 */
async function world() {
  const db = t.db;
  await db
    .insert(featureSwitches)
    .values(
      [
        "groups-and-positions",
        "chapter-setup",
        "roles-and-grants",
        "ledger",
        "messages",
        "group-email",
        "announcements",
        "transitions",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });

  const term = async (
    name: string,
    startsOn: string,
    endsOn: string,
    isCurrent: boolean,
  ) =>
    (
      await one(
        db
          .insert(terms)
          .values({ name, startsOn, endsOn, isCurrent })
          .returning(),
      )
    ).id;
  const fall = await term("Fall 2026", "2026-08-24", "2026-12-18", false);
  const spring = await term("Spring 2027", "2027-01-19", "2027-05-14", true);

  const group = async (name: string, isExecutiveBoard = false) =>
    (
      await one(
        db.insert(groups).values({ name, isExecutiveBoard }).returning(),
      )
    ).id;
  const board = await group("Executive Board", true);
  const service = await group("Service Committee");
  const fellowship = await group("Fellowship Committee");

  const position = async (groupId: string, name: string) =>
    (await one(db.insert(positions).values({ groupId, name }).returning())).id;
  const vpService = await position(board, "VP Service");
  const vpFellowship = await position(board, "VP Fellowship");
  const chair = await position(service, "Service Chair");
  const scribe = await position(service, "Scribe");
  const host = await position(fellowship, "Host");

  const member = async (firstName: string) => {
    const email = `${firstName.toLowerCase()}@example.test`;
    const accountId = randomUUID();
    await db
      .insert(accounts)
      .values({ id: accountId, name: `${firstName} Lee`, email });
    await db.insert(signInMethods).values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: "never-signs-in",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { id } = await one(
      db
        .insert(members)
        .values({ firstName, lastName: "Lee", email, accountId })
        .returning({ id: members.id }),
    );
    return id;
  };

  const hold = (positionId: string, memberId: string, termId = spring) =>
    db.insert(positionHolders).values({ positionId, memberId, termId });

  const ada = await member("Ada");
  await db.insert(admins).values({ memberId: ada });
  const olive = await member("Olive");
  const ann = await member("Ann");
  const cal = await member("Cal");
  for (const termId of [fall, spring]) {
    await hold(vpService, ann, termId);
    await hold(vpFellowship, cal, termId);
  }

  /** A new role with these permissions, granted to one target for a term. */
  const grant = async (
    name: string,
    permissions: string[],
    to: {
      groupId?: string;
      positionId?: string;
      memberId?: string;
    },
    termId = spring,
  ) => {
    const role = await one(db.insert(roles).values({ name }).returning());
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role.id, permission })),
      );
    await db.insert(grants).values({ roleId: role.id, termId, ...to });
    return role.id;
  };
  await grant("Runs groups", ["manage-groups-and-positions"], {
    memberId: olive,
  });

  return {
    fall,
    spring,
    board,
    service,
    fellowship,
    vpService,
    vpFellowship,
    chair,
    scribe,
    host,
    ada: { memberId: ada },
    olive: { memberId: olive },
    ann,
    cal,
    member,
    hold,
    grant,
  };
}

/** Sets who leads a group, which must be saved. */
async function lead(groupId: string, positionId: string | null, actor = w.ada) {
  const result = await updateGroup(t.db, actor, {
    groupId,
    ledByPositionId: positionId,
  });
  expect(result, "the leader is saved").toMatchObject({ ok: true });
  await settled();
}

const forGroup = (groupId: string) => [
  { accountTypeId: null, groupId, positionId: null, memberId: null },
];

/** Who something for this group reaches, today or in a given term. */
async function reaches(groupId: string, termId?: string) {
  const audience = forGroup(groupId);
  const found = termId
    ? await reachedMembers(t.db, audience, termId)
    : await reachedMembers(t.db, audience, ...(await heldToday(t.db)));
  return found.sort();
}

const times = (ids: string[], id: string) => ids.filter((x) => x === id).length;

/** The audit log's sentences about who leads a group. */
async function leaderEntries() {
  const rows = await t.db.select().from(auditLog).orderBy(asc(auditLog.at));
  return rows.filter((r) => /the leader of|without a leader/i.test(r.summary));
}

const holdersOf = async (positionId: string) =>
  (
    await t.db
      .select()
      .from(positionHolders)
      .where(
        and(
          eq(positionHolders.positionId, positionId),
          eq(positionHolders.termId, w.spring),
        ),
      )
  )
    .map((r) => r.memberId)
    .sort();

// ---------------------------------------------------------------------------

describe("whoever leads a group is part of it", () => {
  it("Confirm the leader sees the committee's calendar and what's only for the committee, can edit a calendar it edits, and is reached once, also when holding a position in it", async () => {
    const bea = await w.member("Bea");
    await w.hold(w.chair, bea);
    const calendar = await one(
      t.db
        .insert(calendars)
        .values({ name: "Service nights", color: "blue" })
        .returning(),
    );
    await t.db
      .insert(calendarAudiences)
      .values({ calendarId: calendar.id, groupId: w.service });
    await t.db
      .insert(calendarEditors)
      .values({ calendarId: calendar.id, groupId: w.service });

    await lead(w.service, w.vpService);

    const access = await loadAccess(t.db, w.ann);
    expect(
      canSeeCalendar(access, { audience: forGroup(w.service) }),
      "the committee's calendar",
    ).toBe(true);
    expect(reachesMember(access, forGroup(w.service))).toBe(true);
    expect([...access.editsCalendarIds]).toContain(calendar.id);
    expect(await reaches(w.service)).toEqual([w.ann, bea].sort());
    expect(await reaches(w.fellowship), "no other group").toEqual([]);

    await w.hold(w.scribe, w.ann);
    expect(times(await reaches(w.service), w.ann)).toBe(1);
  });

  it("Confirm a task for the committee is on the leader's list and counts them once, also when holding a position in it", async () => {
    const task = await one(
      t.db
        .insert(tasks)
        .values({
          title: "Log service hours",
          termId: w.spring,
          dueOn: "2027-03-01",
        })
        .returning(),
    );
    await t.db
      .insert(taskAudiences)
      .values({ taskId: task.id, groupId: w.service });

    await lead(w.service, w.vpService);
    const mine = async () =>
      (await listOwnTasks(t.db, w.ann, { termId: w.spring })).todo.map(
        (r) => r.title,
      );
    expect(await mine()).toEqual(["Log service hours"]);
    expect(await taskAudience(t.db, task.id)).toEqual([w.ann]);

    await w.hold(w.scribe, w.ann);
    expect(await mine()).toEqual(["Log service hours"]);
    expect(await taskAudience(t.db, task.id)).toEqual([w.ann]);
  });

  it("Confirm an announcement for the committee reaches its leader once", async () => {
    const audience = {
      kind: "custom" as const,
      accountTypeIds: [],
      groupIds: [w.service],
      positionIds: [],
      memberIds: [],
    };
    const posted = await one(
      t.db
        .insert(announcements)
        .values({
          postedBy: w.ada.memberId,
          text: "Food bank on Saturday",
          audience,
          postedAt: IN_SPRING,
        })
        .returning(),
    );
    await lead(w.service, w.vpService);
    expect(await audienceMembers(t.db, audience), "as leader alone").toEqual([
      w.ann,
    ]);
    await w.hold(w.scribe, w.ann);

    const listed = await listAnnouncements(t.db, w.ann, {});
    expect(listed.map((a) => a.id)).toEqual([posted.id]);
    expect(await audienceMembers(t.db, audience)).toEqual([w.ann]);
    expect(await listAnnouncements(t.db, w.cal, {})).toEqual([]);
  });

  it("Confirm a group email to the committee covers its leader once, and the picker counts them once", async () => {
    const bea = await w.member("Bea");
    await w.hold(w.chair, bea);
    await lead(w.service, w.vpService);
    const sender = await loadAccess(t.db, w.ada.memberId);
    const names = async () =>
      (await coveredMembers(t.db, sender, { groupIds: [w.service] })).map(
        (m) => m.name,
      );
    expect(await names(), "as leader alone").toEqual(["Ann Lee", "Bea Lee"]);

    await w.hold(w.scribe, w.ann);
    expect(await names()).toEqual(["Ann Lee", "Bea Lee"]);
    const choice = (await groupEmailChoices(t.db, sender)).find(
      (c) => c.id === w.service,
    )!;
    expect(choice.members).toBe(2);
  });

  it("Confirm the committee's chat adds its leader when the leader is set, and swaps them when the position changes hands", async () => {
    const bea = await w.member("Bea");
    await w.hold(w.chair, bea);
    const ben = await w.member("Ben");
    const chat = randomUUID();
    expect(
      await createChapterChat(t.db, w.ada, {
        id: chat,
        name: "Service chat",
        accountTypeIds: [],
        groupIds: [w.service],
        positionIds: [],
        adminMemberId: bea,
      }),
    ).toMatchObject({ ok: true });
    await settled();
    const inChat = async () =>
      (
        await t.db
          .select({ id: chatMembers.memberId })
          .from(chatMembers)
          .where(and(eq(chatMembers.chatId, chat), isNull(chatMembers.leftAt)))
      )
        .map((m) => m.id)
        .sort();
    expect(await inChat()).not.toContain(w.ann);

    await lead(w.service, w.vpService);
    expect(await inChat()).toEqual([w.ann, bea].sort());

    expect(
      await removeHolder(t.db, w.ada, {
        positionId: w.vpService,
        termId: w.spring,
        memberId: w.ann,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await addHolders(t.db, w.ada, {
        positionId: w.vpService,
        termId: w.spring,
        memberIds: [ben],
      }),
    ).toMatchObject({ ok: true });
    await settled();
    expect(await inChat()).toEqual([ben, bea].sort());
  });

  it("Confirm leading a committee makes nobody an officer and puts nobody among its holders", async () => {
    const bea = await w.member("Bea");
    await w.hold(w.chair, bea);
    await lead(w.service, w.vpService);
    expect(await reaches(w.service)).toEqual([w.ann, bea].sort());

    const committee = (await listGroups(t.db, w.spring)).find(
      (g) => g.id === w.service,
    )!;
    expect(committee.positions.flatMap((p) => p.holderIds)).toEqual([bea]);
    expect((await officerIds(t.db, w.spring)).sort()).toEqual(
      [w.ann, w.cal].sort(),
    );

    // Marking the committee as the board: only its holders become officers.
    const change = await executiveBoardChange(t.db, w.service, w.spring);
    expect(change.startIds).toEqual([bea]);
    expect(change.stopIds.sort()).toEqual([w.ann, w.cal].sort());
  });
});

describe("roles and budgets", () => {
  it("Confirm a role granted to the committee gives its leader the permission, listed once with the committee's role when they also hold a position in it", async () => {
    await w.grant("Committee money", ["manage-the-ledger"], {
      groupId: w.service,
    });
    await lead(w.service, w.vpService);
    expect(can(await loadAccess(t.db, w.ann), "manage-the-ledger")).toBe(true);
    expect(can(await loadAccess(t.db, w.cal), "manage-the-ledger")).toBe(false);

    const lines = async () =>
      (await loadPermissionSources(t.db, w.ann)).permissions.find(
        (p) => p.permission === "manage-the-ledger",
      )!.sources;
    expect(await lines()).toMatchObject([
      { kind: "role", roleName: "Committee money", termName: "Spring 2027" },
    ]);

    await w.hold(w.scribe, w.ann);
    expect(await lines()).toMatchObject([
      { holder: { kind: "group", name: "Service Committee" } },
    ]);
  });

  it("Confirm the leader sees a committee budget its chair can see, and doesn't see one its chair can't", async () => {
    const budget = async (name: string, holdersCanSee: boolean, id: string) =>
      (
        await one(
          t.db
            .insert(budgets)
            .values({
              termId: w.spring,
              groupId: id,
              name,
              cents: 50_000,
              holdersCanSee,
            })
            .returning(),
        )
      ).id;
    const seen = await budget("Service Committee", true, w.service);
    await budget("Fellowship Committee", false, w.fellowship);
    await lead(w.service, w.vpService);
    await lead(w.fellowship, w.vpService);

    const list = await listBudgets(
      t.db,
      await loadAccess(t.db, w.ann),
      w.spring,
    );
    expect(list.map((b) => b.id)).toEqual([seen]);
    expect(
      await listBudgets(t.db, await loadAccess(t.db, w.cal), w.spring),
    ).toEqual([]);
  });
});

describe("the position changing hands", () => {
  it("Confirm the old holder loses what the committee gave them and the new one gets it with the position's own permissions", async () => {
    await w.grant("Committee money", ["manage-the-ledger"], {
      groupId: w.service,
    });
    await w.grant("Posts", ["post-announcements"], {
      positionId: w.vpService,
    });
    const ben = await w.member("Ben");
    await lead(w.service, w.vpService);
    const has = async (id: string) => {
      const access = await loadAccess(t.db, id);
      return {
        money: can(access, "manage-the-ledger"),
        posts: can(access, "post-announcements"),
        committee: reachesMember(access, forGroup(w.service)),
      };
    };
    const all = { money: true, posts: true, committee: true };
    const none = { money: false, posts: false, committee: false };
    expect(await has(w.ann)).toEqual(all);
    expect(await has(ben)).toEqual(none);

    await removeHolder(t.db, w.ada, {
      positionId: w.vpService,
      termId: w.spring,
      memberId: w.ann,
    });
    await addHolders(t.db, w.ada, {
      positionId: w.vpService,
      termId: w.spring,
      memberIds: [ben],
    });
    expect(await has(w.ann)).toEqual(none);
    expect(await has(ben)).toEqual(all);
    expect(await reaches(w.service)).toEqual([ben]);
  });

  it("Confirm a finished hand-over moves the committee to next term's holder at the same moment as the position's permissions", async () => {
    await w.grant("Committee money", ["manage-the-ledger"], {
      groupId: w.service,
    });
    await w.grant("Posts", ["post-announcements"], {
      positionId: w.vpService,
    });
    await lead(w.service, w.vpService);
    const next = await one(
      t.db
        .insert(terms)
        .values({
          name: "Fall 2027",
          startsOn: "2027-08-23",
          endsOn: "2027-12-17",
        })
        .returning(),
    );
    const ben = await w.member("Ben");
    await w.hold(w.vpService, ben, next.id);
    expect(await reaches(w.service), "before the hand-over").toEqual([w.ann]);

    const task = await one(
      t.db
        .insert(tasks)
        .values({
          title: "Hand-over",
          termId: next.id,
          dueOn: "2027-08-23",
          how: "transition",
        })
        .returning(),
    );
    await t.db.insert(positionTransitions).values({
      positionId: w.vpService,
      fromTermId: w.spring,
      toTermId: next.id,
      taskId: task.id,
      completedAt: IN_SPRING,
    });

    expect(await reaches(w.service)).toEqual([ben]);
    const [gained, lost] = [
      await loadAccess(t.db, ben),
      await loadAccess(t.db, w.ann),
    ];
    expect(can(gained, "manage-the-ledger")).toBe(true);
    expect(can(gained, "post-announcements")).toBe(true);
    expect(can(lost, "manage-the-ledger")).toBe(false);
    expect(can(lost, "post-announcements")).toBe(false);
  });
});

describe("past terms", () => {
  it("Confirm changing or clearing the leader now leaves who led the committee in a past term, with its budget and permissions", async () => {
    // It's fall: VP Service leads.
    await t.db
      .update(terms)
      .set({ isCurrent: false })
      .where(eq(terms.id, w.spring));
    await t.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.id, w.fall));
    pinClock(IN_FALL);
    await w.grant(
      "Committee money",
      ["manage-the-ledger"],
      { groupId: w.service },
      w.fall,
    );
    const budget = await one(
      t.db
        .insert(budgets)
        .values({
          termId: w.fall,
          groupId: w.service,
          name: "Service Committee",
          cents: 50_000,
        })
        .returning(),
    );
    await lead(w.service, w.vpService);
    expect(await reaches(w.service)).toEqual([w.ann]);

    // It's spring: the lead changes.
    await t.db
      .update(terms)
      .set({ isCurrent: false })
      .where(eq(terms.id, w.fall));
    await t.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.id, w.spring));
    pinClock(IN_SPRING);
    const inFall = async () => {
      const access = await loadTermAccess(t.db, [w.fall], [w.ann, w.cal]);
      return {
        reached: await reaches(w.service, w.fall),
        annHadMoney: can(access(w.fall, w.ann), "manage-the-ledger"),
        calHadMoney: can(access(w.fall, w.cal), "manage-the-ledger"),
        annBudgets: (
          await listBudgets(t.db, await loadAccess(t.db, w.ann), w.fall)
        ).map((b) => b.id),
      };
    };
    const asItWas = {
      reached: [w.ann],
      annHadMoney: true,
      calHadMoney: false,
      annBudgets: [budget.id],
    };
    expect(await inFall(), "still true once the term is over").toEqual(asItWas);

    await lead(w.service, w.vpFellowship);
    expect(await reaches(w.service)).toEqual([w.cal]);
    expect(await inFall(), "after a change").toEqual(asItWas);

    await lead(w.service, null);
    expect(await reaches(w.service)).toEqual([]);
    expect(await inFall(), "after clearing").toEqual(asItWas);
  });

  it("Confirm setting a first leader now doesn't put them into a past term", async () => {
    await lead(w.service, w.vpService);
    expect(await reaches(w.service)).toEqual([w.ann]);
    expect(await reaches(w.service, w.fall)).toEqual([]);
  });
});

describe("only someone who can change permissions changes who else can, through a leader too", () => {
  it("Confirm someone who can't change permissions is refused setting, changing or clearing a leader of a committee that can, and nothing is saved", async () => {
    await w.grant("Keeps permissions", ["change-permissions"], {
      groupId: w.service,
    });
    const tryToLead = (positionId: string | null) =>
      updateGroup(t.db, w.olive, {
        groupId: w.service,
        ledByPositionId: positionId,
      });

    expect(await tryToLead(w.vpService)).toEqual(GIVERS("Service Committee"));
    expect(await reaches(w.service)).toEqual([]);

    await lead(w.service, w.vpService);
    const entries = (await leaderEntries()).length;
    for (const positionId of [w.vpFellowship, null]) {
      expect(await tryToLead(positionId)).toEqual(GIVERS("Service Committee"));
      expect(await reaches(w.service)).toEqual([w.ann]);
    }
    expect((await leaderEntries()).length, "nothing logged").toBe(entries);
  });

  it("Confirm someone who can't change permissions may set, change and clear a leader of a committee that can't", async () => {
    await lead(w.service, w.vpService, w.olive);
    await lead(w.service, w.vpFellowship, w.olive);
    expect(await reaches(w.service)).toEqual([w.cal]);
    await lead(w.service, null, w.olive);
    expect(await reaches(w.service)).toEqual([]);
  });

  it("Confirm someone who can't change permissions can't give or take away a position that leads a committee that can, disable it, delete the committee or mark another board", async () => {
    await w.grant("Keeps permissions", ["change-permissions"], {
      groupId: w.service,
    });
    await lead(w.service, w.vpService);
    const ben = await w.member("Ben");

    for (const result of [
      await addHolders(t.db, w.olive, {
        positionId: w.vpService,
        termId: w.spring,
        memberIds: [ben],
      }),
      await removeHolder(t.db, w.olive, {
        positionId: w.vpService,
        termId: w.spring,
        memberId: w.ann,
      }),
      await disablePosition(t.db, w.olive, {
        positionId: w.vpService,
        holderIds: [w.ann],
      }),
      await deleteGroup(t.db, w.olive, { groupId: w.service }),
      await updateGroup(t.db, w.olive, {
        groupId: w.fellowship,
        isExecutiveBoard: true,
      }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: "invalid-input" });
      expect(JSON.stringify(result)).toContain(
        "Only someone who can change permissions can do this",
      );
    }
    expect(await holdersOf(w.vpService)).toEqual([w.ann]);
    expect(await reaches(w.service)).toEqual([w.ann]);
  });

  it("Confirm the only person who can change permissions, through the committee they lead, can't be locked out by any change to who leads it", async () => {
    await w.grant("Keeps permissions", ["change-permissions"], {
      groupId: w.service,
    });
    await lead(w.service, w.vpService);
    // No admins left: Ann, as leader, is the only one.
    await w.grant("Runs groups too", ["manage-groups-and-positions"], {
      memberId: w.ann,
    });
    await t.db.delete(admins);
    const ann = { memberId: w.ann };
    // Nobody holds it, so leading from it would leave no one to change them.
    const vacant = await one(
      t.db
        .insert(positions)
        .values({ groupId: w.board, name: "VP Alumni" })
        .returning(),
    );

    const attempts = {
      "clear the leader": () =>
        updateGroup(t.db, ann, {
          groupId: w.service,
          ledByPositionId: null,
        }),
      "change the leader": () =>
        updateGroup(t.db, ann, {
          groupId: w.service,
          ledByPositionId: vacant.id,
        }),
      "come off the leading position": () =>
        removeHolder(t.db, ann, {
          positionId: w.vpService,
          termId: w.spring,
          memberId: w.ann,
        }),
      "disable the leading position": () =>
        disablePosition(t.db, ann, {
          positionId: w.vpService,
          holderIds: [w.ann],
        }),
      "delete the committee": () =>
        deleteGroup(t.db, ann, { groupId: w.service }),
      "mark another executive board": () =>
        updateGroup(t.db, ann, {
          groupId: w.fellowship,
          isExecutiveBoard: true,
        }),
      "choose another board in setup": () =>
        chooseLeaders(t.db, ann, {
          groupId: w.fellowship,
          positionId: w.host,
        }),
    };
    for (const [what, attempt] of Object.entries(attempts)) {
      expect(await attempt(), what).toEqual(LAST_ADMIN);
      expect(await reaches(w.service), what).toEqual([w.ann]);
    }
  });
});

describe("a leading position that goes", () => {
  const board = {
    "disabling the position": () =>
      disablePosition(t.db, w.ada, {
        positionId: w.vpService,
        holderIds: [w.ann],
      }),
    "marking another group as the executive board": () =>
      updateGroup(t.db, w.ada, {
        groupId: w.fellowship,
        isExecutiveBoard: true,
      }),
    "making a new group the executive board": () =>
      createGroup(t.db, w.ada, {
        name: "New Board",
        isExecutiveBoard: true,
      }),
    "choosing another board in setup": () =>
      chooseLeaders(t.db, w.ada, {
        groupId: w.fellowship,
        positionId: w.host,
      }),
  };

  it.each(Object.keys(board) as (keyof typeof board)[])(
    "Confirm %s leaves every group it led without a leader, and says so in the audit log",
    async (how) => {
      const rush = await one(
        t.db.insert(groups).values({ name: "Rush Committee" }).returning(),
      );
      await w.grant("Committee money", ["manage-the-ledger"], {
        groupId: w.service,
      });
      await lead(w.service, w.vpService);
      await lead(rush.id, w.vpService);
      expect(await reaches(rush.id), "one position leads several").toEqual([
        w.ann,
      ]);

      expect(await board[how]()).toMatchObject({ ok: true });
      expect(await reaches(w.service)).toEqual([]);
      expect(await reaches(rush.id)).toEqual([]);
      expect(can(await loadAccess(t.db, w.ann), "manage-the-ledger")).toBe(
        false,
      );
      const said = (await leaderEntries()).map((e) => e.summary).join("\n");
      expect(said).toMatch(/left Service Committee without a leader/i);
      expect(said).toMatch(/left Rush Committee without a leader/i);

      // Cleared, not only ignored: the old board back doesn't bring it back.
      await updateGroup(t.db, w.ada, {
        groupId: w.board,
        isExecutiveBoard: true,
      });
      expect(await reaches(w.service)).toEqual([]);
    },
  );

  it("Confirm deleting a led committee takes what it gave its leader away", async () => {
    await w.grant("Committee money", ["manage-the-ledger"], {
      groupId: w.service,
    });
    await lead(w.service, w.vpService);
    await lead(w.fellowship, w.vpService);
    expect(can(await loadAccess(t.db, w.ann), "manage-the-ledger")).toBe(true);

    expect(
      await deleteGroup(t.db, w.ada, { groupId: w.service }),
    ).toMatchObject({ ok: true });
    const access = await loadAccess(t.db, w.ann);
    expect(can(access, "manage-the-ledger")).toBe(false);
    expect(reachesMember(access, forGroup(w.service))).toBe(false);
    expect(reachesMember(access, forGroup(w.fellowship))).toBe(true);
  });
});

describe("who can lead", () => {
  it("Confirm only a position on the executive board can lead, and the board itself has no leader", async () => {
    const gone = await one(
      t.db
        .insert(positions)
        .values({ groupId: w.board, name: "VP Gone", deletedAt: IN_SPRING })
        .returning(),
    );
    for (const positionId of [w.host, gone.id]) {
      expect(
        await updateGroup(t.db, w.ada, {
          groupId: w.service,
          ledByPositionId: positionId,
        }),
      ).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          ledByPositionId: [
            "That position isn't on the executive board anymore. Choose another one.",
          ],
        },
      });
    }
    await lead(w.service, w.vpService);
    const own = await updateGroup(t.db, w.ada, {
      groupId: w.board,
      ledByPositionId: w.vpService,
    });
    expect(own).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await reaches(w.board)).toEqual([w.ann, w.cal].sort());
    expect(await reaches(w.service)).toEqual([w.ann]);
  });
});

describe("the audit log", () => {
  it("Confirm every change of leader is logged with who made it, and saving the same leader again isn't", async () => {
    await lead(w.service, w.vpService);
    await lead(w.service, w.vpService);
    await lead(w.service, w.vpFellowship);
    await lead(w.service, null);
    const made = await createGroup(t.db, w.ada, {
      name: "Rush Committee",
      ledByPositionId: w.vpService,
    });
    expect(made).toMatchObject({ ok: true });
    expect(await reaches((made as { data: { id: string } }).data.id)).toEqual([
      w.ann,
    ]);

    const entries = await leaderEntries();
    const said = entries.map((e) => e.summary.replace(/\.$/, "").toLowerCase());
    // Sorted: the clock is held still, so the entries share one time.
    expect(said.sort()).toEqual([
      "left service committee without a leader",
      "made vp fellowship the leader of service committee",
      "made vp service the leader of rush committee",
      "made vp service the leader of service committee",
    ]);
    for (const e of entries) expect(e.actorMemberId).toBe(w.ada.memberId);
  });
});
