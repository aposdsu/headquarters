// Acceptance tests for announcements, server side: who may post, who is in
// each audience, the notifications, scheduling through one scheduled_job row,
// editing and deleting. Vitest + PGlite. The screens are in announcements.spec.ts
// (Playwright); with the feature switch off the pages are in
// announcements.switches-off.spec.ts. Banners and pop-ups are in announcements-banners-popups.test.ts, announcements-banners.spec.ts and announcements-popups.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts      an "announcements" entry; featureForPath says
//                                "announcements" for /announcements and /announcements/manage
//   server/actions/announcements.ts   (permission "post-announcements", feature "announcements")
//     postAnnouncement(db, actor, input) -> data { id }
//     updateAnnouncement(db, actor, { id, ...input })
//     postScheduledAnnouncementNow(db, actor, { id })   posts a scheduled one at once
//     deleteAnnouncement(db, actor, { id })
//     input: {
//       text: string                        required, no formatting
//       imageFileId?: string                a confirmed stored file of kind "announcement-image"
//                                           that the actor uploaded
//       audience: { kind: "everyone" }
//               | { kind: "executive-board" }
//               | { kind: "account-types", accountTypeIds: string[] }
//               | { kind: "custom", accountTypeIds?, groupIds?, positionIds?, memberIds?: string[] }
//       priority?: "standard" | "important" ("standard" when left out)
//       postAt?: "YYYY-MM-DDTHH:mm"         wall-clock time in the chapter's time zone, on a
//                                           quarter hour and not in the past; left out: post now
//     }
//     Field errors: audience "Choose at least one account type." (none ticked) or
//     "Choose who it's for." (custom with nothing chosen); postAt for a time off the
//     quarter hour or in the past.
//   server/announcements.ts
//     listAnnouncements(db, viewerMemberId, { search? }) -> [{ id, text }]   posted ones the
//         viewer may read, newest first; search matches text, poster and audience
//     listScheduledAnnouncements(db, actor) -> [{ id, text, postsAt: Date }]   the poster's
//         view of announcements waiting for their time
//   Every action writes one audit_log entry whose action starts with "announcements.".
//   Posting notifies each member of the audience once, in category "announcements"
//   (the notifications table), with priority "standard" or "important" and exec_board
//   true for an executive-board announcement. A scheduled announcement is exactly one
//   scheduled_job row until its time, which the real job handlers
//   (server/jobs/handlers.ts) carry out when processOutbox runs it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const qstash = vi.hoisted(() => ({
  published: [] as {
    url: string;
    body: { job?: string };
    delaySeconds: number;
  }[],
}));

