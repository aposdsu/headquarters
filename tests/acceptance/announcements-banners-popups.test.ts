// Acceptance tests for announcement banners and pop-ups, server side: what the
// post and edit actions accept, who each one reaches, when it is live, closing a
// banner and seeing pop-ups, and that nothing runs on a timer for a window.
// Vitest + PGlite. The screens are in announcements-banners.spec.ts and
// announcements-popups.spec.ts; with the feature switch off the pages are in
// announcements.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/actions/announcements.ts
//     postAnnouncement / updateAnnouncement take, besides what they took before,
//     flat fields named after the columns:
//       bannerText?: string        one line, 1 to 120 characters
//       bannerTone?: "urgent" | "warning" | "notice"
//       bannerFrom?: string | null "YYYY-MM-DDTHH:mm" wall-clock time in the chapter's zone, on a
//                                  quarter hour; null or left out means now
//       bannerUntil?: string       same shape, after the start and at most 30 days ahead
//       popupTitle?, popupText?, popupFrom?, popupUntil?   the pop-up's, the same way
//     A group is all or none: leave out every field of it for no banner (no pop-up).
//     Field errors come back under those keys (bannerText "Keep the banner text to 120
//     characters or fewer.", bannerUntil "Choose when the banner ends." and "A banner can show
//     for up to 30 days.", popupTitle "Give the pop-up a title.", popupUntil "Choose
//     when the pop-up ends." and "A pop-up can show for up to 30 days."). An edit
//     replaces the banner and the pop-up with what it holds, so leaving a group out
//     ends it.
//     A window counts from the posting time when its start is earlier, and a
//     scheduled announcement shows nothing before it posts.
//     closeBanner(db, actor, { announcementId })        any member; an announcement outside
//                                                       the caller's audience (or gone) is
//                                                       refused with "not-found"
//     markPopupsSeen(db, actor, { announcementIds })    any member; marks the ids in the list
//                                                       that are still theirs and skips the
//                                                       rest, refusing with "not-found" only
//                                                       when none is left
//   server/announcements.ts
//     liveBanners(db, access) -> [{ id, tone, text, execBoard, ... }]
//     unseenPopups(db, access) -> [{ id, title, text, execBoard, ... }]
//         both latest first, in the member's audience (the executive-board kind: this
//         term's board and the admins), with the window around the clock's now, and not
//         closed or seen. `access` comes from loadAccess(db, memberId).
//   announcement_dismissals holds one row per member and announcement, with
//   banner_closed_at and popup_seen_at.
// Time windows are read when a page loads: no scheduled_job row, QStash message or
// timer ever exists for them (the only job is a scheduled announcement's own).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const qstash = vi.hoisted(() => ({
  published: [] as { url: string; body: { job?: string } }[],
}));