// What the actions hand to QStash is recorded instead of sent.
vi.mock("../../server/jobs/qstash.ts", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getQStash: () => ({
    async publish(m: {
      url: string;
      body: { job?: string };
      delaySeconds?: number;
    }) {
      qstash.published.push({ delaySeconds: 0, ...m });
    },
    async verify() {
      return true;
    },
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  qstash.published.length = 0;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

// Noon in the chapter's time zone (America/Los_Angeles, UTC-8 in February).
const NOW = new Date("2027-02-10T20:00:00Z");

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const oldTerm = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  await insert(s.featureSwitches, { name: "announcements", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const member = (typeId?: string) =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    }).then(async (m) => {
      if (typeId) {
        await insert(s.memberAccountTypes, {
          memberId: m.id,
          termId: term.id,
          accountTypeId: typeId,
        });
      }
      return m;
    });
  const accountType = (name: string, sortOrder = 0) =>
    insert(s.accountTypes, { name, pluralName: name, sortOrder });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };

  const boardGroup = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const boardPosition = await insert(s.positions, {
    groupId: boardGroup.id,
    name: "President",
  });
  const onBoard = async (termId = term.id) => {
    const m = await member();
    await db
      .insert(s.positionHolders)
      .values({ positionId: boardPosition.id, memberId: m.id, termId });
    return m;
  };
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };

  const actions = await load("@root/server/actions/announcements.ts");
  const reads = await load("@root/server/announcements.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const { handlers } = await load("@root/server/jobs/handlers.ts");
  const { TZDate } = await load("@date-fns/tz");
  const { getChapterSettings } = await load("@root/server/chapter-settings.ts");
  const timeZone = (await getChapterSettings(db)).timeZone as string;
  /** The instant a wall-clock time is in the chapter's time zone. */
  const at = (wall: string) => {
    const [d, t2] = wall.split("T");
    const [y, mo, da] = d!.split("-").map(Number);
    const [h, mi] = t2!.split(":").map(Number);
    return new Date(new TZDate(y, mo! - 1, da, h, mi, 0, timeZone).getTime());
  };

  const poster = await grantedOnly("post-announcements");
  const actor = { memberId: poster.id };
  const post = (over: Record<string, unknown> = {}, who = actor) =>
    actions.postAnnouncement(db, who, {
      text: "Chapter meeting moved to Thursday.",
      audience: { kind: "everyone" },
      ...over,
    });

  const rows = async (query: string, ...params: unknown[]) =>
    (await db.$client.query(query, params)).rows as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The announcement notifications a member has, newest first. */
  const noticesFor = (memberId: string) =>
    rows(
      "select * from notifications where member_id = $1 and category = 'announcements' order by created_at desc",
      memberId,
    );
  const jobs = () => rows("select * from scheduled_job order by created_at");
  const seen = async (viewerId: string) =>
    (await reads.listAnnouncements(db, viewerId, {})).map(
      (a: { text: string }) => a.text,
    ) as string[];
  const runJobsAt = async (when: Date) => {
    clock.pinClock(when);
    const [job] = await jobs();
    await outbox.processOutbox(db, handlers, { forJob: job?.key });
  };

  return {
    ...t,
    s,
    clock,
    insert,
    term,
    oldTerm,
    member,
    accountType,
    grantedOnly,
    onBoard,
    admin,
    boardGroup,
    boardPosition,
    poster,
    actor,
    post,
    actions,
    reads,
    rows,
    noticesFor,
    jobs,
    seen,
    runJobsAt,
    at,
    outbox,
    handlers,
  };
}

describe("who can post", () => {
  it("Confirm the permission is named Post announcements and no permission is called Send announcements", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const labels = (PERMISSIONS as { label: string }[]).map((p) => p.label);
    expect(labels).toContain("Post announcements");
    expect(labels).not.toContain("Send announcements");
  });

  it("Confirm a member without Post announcements is refused by every announcement action", async () => {
    const w = await world();
    const plain = await w.member();
    const made = await w.post();
    expect(made.ok).toBe(true);
    const id = made.data.id as string;
    const who = { memberId: plain.id };
    const refusals = [
      await w.post({}, who),
      await w.actions.updateAnnouncement(w.db, who, {
        id,
        text: "Changed",
        audience: { kind: "everyone" },
      }),
      await w.actions.deleteAnnouncement(w.db, who, { id }),
      await w.actions.postScheduledAnnouncementNow(w.db, who, { id }),
    ];
    for (const r of refusals)
      expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(await w.seen(plain.id)).toEqual([
      "Chapter meeting moved to Thursday.",
    ]);
  });

  it("Confirm nobody signed out can post", async () => {
    const w = await world();
    const r = await w.actions.postAnnouncement(w.db, null, {
      text: "Hello",
      audience: { kind: "everyone" },
    });
    expect(r).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm with the announcements switch off every action answers not found and posts nothing", async () => {
    const w = await world();
    await w.db.$client.query(
      "update feature_switch set state = 'off' where name = 'announcements'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const r = await w.post();
    expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.rows("select 1 from notifications")).toHaveLength(0);
  });
});

describe("posting", () => {
  it("Confirm a post with text, an image and an audience shows to the audience only and notifies each of them once", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const inA = await w.member(actives.id);
    const inB = await w.member(actives.id);
    const outside = await w.member(alumni.id);
    const file = await w.insert(w.s.storedFiles, {
      key: `announcement-image/${Math.random()}`,
      bucket: "test",
      kind: "announcement-image",
      size: 1200,
      contentType: "image/webp",
      uploadedBy: w.poster.id,
      confirmedAt: new Date(),
      belongsToType: "announcement",
      belongsToId: "pending",
    });

    const r = await w.post({
      text: "Rush week flyer is up.",
      imageFileId: file.id,
      audience: { kind: "account-types", accountTypeIds: [actives.id] },
    });
    expect(r.ok).toBe(true);

    expect(await w.seen(inA.id)).toEqual(["Rush week flyer is up."]);
    expect(await w.seen(inB.id)).toEqual(["Rush week flyer is up."]);
    expect(await w.seen(outside.id)).toEqual([]);
    expect(await w.noticesFor(inA.id)).toHaveLength(1);
    expect(await w.noticesFor(inB.id)).toHaveLength(1);
    expect(await w.noticesFor(outside.id)).toHaveLength(0);
  });

  it("Confirm an image that isn't the poster's confirmed announcement image is refused", async () => {
    const w = await world();
    const other = await w.member();
    const base = {
      key: "x",
      bucket: "test",
      size: 1200,
      contentType: "image/webp",
      belongsToType: "announcement",
      belongsToId: "pending",
    };
    const theirs = await w.insert(w.s.storedFiles, {
      ...base,
      key: `announcement-image/${Math.random()}`,
      kind: "announcement-image",
      uploadedBy: other.id,
      confirmedAt: new Date(),
    });
    const wrongKind = await w.insert(w.s.storedFiles, {
      ...base,
      key: `profile-photo/${Math.random()}`,
      kind: "profile-photo",
      uploadedBy: w.poster.id,
      confirmedAt: new Date(),
    });
    const unconfirmed = await w.insert(w.s.storedFiles, {
      ...base,
      key: `announcement-image/${Math.random()}`,
      kind: "announcement-image",
      uploadedBy: w.poster.id,
    });
    for (const file of [theirs, wrongKind, unconfirmed]) {
      const r = await w.post({ imageFileId: file.id });
      expect(r.ok).toBe(false);
    }
    expect(await w.rows("select 1 from notifications")).toHaveLength(0);
  });

  it("Confirm Everyone reaches every member, whatever their account type, and the poster's announcement is listed newest first", async () => {
    const w = await world();
    const alumni = await w.accountType("Alumni");
    const alum = await w.member(alumni.id);
    const bare = await w.member();
    await w.post({ text: "First" });
    w.clock.pinClock(new Date(NOW.getTime() + 60_000));
    await w.post({ text: "Second" });
    expect(await w.seen(alum.id)).toEqual(["Second", "First"]);
    expect(await w.seen(bare.id)).toEqual(["Second", "First"]);
  });

  it("Confirm Some account types with none ticked is refused with 'Choose at least one account type.'", async () => {
    const w = await world();
    const r = await w.post({
      audience: { kind: "account-types", accountTypeIds: [] },
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(JSON.stringify(r.fieldErrors)).toContain(
      "Choose at least one account type.",
    );
  });

  it("Confirm Something else with nothing chosen is refused with 'Choose who it's for.'", async () => {
    const w = await world();
    const r = await w.post({ audience: { kind: "custom" } });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(JSON.stringify(r.fieldErrors)).toContain("Choose who it's for.");
  });

  it("Confirm Something else reaches the people of a group, a position and a chosen member, each person once", async () => {
    const w = await world();
    const board = await w.onBoard();
    const alone = await w.member();
    const extra = await w.member();
    const outside = await w.member();
    const r = await w.post({
      audience: {
        kind: "custom",
        groupIds: [w.boardGroup.id],
        positionIds: [w.boardPosition.id],
        memberIds: [alone.id, board.id],
      },
    });
    expect(r.ok).toBe(true);
    expect(await w.noticesFor(board.id)).toHaveLength(1);
    expect(await w.noticesFor(alone.id)).toHaveLength(1);
    expect(await w.noticesFor(extra.id)).toHaveLength(0);
    expect(await w.noticesFor(outside.id)).toHaveLength(0);
    expect(await w.seen(outside.id)).toEqual([]);
  });

  it("Confirm an executive board announcement is seen, notified and found only by this term's board and the admins, with the Exec board mark on the notice", async () => {
    const w = await world();
    const board = await w.onBoard();
    const formerBoard = await w.onBoard(w.oldTerm.id);
    const admin = await w.admin();
    const plain = await w.member();
    const chair = await w.grantedOnly("post-announcements");
    const r = await w.post({
      text: "Budget draft is ready.",
      audience: { kind: "executive-board" },
    });
    expect(r.ok).toBe(true);

    for (const who of [board, admin]) {
      expect(await w.seen(who.id)).toEqual(["Budget draft is ready."]);
      const [notice] = await w.noticesFor(who.id);
      expect(notice.exec_board).toBe(true);
    }
    for (const who of [formerBoard, plain, chair]) {
      expect(await w.seen(who.id)).toEqual([]);
      expect(await w.noticesFor(who.id)).toHaveLength(0);
      expect(
        await w.reads.listAnnouncements(w.db, who.id, { search: "budget" }),
      ).toEqual([]);
    }
    expect(
      await w.reads.listAnnouncements(w.db, board.id, { search: "budget" }),
    ).toHaveLength(1);
  });

  it("Confirm Important is carried to the notification and Standard is the start", async () => {
    const w = await world();
    const reader = await w.member();
    await w.post({ text: "Plain news" });
    w.clock.pinClock(new Date(NOW.getTime() + 60_000));
    await w.post({ text: "Big news", priority: "important" });
    const notices = await w.noticesFor(reader.id);
    expect(notices.map((n) => n.priority)).toEqual(["important", "standard"]);
    expect(notices.every((n) => n.exec_board === false)).toBe(true);
  });

  it("Confirm search narrows to the text, the poster or the audience, and shows only what the viewer may read", async () => {
    const w = await world();
    const reader = await w.member();
    const board = await w.onBoard();
    const actives = await w.accountType("Actives");
    await w.member(actives.id);
    await w.post({ text: "Car wash on Saturday" });
    await w.post({
      text: "Bake sale",
      audience: { kind: "account-types", accountTypeIds: [actives.id] },
    });
    await w.post({
      text: "Budget vote",
      audience: { kind: "executive-board" },
    });
    const find = async (who: string, search: string) =>
      (await w.reads.listAnnouncements(w.db, who, { search })).map(
        (a: { text: string }) => a.text,
      );
    expect(await find(reader.id, "car wash")).toEqual(["Car wash on Saturday"]);
    expect(await find(reader.id, "Person1")).toEqual(["Car wash on Saturday"]);
    expect(await find(board.id, "budget")).toEqual(["Budget vote"]);
    expect(await find(reader.id, "budget")).toEqual([]);
    expect(await find(reader.id, "nothing like this")).toEqual([]);
  });

  it("Confirm a post is one audit entry and the same text posted by two members stays two announcements", async () => {
    const w = await world();
    const second = await w.grantedOnly("post-announcements");
    const a = await w.post({ text: "Same" });
    const b = await w.post({ text: "Same" }, { memberId: second.id });
    expect(a.data.id).not.toBe(b.data.id);
    const audit = await w.rows(
      "select 1 from audit_log where action like 'announcements.%'",
    );
    expect(audit).toHaveLength(2);
  });
});

describe("scheduling", () => {
  it("Confirm a time that isn't on a quarter hour, or already passed, is refused", async () => {
    const w = await world();
    for (const postAt of ["2027-02-12T09:10", "2027-02-10T11:45"]) {
      const r = await w.post({ postAt });
      expect(r.ok, postAt).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(Object.keys(r.fieldErrors).join(",")).toContain("postAt");
    }
    expect(await w.jobs()).toHaveLength(0);
  });

  it("Confirm a scheduled announcement is one scheduled_job row at its slot, handed to QStash with that delay when due within 7 days, and nobody sees or is told before", async () => {
    const w = await world();
    const reader = await w.member();
    const r = await w.post({
      text: "Spring social",
      postAt: "2027-02-12T09:00",
    });
    expect(r.ok).toBe(true);

    const jobs = await w.jobs();
    expect(jobs).toHaveLength(1);
    expect(new Date(jobs[0]!.run_at).toISOString()).toBe(
      w.at("2027-02-12T09:00").toISOString(),
    );
    const handed = qstash.published.filter((p) => p.body?.job === jobs[0]!.key);
    expect(handed).toHaveLength(1);
    expect(handed[0]!.delaySeconds).toBe(
      (w.at("2027-02-12T09:00").getTime() - NOW.getTime()) / 1000,
    );

    expect(await w.seen(reader.id)).toEqual([]);
    expect(await w.noticesFor(reader.id)).toHaveLength(0);
    const scheduled = await w.reads.listScheduledAnnouncements(w.db, w.actor);
    expect(scheduled.map((a: { text: string }) => a.text)).toEqual([
      "Spring social",
    ]);
  });

  it("Confirm a scheduled announcement more than 7 days away waits in the database for the daily sweep", async () => {
    const w = await world();
    await w.post({ text: "Far away", postAt: "2027-02-20T09:00" });
    const [job] = await w.jobs();
    expect(job).toBeTruthy();
    expect(job!.handed_over_at).toBeNull();
    expect(
      qstash.published.filter((p) => p.body?.job === job!.key),
    ).toHaveLength(0);
  });

  it("Confirm it posts and notifies at its time and not before, and running the job again posts nothing twice", async () => {
    const w = await world();
    const reader = await w.member();
    await w.post({ text: "Spring social", postAt: "2027-02-12T09:00" });

    await w.runJobsAt(
      new Date(w.at("2027-02-12T09:00").getTime() - 15 * 60_000),
    );
    expect(await w.seen(reader.id)).toEqual([]);
    expect(await w.noticesFor(reader.id)).toHaveLength(0);

    await w.runJobsAt(w.at("2027-02-12T09:00"));
    expect(await w.seen(reader.id)).toEqual(["Spring social"]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);

    await w.runJobsAt(w.at("2027-02-12T09:15"));
    await w.runJobsAt(w.at("2027-02-12T09:30"));
    expect(await w.seen(reader.id)).toEqual(["Spring social"]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
    expect(await w.reads.listScheduledAnnouncements(w.db, w.actor)).toEqual([]);
  });

  it("Confirm editing a scheduled announcement updates the same scheduled_job row and the old time no longer posts it", async () => {
    const w = await world();
    const reader = await w.member();
    const made = await w.post({
      text: "Spring social",
      postAt: "2027-02-12T09:00",
    });
    const [before] = await w.jobs();

    const edited = await w.actions.updateAnnouncement(w.db, w.actor, {
      id: made.data.id,
      text: "Spring social, now at the park",
      audience: { kind: "everyone" },
      postAt: "2027-02-13T10:30",
    });
    expect(edited.ok).toBe(true);

    const after = await w.jobs();
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(before!.id);
    expect(new Date(after[0]!.run_at).toISOString()).toBe(
      w.at("2027-02-13T10:30").toISOString(),
    );

    await w.runJobsAt(w.at("2027-02-12T09:00"));
    expect(await w.seen(reader.id)).toEqual([]);
    await w.runJobsAt(w.at("2027-02-13T10:30"));
    expect(await w.seen(reader.id)).toEqual(["Spring social, now at the park"]);
  });

  it("Confirm Post now posts a scheduled announcement at once on its one row, and its old time never posts it again", async () => {
    const w = await world();
    const reader = await w.member();
    const made = await w.post({
      text: "Spring social",
      postAt: "2027-02-12T09:00",
    });

    const r = await w.actions.postScheduledAnnouncementNow(w.db, w.actor, {
      id: made.data.id,
    });
    expect(r.ok).toBe(true);
    expect(await w.seen(reader.id)).toEqual(["Spring social"]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
    expect(await w.jobs()).toHaveLength(1);

    await w.runJobsAt(w.at("2027-02-12T09:00"));
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
    expect(await w.seen(reader.id)).toEqual(["Spring social"]);

    const again = await w.actions.postScheduledAnnouncementNow(w.db, w.actor, {
      id: made.data.id,
    });
    expect(again.ok).toBe(false);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
  });

  it("Confirm deleting a scheduled announcement stops it from posting and tells nobody", async () => {
    const w = await world();
    const reader = await w.member();
    const made = await w.post({
      text: "Spring social",
      postAt: "2027-02-12T09:00",
    });
    const gone = await w.actions.deleteAnnouncement(w.db, w.actor, {
      id: made.data.id,
    });
    expect(gone.ok).toBe(true);
    await w.runJobsAt(w.at("2027-02-12T09:00"));
    expect(await w.seen(reader.id)).toEqual([]);
    expect(await w.noticesFor(reader.id)).toHaveLength(0);
  });
});

describe("editing and deleting", () => {
  it("Confirm editing a posted announcement changes it for everyone and notifies nobody again", async () => {
    const w = await world();
    const reader = await w.member();
    const made = await w.post({ text: "Meeting at 6" });
    expect(await w.noticesFor(reader.id)).toHaveLength(1);

    const r = await w.actions.updateAnnouncement(w.db, w.actor, {
      id: made.data.id,
      text: "Meeting at 7",
      audience: { kind: "everyone" },
      priority: "important",
    });
    expect(r.ok).toBe(true);
    expect(await w.seen(reader.id)).toEqual(["Meeting at 7"]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
    expect(r.data.notified).toBe(0);
  });

  it("Confirm deleting an announcement removes it for everyone and notifies nobody", async () => {
    const w = await world();
    const reader = await w.member();
    const made = await w.post({ text: "Meeting at 6" });
    const before = (await w.rows("select 1 from notifications")).length;
    const r = await w.actions.deleteAnnouncement(w.db, w.actor, {
      id: made.data.id,
    });
    expect(r.ok).toBe(true);
    expect(await w.seen(reader.id)).toEqual([]);
    expect(await w.seen(w.poster.id)).toEqual([]);
    expect(
      (await w.rows("select 1 from notifications")).length,
    ).toBeLessThanOrEqual(before);
    const again = await w.actions.deleteAnnouncement(w.db, w.actor, {
      id: made.data.id,
    });
    expect(again).toEqual({ ok: false, error: "not-found" });
  });
});

describe("adding people to a posted announcement", () => {
  type World = Awaited<ReturnType<typeof world>>;
  const toTypes = (...types: { id: string }[]) => ({
    kind: "account-types",
    accountTypeIds: types.map((t) => t.id),
  });
  const BANNER = {
    bannerText: "Rush week starts Monday",
    bannerTone: "urgent",
    bannerUntil: "2027-02-12T09:00",
  };
  const edit = async (
    w: World,
    id: string,
    over: Record<string, unknown>,
    who = w.actor,
  ) => {
    const r = await w.actions.updateAnnouncement(w.db, who, {
      id,
      text: "Chapter meeting moved to Thursday.",
      ...over,
    });
    expect(r.ok).toBe(true);
    return r.data.notified as number;
  };
  /** How many announcement notices each of these members has. */
  const counts = async (w: World, ...members: { id: string }[]) => {
    const all: number[] = [];
    for (const m of members) all.push((await w.noticesFor(m.id)).length);
    return all;
  };
  /** Accepts the invitation: neither push nor email goes to someone who hasn't. */
  const joins = async (w: World, memberId: string) => {
    const accountId = `user-${memberId}`;
    await w.insert(w.s.accounts, {
      id: accountId,
      name: "Test Person",
      email: `${accountId}@example.test`,
    });
    await w.rows(
      "update members set account_id = $2 where id = $1",
      memberId,
      accountId,
    );
  };
  const phone = (w: World, memberId: string) =>
    w.insert(w.s.pushSubscriptions, {
      memberId,
      endpoint: `https://push.example.test/${memberId}`,
      p256dh: "key",
      auth: "auth",
    });
  const chooses = (
    w: World,
    memberId: string,
    channel: "push" | "email",
    enabled: boolean,
  ) =>
    w.db
      .insert(w.s.notificationChoices)
      .values({ memberId, kind: "announcement", channel, enabled });
  /** The kinds of push and email waiting to go out for a member. */
  const queuedFor = async (w: World, memberId: string) =>
    (
      await w.rows(
        "select o.kind from outbox o join notifications n on n.id::text = o.payload->>'notificationId' where n.member_id = $1 order by o.kind",
        memberId,
      )
    ).map((r) => r.kind as string);

  it("Confirm the people an edit adds are told as posting would tell them, and nobody else is, and changing only the words tells nobody", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const first = await w.member(actives.id);
    const added = await w.member(alumni.id);
    const quiet = await w.member(alumni.id);
    await joins(w, added.id);
    await joins(w, quiet.id);
    await phone(w, added.id);
    await chooses(w, added.id, "push", true);
    await chooses(w, added.id, "email", true);
    await phone(w, quiet.id);
    const made = await w.post({ audience: toTypes(actives) });
    const id = made.data.id as string;
    const joinedLater = await w.member(actives.id);

    expect(
      await edit(w, id, { text: "New words", audience: toTypes(actives) }),
    ).toBe(0);
    expect(await counts(w, first, joinedLater, added)).toEqual([1, 0, 0]);

    expect(await edit(w, id, { audience: toTypes(actives, alumni) })).toBe(2);
    expect(await counts(w, first, joinedLater, added, quiet)).toEqual([
      1, 0, 1, 1,
    ]);
    const [mine] = await w.noticesFor(added.id);
    const [theirs] = await w.noticesFor(first.id);
    expect(mine!.key).toBe(`announcement:${id}:${added.id}`);
    expect(mine!.parts).toEqual(theirs!.parts);
    expect(await queuedFor(w, added.id)).toEqual([
      "notification-email",
      "push",
    ]);
    expect(await queuedFor(w, quiet.id)).toEqual([]);
  });

  it("Confirm the poster, the officer saving, and anyone taken off and added back are never told, even once their notice is gone", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const first = await w.member(actives.id);
    const told = await w.member(alumni.id);
    const officer = await w.grantedOnly("post-announcements");
    for (const m of [w.poster, officer]) {
      await w.insert(w.s.memberAccountTypes, {
        memberId: m.id,
        termId: w.term.id,
        accountTypeId: alumni.id,
      });
    }
    const made = await w.post({ audience: toTypes(actives, alumni) });
    const id = made.data.id as string;
    await w.rows("delete from notifications");

    const who = { memberId: officer.id };
    expect(await edit(w, id, { audience: toTypes(actives) }, who)).toBe(0);
    expect(await edit(w, id, { audience: toTypes(actives, alumni) }, who)).toBe(
      0,
    );
    expect(await counts(w, first, told, w.poster, officer)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("Confirm a poster and a saving officer added by an edit are left out of those told", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    await w.member(actives.id);
    const added = await w.member(alumni.id);
    const officer = await w.grantedOnly("post-announcements");
    for (const m of [w.poster, officer]) {
      await w.insert(w.s.memberAccountTypes, {
        memberId: m.id,
        termId: w.term.id,
        accountTypeId: alumni.id,
      });
    }
    const made = await w.post({ audience: toTypes(actives) });
    const notified = await edit(
      w,
      made.data.id,
      { audience: toTypes(actives, alumni) },
      { memberId: officer.id },
    );
    expect(notified).toBe(1);
    expect(await counts(w, added, w.poster, officer)).toEqual([1, 0, 0]);
  });

  it("Confirm an Urgent banner pushes to the people added whatever they chose, but not once it has ended", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const parents = await w.accountType("Parents");
    await w.member(actives.id);
    const during = await w.member(alumni.id);
    const after = await w.member(parents.id);
    for (const m of [during, after]) {
      await joins(w, m.id);
      await phone(w, m.id);
      await chooses(w, m.id, "push", false);
    }
    const made = await w.post({ audience: toTypes(actives), ...BANNER });
    const id = made.data.id as string;

    await edit(w, id, { audience: toTypes(actives, alumni), ...BANNER });
    expect(await queuedFor(w, during.id)).toEqual(["push"]);

    w.clock.pinClock(new Date("2027-02-13T20:00:00Z"));
    expect(
      await edit(w, id, { audience: toTypes(actives, alumni, parents) }),
    ).toBe(1);
    expect(await counts(w, after)).toEqual([1]);
    expect(await queuedFor(w, after.id)).toEqual([]);
  });

  it("Confirm editing one still scheduled tells nobody until it posts, then everyone once, however often its job runs", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const first = await w.member(actives.id);
    const added = await w.member(alumni.id);
    const made = await w.post({
      audience: toTypes(actives),
      postAt: "2027-02-12T09:00",
    });
    expect(
      await edit(w, made.data.id, {
        audience: toTypes(actives, alumni),
        postAt: "2027-02-12T09:00",
      }),
    ).toBe(0);
    expect(await counts(w, first, added)).toEqual([0, 0]);

    await w.runJobsAt(w.at("2027-02-12T09:00"));
    await w.runJobsAt(w.at("2027-02-12T09:15"));
    expect(await counts(w, first, added)).toEqual([1, 1]);
  });
});

describe("two positions with one name", () => {
  it("Confirm an announcement's row writes a position with its group when another has the same name, even when only one is chosen, and just the name of one nobody else in the chapter has", async () => {
    const w = await world();
    const holder = await w.member();
    const position = async (group: string, name = "Warden", more = {}) => {
      const g = await w.insert(w.s.groups, { name: group });
      const p = await w.insert(w.s.positions, {
        groupId: g.id,
        name,
        ...more,
      });
      await w.insert(w.s.positionHolders, {
        positionId: p.id,
        memberId: holder.id,
        termId: w.term.id,
      });
      return p.id as string;
    };
    const east = await position("East House");
    const west = await position("West House");
    const porter = await position("North House", "Porter");
    // A deleted one of the same name isn't another one in the chapter.
    await position("Old House", "Porter", { deletedAt: NOW });
    const rowFor = async (text: string, positionIds: string[]) => {
      const r = await w.post({
        text,
        audience: { kind: "custom", positionIds },
      });
      expect(r.ok).toBe(true);
      const rows = await w.reads.listAnnouncements(w.db, holder.id, {});
      return rows.find((a: { text: string }) => a.text === text)!
        .audienceLine as string;
    };

    // The server keeps no order for the two.
    expect([
      "Warden (East House), Warden (West House)",
      "Warden (West House), Warden (East House)",
    ]).toContain(await rowFor("Both wardens", [east, west]));
    expect(await rowFor("One warden", [east])).toBe("Warden (East House)");
    expect(await rowFor("The porter", [porter])).toBe("Porter");
  });
});