// What the actions hand to QStash is recorded instead of sent.
vi.mock("../../server/jobs/qstash.ts", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getQStash: () => ({
    async publish(m: { url: string; body: { job?: string } }) {
      qstash.published.push(m);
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
const MINUTE = 60_000;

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
  const { loadAccess } = await load("@root/server/permissions/check.ts");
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
  const jobs = () => rows("select * from scheduled_job order by created_at");
  const noticesFor = (memberId: string) =>
    rows(
      "select * from notifications where member_id = $1 and category = 'announcements' order by created_at desc",
      memberId,
    );
  const sentence = (notice: Record<string, unknown>) =>
    (notice["parts"] as { text: string }[]).map((p) => p.text).join("");
  const runJobsAt = async (when: Date) => {
    clock.pinClock(when);
    const [job] = await jobs();
    await outbox.processOutbox(db, handlers, { forJob: job?.key });
  };

  /** What the shell loads for a member on a page: their live banners and unseen pop-ups, as of the clock. */
  const banners = async (memberId: string) =>
    reads.liveBanners(db, await loadAccess(db, memberId)) as Promise<
      { id: string; tone: string; text: string; execBoard: boolean }[]
    >;
  const popups = async (memberId: string) =>
    reads.unseenPopups(db, await loadAccess(db, memberId)) as Promise<
      { id: string; title: string; text: string; execBoard: boolean }[]
    >;
  const bannerIds = async (memberId: string) =>
    (await banners(memberId)).map((b) => b.id);
  const popupIds = async (memberId: string) =>
    (await popups(memberId)).map((p) => p.id);
  const dismissals = (announcementId: string, memberId: string) =>
    rows(
      "select * from announcement_dismissals where announcement_id = $1 and member_id = $2",
      announcementId,
      memberId,
    );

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
    poster,
    actor,
    post,
    actions,
    reads,
    rows,
    jobs,
    noticesFor,
    sentence,
    runJobsAt,
    at,
    banners,
    popups,
    bannerIds,
    popupIds,
    dismissals,
  };
}

const BANNER = {
  bannerText: "Rush week starts Monday",
  bannerTone: "urgent",
  bannerUntil: "2027-02-12T09:00",
};
const POPUP = {
  popupTitle: "Rush week",
  popupText: "Everything you need to know about rush week.",
  popupUntil: "2027-02-12T09:00",
};

describe("saving a banner and a pop-up", () => {
  it("Confirm posting saves the banner's and the pop-up's fields, a Show from left out starts now and one given is kept, and an announcement with neither saves none", async () => {
    const w = await world();
    const both = await w.post({
      ...BANNER,
      ...POPUP,
      popupFrom: "2027-02-11T09:00",
    });
    expect(both.ok).toBe(true);
    const [saved] = await w.rows(
      "select * from announcements where id = $1",
      both.data.id,
    );
    expect(saved).toMatchObject({
      banner_text: "Rush week starts Monday",
      banner_tone: "urgent",
      popup_title: "Rush week",
      popup_text: "Everything you need to know about rush week.",
    });
    expect(new Date(saved!.banner_from).toISOString()).toBe(NOW.toISOString());
    expect(new Date(saved!.banner_until).toISOString()).toBe(
      w.at("2027-02-12T09:00").toISOString(),
    );
    expect(new Date(saved!.popup_from).toISOString()).toBe(
      w.at("2027-02-11T09:00").toISOString(),
    );
    expect(new Date(saved!.popup_until).toISOString()).toBe(
      w.at("2027-02-12T09:00").toISOString(),
    );

    const plain = await w.post({ text: "Plain news" });
    const [none] = await w.rows(
      "select * from announcements where id = $1",
      plain.data.id,
    );
    for (const column of [
      "banner_text",
      "banner_tone",
      "banner_from",
      "banner_until",
      "popup_title",
      "popup_text",
      "popup_from",
      "popup_until",
    ]) {
      expect(none![column], column).toBeNull();
    }
  });

  it("Confirm a banner or a pop-up with a field wrong is refused under that field with its message, and nothing is posted or notified", async () => {
    const w = await world();
    await w.member();
    const cases: [Record<string, unknown>, string, string][] = [
      [
        { ...BANNER, bannerText: "x".repeat(121) },
        "bannerText",
        "Keep the banner text to 120 characters or fewer.",
      ],
      [
        { ...BANNER, bannerUntil: null },
        "bannerUntil",
        "Choose when the banner ends.",
      ],
      [
        { ...BANNER, bannerUntil: "2027-03-27T09:00" },
        "bannerUntil",
        "A banner can show for up to 30 days.",
      ],
      [
        { ...POPUP, popupTitle: "   " },
        "popupTitle",
        "Give the pop-up a title.",
      ],
      [
        { ...POPUP, popupUntil: null },
        "popupUntil",
        "Choose when the pop-up ends.",
      ],
      [
        { ...POPUP, popupUntil: "2027-03-27T09:00" },
        "popupUntil",
        "A pop-up can show for up to 30 days.",
      ],
    ];
    for (const [input, field, message] of cases) {
      const r = await w.post(input);
      expect(r.ok, message).toBe(false);
      expect(r.error, message).toBe("invalid-input");
      expect(Object.keys(r.fieldErrors), message).toContain(field);
      expect(JSON.stringify(r.fieldErrors), message).toContain(message);
    }

    // Ends before it starts, ends before a scheduled announcement posts, and a tone nobody offers.
    const endsFirst = await w.post({
      ...BANNER,
      bannerFrom: "2027-02-12T09:00",
      bannerUntil: "2027-02-11T09:00",
    });
    expect(endsFirst.ok).toBe(false);
    expect(Object.keys(endsFirst.fieldErrors)).toContain("bannerUntil");
    const neverShows = await w.post({
      ...BANNER,
      postAt: "2027-02-16T09:00",
      bannerUntil: "2027-02-12T09:00",
    });
    expect(neverShows.ok).toBe(false);
    expect(Object.keys(neverShows.fieldErrors)).toContain("bannerUntil");
    const oddTone = await w.post({ ...BANNER, bannerTone: "loud" });
    expect(oddTone.ok).toBe(false);

    expect(await w.rows("select 1 from announcements")).toHaveLength(0);
    expect(await w.rows("select 1 from notifications")).toHaveLength(0);
    expect(await w.jobs()).toHaveLength(0);

    // The edges that are fine: exactly 120 characters, and a window a few weeks long.
    const fine = await w.post({
      ...BANNER,
      bannerText: "x".repeat(120),
      bannerUntil: "2027-03-10T09:00",
    });
    expect(fine.ok).toBe(true);
  });
});

describe("when a banner and a pop-up are live", () => {
  it("Confirm a banner and a pop-up show from their Show from until their Until, checked by comparing the window with the clock when they are read", async () => {
    const w = await world();
    const reader = await w.member();
    const { data } = await w.post({
      ...BANNER,
      ...POPUP,
      bannerFrom: "2027-02-11T09:00",
      popupFrom: "2027-02-11T09:00",
    });
    const at = (wall: string, minutes: number) =>
      new Date(w.at(wall).getTime() + minutes * MINUTE);
    const steps: [Date, string[]][] = [
      [NOW, []],
      [at("2027-02-11T09:00", -1), []],
      [at("2027-02-11T09:00", 1), [data.id]],
      [at("2027-02-12T09:00", -1), [data.id]],
      [at("2027-02-12T09:00", 1), []],
    ];
    for (const [when, expected] of steps) {
      w.clock.pinClock(when);
      expect(await w.bannerIds(reader.id), when.toISOString()).toEqual(
        expected,
      );
      expect(await w.popupIds(reader.id), when.toISOString()).toEqual(expected);
    }
  });

  it("Confirm a Show from left out shows at once, and a Show from earlier than the posting counts from the posting", async () => {
    const w = await world();
    const reader = await w.member();
    const now = await w.post({ ...BANNER, ...POPUP });
    const earlier = await w.post({
      ...BANNER,
      ...POPUP,
      bannerFrom: "2027-02-09T09:00",
      popupFrom: "2027-02-09T09:00",
    });
    expect(earlier.ok).toBe(true);
    expect((await w.bannerIds(reader.id)).toSorted()).toEqual(
      [now.data.id, earlier.data.id].toSorted(),
    );
    expect((await w.popupIds(reader.id)).toSorted()).toEqual(
      [now.data.id, earlier.data.id].toSorted(),
    );

    // A scheduled announcement's window starts when it posts, not before, even
    // when its Show from has long passed; Post now starts it at once.
    const later = await w.post({
      text: "Scheduled news",
      ...BANNER,
      ...POPUP,
      bannerFrom: "2027-02-10T12:00",
      popupFrom: "2027-02-10T12:00",
      bannerUntil: "2027-02-14T09:00",
      popupUntil: "2027-02-14T09:00",
      postAt: "2027-02-12T09:00",
    });
    expect(later.ok).toBe(true);
    w.clock.pinClock(w.at("2027-02-11T09:00"));
    expect(await w.bannerIds(reader.id)).not.toContain(later.data.id);
    expect(await w.popupIds(reader.id)).not.toContain(later.data.id);
    await w.runJobsAt(w.at("2027-02-12T09:00"));
    expect(await w.bannerIds(reader.id)).toContain(later.data.id);
    expect(await w.popupIds(reader.id)).toContain(later.data.id);

    const sooner = await w.post({
      text: "Posted early",
      ...BANNER,
      ...POPUP,
      bannerUntil: "2027-02-14T09:00",
      popupUntil: "2027-02-14T09:00",
      postAt: "2027-02-13T09:00",
    });
    w.clock.pinClock(w.at("2027-02-12T10:00"));
    expect(await w.bannerIds(reader.id)).not.toContain(sooner.data.id);
    const posted = await w.actions.postScheduledAnnouncementNow(w.db, w.actor, {
      id: sooner.data.id,
    });
    expect(posted.ok).toBe(true);
    expect(await w.bannerIds(reader.id)).toContain(sooner.data.id);
    expect(await w.popupIds(reader.id)).toContain(sooner.data.id);
  });

  it("Confirm no scheduled job, QStash message or other timer exists for a banner's or a pop-up's windows, when posting, scheduling, editing or letting them end", async () => {
    const w = await world();
    const reader = await w.member();

    const immediate = await w.post({ ...BANNER, ...POPUP });
    expect(immediate.ok).toBe(true);
    await w.actions.updateAnnouncement(w.db, w.actor, {
      id: immediate.data.id,
      text: "Chapter meeting moved to Thursday.",
      audience: { kind: "everyone" },
      ...BANNER,
      bannerTone: "notice",
      bannerUntil: "2027-02-13T09:00",
    });
    expect(await w.jobs()).toHaveLength(0);
    expect(qstash.published).toHaveLength(0);

    // A scheduled announcement has its own posting job, and nothing more.
    const scheduled = await w.post({
      text: "Scheduled news",
      ...BANNER,
      ...POPUP,
      bannerUntil: "2027-02-14T09:00",
      popupUntil: "2027-02-14T09:00",
      postAt: "2027-02-12T09:00",
    });
    expect(scheduled.ok).toBe(true);
    expect((await w.jobs()).map((j) => j.key)).toEqual([
      `announcement:${scheduled.data.id}`,
    ]);
    await w.actions.updateAnnouncement(w.db, w.actor, {
      id: scheduled.data.id,
      text: "Scheduled news",
      audience: { kind: "everyone" },
      ...POPUP,
      popupUntil: "2027-02-15T09:00",
      postAt: "2027-02-12T09:00",
    });
    expect(await w.jobs()).toHaveLength(1);

    // Posting, then every window ending, runs nothing and leaves no job behind.
    await w.runJobsAt(w.at("2027-02-12T09:00"));
    await w.runJobsAt(w.at("2027-02-20T09:00"));
    expect((await w.jobs()).map((j) => j.key)).toEqual([
      `announcement:${scheduled.data.id}`,
    ]);
    expect(await w.bannerIds(reader.id)).toEqual([]);
    expect(await w.popupIds(reader.id)).toEqual([]);
  });

  it("Confirm banners and pop-ups come latest first", async () => {
    const w = await world();
    const reader = await w.member();
    const ids: string[] = [];
    for (const [i, title] of ["First", "Second", "Third"].entries()) {
      w.clock.pinClock(new Date(NOW.getTime() + i * MINUTE));
      const r = await w.post({
        text: `${title} news`,
        ...BANNER,
        ...POPUP,
        popupTitle: title,
        bannerUntil: "2027-02-14T09:00",
        popupUntil: "2027-02-14T09:00",
      });
      ids.push(r.data.id);
    }
    w.clock.pinClock(new Date(NOW.getTime() + 10 * MINUTE));
    expect(await w.bannerIds(reader.id)).toEqual(ids.toReversed());
    expect((await w.popups(reader.id)).map((p) => p.title)).toEqual([
      "Third",
      "Second",
      "First",
    ]);
  });
});

describe("who a banner and a pop-up reach", () => {
  it("Confirm only the audience gets them, read when they are shown, so a member who joins the account type later gets them too", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const inside = await w.member(actives.id);
    const outside = await w.member(alumni.id);
    const bare = await w.member();
    const toActives = await w.post({
      ...BANNER,
      ...POPUP,
      audience: { kind: "account-types", accountTypeIds: [actives.id] },
    });
    const toAll = await w.post({ ...BANNER, ...POPUP });

    expect((await w.bannerIds(inside.id)).toSorted()).toEqual(
      [toActives.data.id, toAll.data.id].toSorted(),
    );
    expect(await w.popupIds(outside.id)).toEqual([toAll.data.id]);
    expect(await w.bannerIds(bare.id)).toEqual([toAll.data.id]);

    // A member holds one account type a term, so joining Actives is a move.
    await w.rows(
      "update member_account_types set account_type_id = $1 where member_id = $2 and term_id = $3",
      actives.id,
      outside.id,
      w.term.id,
    );
    expect(await w.bannerIds(outside.id)).toContain(toActives.data.id);
    expect(await w.popupIds(outside.id)).toContain(toActives.data.id);
  });

  it("Confirm an executive board banner and pop-up reach only this term's board and the admins, say they are for the executive board, and nobody else gets them", async () => {
    const w = await world();
    const board = await w.onBoard();
    const formerBoard = await w.onBoard(w.oldTerm.id);
    const admin = await w.admin();
    const plain = await w.member();
    const chair = await w.grantedOnly("post-announcements");
    const { data } = await w.post({
      text: "Budget draft is ready.",
      audience: { kind: "executive-board" },
      ...BANNER,
      ...POPUP,
    });

    for (const who of [board, admin]) {
      expect(await w.bannerIds(who.id)).toEqual([data.id]);
      expect(await w.popupIds(who.id)).toEqual([data.id]);
      expect((await w.banners(who.id))[0]!.execBoard).toBe(true);
      expect((await w.popups(who.id))[0]!.execBoard).toBe(true);
    }
    for (const who of [formerBoard, plain, chair]) {
      expect(await w.bannerIds(who.id)).toEqual([]);
      expect(await w.popupIds(who.id)).toEqual([]);
    }
  });
});

describe("closing a banner", () => {
  it("Confirm closing a banner hides it for that member only, keeps it closed, leaves the pop-up unseen, and closing twice changes nothing", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const { data } = await w.post({ ...BANNER, ...POPUP });

    const closed = await w.actions.closeBanner(
      w.db,
      { memberId: a.id },
      {
        announcementId: data.id,
      },
    );
    expect(closed.ok).toBe(true);
    expect(await w.bannerIds(a.id)).toEqual([]);
    expect(await w.bannerIds(b.id)).toEqual([data.id]);
    expect(await w.popupIds(a.id)).toEqual([data.id]);
    const [row] = await w.dismissals(data.id, a.id);
    expect(row.banner_closed_at).not.toBeNull();
    expect(row.popup_seen_at).toBeNull();

    const again = await w.actions.closeBanner(
      w.db,
      { memberId: a.id },
      {
        announcementId: data.id,
      },
    );
    expect(again.ok).toBe(true);
    expect(await w.dismissals(data.id, a.id)).toHaveLength(1);
    expect(await w.bannerIds(a.id)).toEqual([]);
    // Far later, in a window that is still open, it has not come back.
    w.clock.pinClock(new Date(NOW.getTime() + 20 * 60 * MINUTE));
    expect(await w.bannerIds(a.id)).toEqual([]);
  });

  it("Confirm a member outside the audience, or asking about an announcement that isn't there, is refused with not found and nothing is recorded", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const outside = await w.member(alumni.id);
    const plain = await w.member();
    const board = await w.onBoard();
    const mine = await w.post({
      ...BANNER,
      audience: { kind: "account-types", accountTypeIds: [actives.id] },
    });
    const forBoard = await w.post({
      ...BANNER,
      audience: { kind: "executive-board" },
    });

    const refusals = [
      await w.actions.closeBanner(
        w.db,
        { memberId: outside.id },
        {
          announcementId: mine.data.id,
        },
      ),
      await w.actions.closeBanner(
        w.db,
        { memberId: plain.id },
        {
          announcementId: forBoard.data.id,
        },
      ),
      await w.actions.closeBanner(
        w.db,
        { memberId: plain.id },
        {
          announcementId: crypto.randomUUID(),
        },
      ),
    ];
    for (const r of refusals)
      expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.rows("select 1 from announcement_dismissals")).toHaveLength(
      0,
    );

    const fine = await w.actions.closeBanner(
      w.db,
      { memberId: board.id },
      {
        announcementId: forBoard.data.id,
      },
    );
    expect(fine.ok).toBe(true);
  });

  it("Confirm nobody signed out can close a banner or mark a pop-up seen, and with the announcements switch off both answer not found", async () => {
    const w = await world();
    const reader = await w.member();
    const { data } = await w.post({ ...BANNER, ...POPUP });
    expect(
      await w.actions.closeBanner(w.db, null, { announcementId: data.id }),
    ).toEqual({ ok: false, error: "not-signed-in" });
    expect(
      await w.actions.markPopupsSeen(w.db, null, {
        announcementIds: [data.id],
      }),
    ).toEqual({ ok: false, error: "not-signed-in" });

    await w.db.$client.query(
      "update feature_switch set state = 'off' where name = 'announcements'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const who = { memberId: reader.id };
    expect(
      await w.actions.closeBanner(w.db, who, { announcementId: data.id }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(
      await w.actions.markPopupsSeen(w.db, who, { announcementIds: [data.id] }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await w.rows("select 1 from announcement_dismissals")).toHaveLength(
      0,
    );
  });
});

describe("seeing pop-ups", () => {
  it("Confirm marking pop-ups seen records each one for that member only, whichever ones were paged to, and they never show to them again", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const ids: string[] = [];
    for (const [i, title] of ["One", "Two", "Three"].entries()) {
      w.clock.pinClock(new Date(NOW.getTime() + i * MINUTE));
      ids.push(
        (
          await w.post({
            text: `${title} news`,
            ...BANNER,
            ...POPUP,
            popupTitle: title,
          })
        ).data.id,
      );
    }
    w.clock.pinClock(new Date(NOW.getTime() + 10 * MINUTE));

    const first = await w.actions.markPopupsSeen(
      w.db,
      { memberId: a.id },
      {
        announcementIds: [ids[2]!],
      },
    );
    expect(first.ok).toBe(true);
    expect(await w.popupIds(a.id)).toEqual([ids[1], ids[0]]);

    const rest = await w.actions.markPopupsSeen(
      w.db,
      { memberId: a.id },
      {
        announcementIds: [ids[2]!, ids[1]!, ids[0]!],
      },
    );
    expect(rest.ok).toBe(true);
    expect(await w.popupIds(a.id)).toEqual([]);
    expect(await w.popupIds(b.id)).toEqual(ids.toReversed());
    for (const id of ids) {
      const [row] = await w.dismissals(id, a.id);
      expect(row.popup_seen_at, id).not.toBeNull();
      // Seeing a pop-up doesn't close the same announcement's banner.
      expect(row.banner_closed_at, id).toBeNull();
    }
    expect(await w.bannerIds(a.id)).toHaveLength(3);
    // Much later, with the windows still open, they stay seen.
    w.clock.pinClock(new Date(NOW.getTime() + 20 * 60 * MINUTE));
    expect(await w.popupIds(a.id)).toEqual([]);
  });

  it("Confirm marking a pop-up seen for an announcement outside the audience is refused with not found and records nothing for it", async () => {
    const w = await world();
    const actives = await w.accountType("Actives");
    const alumni = await w.accountType("Alumni");
    const outside = await w.member(alumni.id);
    const plain = await w.member();
    const closed = await w.post({
      ...POPUP,
      audience: { kind: "account-types", accountTypeIds: [actives.id] },
    });
    const forBoard = await w.post({
      ...POPUP,
      audience: { kind: "executive-board" },
    });
    const refusals = [
      await w.actions.markPopupsSeen(
        w.db,
        { memberId: outside.id },
        {
          announcementIds: [closed.data.id],
        },
      ),
      await w.actions.markPopupsSeen(
        w.db,
        { memberId: plain.id },
        {
          announcementIds: [forBoard.data.id],
        },
      ),
    ];
    for (const r of refusals)
      expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.dismissals(closed.data.id, outside.id)).toHaveLength(0);
    expect(await w.dismissals(forBoard.data.id, plain.id)).toHaveLength(0);
  });

  it("Confirm a list of pop-ups with one the member can't reach marks the ones that are theirs and skips the other, and a list of only unreachable ones is still refused with not found", async () => {
    const w = await world();
    const reader = await w.member();
    const first = await w.post({ ...POPUP, popupTitle: "First" });
    const second = await w.post({ ...POPUP, popupTitle: "Second" });
    const forBoard = await w.post({
      ...POPUP,
      popupTitle: "Board only",
      audience: { kind: "executive-board" },
    });
    expect((await w.popupIds(reader.id)).toSorted()).toEqual(
      [first.data.id, second.data.id].toSorted(),
    );

    const mixed = await w.actions.markPopupsSeen(
      w.db,
      { memberId: reader.id },
      {
        announcementIds: [first.data.id, forBoard.data.id, second.data.id],
      },
    );
    expect(mixed.ok).toBe(true);
    for (const id of [first.data.id, second.data.id]) {
      const [row] = await w.dismissals(id, reader.id);
      expect(row.popup_seen_at, id).not.toBeNull();
    }
    expect(await w.dismissals(forBoard.data.id, reader.id)).toHaveLength(0);
    expect(await w.popupIds(reader.id)).toEqual([]);

    const none = await w.actions.markPopupsSeen(
      w.db,
      { memberId: reader.id },
      {
        announcementIds: [forBoard.data.id, crypto.randomUUID()],
      },
    );
    expect(none).toEqual({ ok: false, error: "not-found" });
    expect(await w.dismissals(forBoard.data.id, reader.id)).toHaveLength(0);
  });
});

describe("editing and deleting", () => {
  it("Confirm editing a posted announcement can add a banner or a pop-up, change them, and end them early by leaving them out, without notifying anyone again", async () => {
    const w = await world();
    const reader = await w.member();
    const { data } = await w.post({ text: "Meeting at 6" });
    expect(await w.bannerIds(reader.id)).toEqual([]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);

    const edit = (over: Record<string, unknown>) =>
      w.actions.updateAnnouncement(w.db, w.actor, {
        id: data.id,
        text: "Meeting at 6",
        audience: { kind: "everyone" },
        ...over,
      });
    expect((await edit({ ...BANNER, ...POPUP })).ok).toBe(true);
    expect(await w.bannerIds(reader.id)).toEqual([data.id]);
    expect(await w.popupIds(reader.id)).toEqual([data.id]);

    expect(
      (
        await edit({
          ...BANNER,
          bannerText: "Meeting moved to 7",
          bannerTone: "notice",
          ...POPUP,
        })
      ).ok,
    ).toBe(true);
    const [shown] = await w.banners(reader.id);
    expect(shown).toMatchObject({ text: "Meeting moved to 7", tone: "notice" });

    // The banner ends early: only the pop-up is left in the edit.
    expect((await edit({ ...POPUP })).ok).toBe(true);
    expect(await w.bannerIds(reader.id)).toEqual([]);
    expect(await w.popupIds(reader.id)).toEqual([data.id]);
    const [saved] = await w.rows(
      "select * from announcements where id = $1",
      data.id,
    );
    expect(saved).toMatchObject({
      banner_text: null,
      banner_tone: null,
      banner_from: null,
      banner_until: null,
    });

    expect((await edit({})).ok).toBe(true);
    expect(await w.popupIds(reader.id)).toEqual([]);
    expect(await w.noticesFor(reader.id)).toHaveLength(1);
  });

  it("Confirm deleting an announcement ends its banner and pop-up and removes who closed or saw them", async () => {
    const w = await world();
    const reader = await w.member();
    const { data } = await w.post({ ...BANNER, ...POPUP });
    await w.actions.closeBanner(
      w.db,
      { memberId: reader.id },
      {
        announcementId: data.id,
      },
    );
    await w.actions.markPopupsSeen(
      w.db,
      { memberId: reader.id },
      {
        announcementIds: [data.id],
      },
    );
    expect(await w.dismissals(data.id, reader.id)).toHaveLength(1);

    const gone = await w.actions.deleteAnnouncement(w.db, w.actor, {
      id: data.id,
    });
    expect(gone.ok).toBe(true);
    expect(await w.bannerIds(reader.id)).toEqual([]);
    expect(await w.popupIds(reader.id)).toEqual([]);
    expect(await w.rows("select 1 from announcement_dismissals")).toHaveLength(
      0,
    );
  });
});

describe("the notification", () => {
  it("Confirm an announcement with an Urgent banner notifies 'posted an urgent announcement' with its first line and is marked to be pushed by its banner tone, and other tones, a pop-up and a plain post are marked as they are", async () => {
    const w = await world();
    const reader = await w.member();
    const board = await w.onBoard();
    const kinds: [Record<string, unknown>, RegExp, string | null, boolean][] = [
      [
        { text: "Rush week moves to Monday\nBring a friend.", ...BANNER },
        / posted an urgent announcement: Rush week moves to Monday$/,
        "urgent",
        false,
      ],
      [
        { text: "Warning news", ...BANNER, bannerTone: "warning", ...POPUP },
        / posted an announcement\.$/,
        "warning",
        true,
      ],
      [
        { text: "Notice news", ...BANNER, bannerTone: "notice" },
        / posted an announcement\.$/,
        "notice",
        false,
      ],
      [{ text: "Plain news" }, / posted an announcement\.$/, null, false],
    ];
    for (const [i, [input]] of kinds.entries()) {
      w.clock.pinClock(new Date(NOW.getTime() + i * MINUTE));
      expect((await w.post(input)).ok).toBe(true);
    }
    const notices = (await w.noticesFor(reader.id)).toReversed();
    expect(notices).toHaveLength(4);
    for (const [i, [, sentence, tone, popup]] of kinds.entries()) {
      expect(w.sentence(notices[i]!)).toMatch(sentence);
      expect(notices[i]!.banner_tone, `row ${i}`).toBe(tone);
      expect(notices[i]!.popup, `row ${i}`).toBe(popup);
    }

    // For the board only, the row carries both marks.
    w.clock.pinClock(new Date(NOW.getTime() + 10 * MINUTE));
    await w.post({
      text: "Budget",
      audience: { kind: "executive-board" },
      ...BANNER,
    });
    const [boardRow] = await w.noticesFor(board.id);
    expect(boardRow).toMatchObject({ banner_tone: "urgent", exec_board: true });
  });
});
