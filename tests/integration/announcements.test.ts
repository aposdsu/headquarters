import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  deleteAnnouncement,
  pinAnnouncement,
  postAnnouncement,
  postScheduledAnnouncementNow,
  updateAnnouncement,
} from "@/server/actions/announcements.ts";
import {
  announcementForEditing,
  announcementImageUrl,
  announcementReach,
  listAnnouncements,
  listScheduledAnnouncements,
} from "@/server/announcements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  announcements,
  chapterSettings,
  featureSwitches,
  grants,
  groups,
  memberAccountTypes,
  members,
  notifications,
  positionHolders,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  storedFiles,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

vi.mock("@/server/storage/client.ts", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  signDownload: async (_bucket: string, key: string) => `signed:${key}`,
}));

// Noon in the chapter's time zone.
const NOW = new Date("2027-02-10T20:00:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let termId: string;
beforeEach(async () => {
  pinClock(NOW);
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "announcements", state: "everyone" });
  clearSwitchCache();
  // Times are typed as the chapter's; one with no time zone set is on UTC.
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
});

let n = 0;
async function member(accountTypeId?: string) {
  const [m] = await t.db
    .insert(members)
    .values({
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    })
    .returning();
  if (accountTypeId) {
    await t.db
      .insert(memberAccountTypes)
      .values({ memberId: m!.id, termId, accountTypeId });
  }
  return { memberId: m!.id };
}

async function officer() {
  const who = await member();
  const [role] = await t.db
    .insert(roles)
    .values({ name: `Role ${who.memberId}` })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "post-announcements" });
  await t.db.insert(grants).values({ roleId: role!.id, termId, ...who });
  return who;
}

async function accountType(
  pluralName: string,
  sortOrder: number,
  buildsOnId?: string,
) {
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: `One of ${pluralName}`, pluralName, sortOrder, buildsOnId })
    .returning();
  return type!.id;
}

const everyone = { kind: "everyone" as const };
const toTypes = (...accountTypeIds: string[]) => ({
  kind: "account-types" as const,
  accountTypeIds,
});

async function posted(who: { memberId: string }, over: object = {}) {
  const result = await postAnnouncement(t.db, who, {
    text: "Chapter moved to Thursday.",
    audience: everyone,
    ...over,
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.data;
}

const lineFor = async (who: { memberId: string }, over: object) => {
  const { id } = await posted(who, over);
  const views = await listAnnouncements(t.db, who.memberId, {
    managing: true,
  });
  return views.find((v) => v.id === id)!.audienceLine;
};

it("names the account types a chosen one brings with it, after what was chosen", async () => {
  const who = await officer();
  const pnms = await accountType("PNMs", 2);
  const actives = await accountType("Actives", 1, pnms);
  await accountType("Half actives", 3, actives);
  await accountType("Associates", 4, pnms);
  const alumni = await accountType("Alumni", 5);
  const [board] = await t.db
    .insert(groups)
    .values({ name: "Executive Board" })
    .returning();

  const all = "PNMs, Actives, Half actives and 1 more";
  expect(await lineFor(who, { audience: toTypes(pnms) })).toBe(all);
  // Actives come with the PNMs whether or not they were ticked too.
  expect(await lineFor(who, { audience: toTypes(actives, pnms) })).toBe(all);
  expect(await lineFor(who, { audience: toTypes(alumni) })).toBe("Alumni");
  expect(
    await lineFor(who, {
      audience: {
        kind: "custom",
        accountTypeIds: [pnms],
        groupIds: [board!.id],
      },
    }),
  ).toBe("PNMs, Executive Board, Actives and 2 more");
});

it("doesn't name a type deleted since as one it brings, and still names one it was for", async () => {
  const who = await officer();
  const pnms = await accountType("PNMs", 1);
  const associates = await accountType("Associates", 2, pnms);
  await t.db
    .update(accountTypes)
    .set({ deletedAt: NOW })
    .where(eq(accountTypes.id, associates));
  expect(await lineFor(who, { audience: toTypes(pnms) })).toBe("PNMs");
  expect(await lineFor(who, { audience: toTypes(associates) })).toBe(
    "Associates",
  );
});

it("reaches the same people as before", async () => {
  const who = await officer();
  const pnms = await accountType("PNMs", 1);
  const actives = await accountType("Actives", 2, pnms);
  const active = await member(actives);
  await posted(who, { audience: toTypes(pnms) });
  expect(await listAnnouncements(t.db, active.memberId, {})).toHaveLength(1);
});

it("says so when a changed second try finds the first one posted", async () => {
  const who = await officer();
  const pnms = await accountType("PNMs", 1);
  const alumni = await accountType("Alumni", 2);
  const first = {
    id: randomUUID(),
    audience: toTypes(pnms, alumni),
    bannerText: "Moved",
    bannerFrom: "2027-02-10T11:45",
    bannerUntil: "2027-02-11T12:00",
  };
  expect(await posted(who, first)).toMatchObject({ created: true });

  pinClock(new Date(NOW.getTime() + 20_000));
  // The order the types were ticked in isn't a change.
  expect(
    await posted(who, { ...first, audience: toTypes(alumni, pnms) }),
  ).toEqual({ id: first.id, created: false, changed: false, posted: true });
  for (const change of [
    { text: "Chapter moved to Friday." },
    { audience: toTypes(pnms) },
    { audience: everyone },
    { priority: "important" },
    { bannerText: "Moved again" },
    { bannerUntil: "2027-02-12T12:00" },
    { popupTitle: "Moved", popupUntil: "2027-02-11T12:00" },
    { postAt: "2027-02-10T13:00" },
  ]) {
    expect(await posted(who, { ...first, ...change })).toEqual({
      id: first.id,
      created: false,
      changed: true,
      posted: true,
    });
  }
  const rows = await t.db.select().from(announcements);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toBe("Chapter moved to Thursday.");
});

it("answers a second try at a scheduled one, even once its time has passed", async () => {
  const who = await officer();
  const first = { id: randomUUID(), postAt: "2027-02-10T12:15" };
  await posted(who, first);
  expect(await posted(who, { ...first, text: "Changed" })).toEqual({
    id: first.id,
    created: false,
    changed: true,
    posted: false,
  });
  pinClock(new Date("2027-02-10T20:16:00Z"));
  expect(await posted(who, first)).toMatchObject({
    created: false,
    changed: false,
  });
});

it("never answers for an announcement someone else posted", async () => {
  const who = await officer();
  const { id } = await posted(who, { audience: { kind: "executive-board" } });
  expect(
    await postAnnouncement(t.db, await officer(), {
      id,
      text: "Hello",
      audience: everyone,
    }),
  ).toEqual({ ok: false, error: "not-found" });
});

it("lets anyone who posts announcements manage one sent to people they aren't one of", async () => {
  const gone = await officer();
  const alumni = await accountType("Alumni", 1);
  const [file] = await t.db
    .insert(storedFiles)
    .values({
      key: "announcement-image/a",
      bucket: "test",
      kind: "announcement-image",
      size: 1,
      contentType: "image/webp",
      uploadedBy: gone.memberId,
      confirmedAt: NOW,
      belongsToType: "announcement",
      belongsToId: "pending",
    })
    .returning();
  const over = { audience: toTypes(alumni) };
  const live = await posted(gone, over);
  const pictured = await posted(gone, { ...over, imageFileId: file!.id });
  const waiting = await posted(gone, { ...over, postAt: "2027-02-10T13:00" });

  const other = await officer();
  // Reading is unchanged: it isn't for them.
  expect(await listAnnouncements(t.db, other.memberId, {})).toEqual([]);
  expect(
    (await listAnnouncements(t.db, other.memberId, { managing: true }))
      .map((a) => a.id)
      .toSorted(),
  ).toEqual([live.id, pictured.id].toSorted());
  expect(
    (await listScheduledAnnouncements(t.db, other)).map((a) => a.id),
  ).toEqual([waiting.id]);
  expect(await announcementForEditing(t.db, other, live.id)).not.toBeNull();
  expect(await announcementImageUrl(t.db, other.memberId, pictured.id)).toBe(
    "signed:announcement-image/a",
  );
  const plain = await member();
  expect(
    await announcementImageUrl(t.db, plain.memberId, pictured.id),
  ).toBeNull();

  expect(
    await updateAnnouncement(t.db, other, {
      id: live.id,
      text: "Ended",
      ...over,
    }),
  ).toMatchObject({ ok: true });
  expect(
    await postScheduledAnnouncementNow(t.db, other, { id: waiting.id }),
  ).toMatchObject({ ok: true });
  expect(await deleteAnnouncement(t.db, other, { id: live.id })).toMatchObject({
    ok: true,
  });
});

it("keeps an executive board one from people who can't read it", async () => {
  const { id } = await posted(await officer(), {
    audience: { kind: "executive-board" },
  });
  const other = await officer();
  expect(
    await listAnnouncements(t.db, other.memberId, { managing: true }),
  ).toEqual([]);
  expect(await announcementForEditing(t.db, other, id)).toBeNull();
  expect(await deleteAnnouncement(t.db, other, { id })).toEqual({
    ok: false,
    error: "not-found",
  });
});

/** What the officer is shown before it goes out. */
const reachFor = async (
  who: { memberId: string },
  id: string | null,
  audience: Parameters<typeof announcementReach>[3] | null,
) =>
  announcementReach(t.db, await loadAccess(t.db, who.memberId), id, audience);

it("counts everyone a new announcement is for, and tells all but the poster, saying nothing of what anyone turned on", async () => {
  const who = await officer();
  await member();
  await member();
  expect(await reachFor(who, null, everyone)).toEqual({
    members: 3,
    everyone: true,
    notified: 2,
    audienceLine: "Everyone",
    saved: null,
  });
});

it("tells and counts next term's holder, not this term's, once the position is handed over", async () => {
  const who = await officer();
  const outgoing = await member();
  const incoming = await member();
  const [board] = await t.db
    .insert(groups)
    .values({ name: "Executive Board", isExecutiveBoard: true })
    .returning();
  const [president] = await t.db
    .insert(positions)
    .values({ groupId: board!.id, name: "President" })
    .returning();
  const [next] = await t.db
    .insert(terms)
    .values({ name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-14" })
    .returning();
  const [task] = await t.db
    .insert(tasks)
    .values({
      title: "Hand over President",
      termId,
      dueOn: "2027-05-14",
      how: "transition",
    })
    .returning();
  const positionId = president!.id;
  await t.db.insert(positionHolders).values([
    { positionId, termId, ...outgoing },
    { positionId, termId: next!.id, ...incoming },
  ]);
  await t.db.insert(positionTransitions).values({
    positionId,
    fromTermId: termId,
    toTermId: next!.id,
    taskId: task!.id,
    completedAt: new Date("2027-02-09T20:00:00Z"),
  });
  const toPresident = {
    kind: "custom" as const,
    accountTypeIds: [],
    groupIds: [],
    positionIds: [positionId],
    memberIds: [],
  };

  for (const audience of [toPresident, { kind: "executive-board" as const }]) {
    expect(await reachFor(who, null, audience)).toMatchObject({
      members: 1,
      notified: 1,
    });
    const { id } = await posted(who, { audience });
    const told = await t.db
      .select({ memberId: notifications.memberId })
      .from(notifications)
      .where(like(notifications.key, `announcement:${id}:%`));
    // Whoever is told can open it.
    expect(told).toEqual([incoming]);
    const readers = async ({ memberId }: { memberId: string }) =>
      (await listAnnouncements(t.db, memberId, {})).map((v) => v.id);
    expect(await readers(incoming)).toContain(id);
    expect(await readers(outgoing)).not.toContain(id);
  }
  // Someone added to one already posted is found the same way.
  const { id } = await posted(who, {
    audience: { ...toPresident, positionIds: [], memberIds: [who.memberId] },
  });
  expect(await reachFor(who, id, toPresident)).toMatchObject({ notified: 1 });
});

it("won't schedule one that posted while its form was open, and leaves it as it was", async () => {
  const who = await officer();
  const actives = await accountType("Actives", 1);
  const added = await member(actives);
  const { id } = await posted(who, {
    audience: { ...toTypes(), kind: "custom", memberIds: [who.memberId] },
    postAt: "2027-02-10T13:00",
  });
  expect(await postScheduledAnnouncementNow(t.db, who, { id })).toMatchObject({
    ok: true,
  });
  const late = await updateAnnouncement(t.db, who, {
    id,
    text: "New words",
    audience: toTypes(actives),
    postAt: "2027-02-11T09:00",
  });
  expect(late).toMatchObject({
    ok: false,
    error: "invalid-input",
    fieldErrors: { postAt: [expect.stringContaining("already been posted")] },
  });
  expect(await listAnnouncements(t.db, who.memberId, {})).toMatchObject([
    { text: "Chapter moved to Thursday." },
  ]);
  expect(
    await t.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, added.memberId)),
  ).toEqual([]);
});

it("shows one waiting to post as it's saved now, and won't post it once it has changed since", async () => {
  const who = await officer();
  const other = await officer();
  const postAt = "2027-02-11T09:00";
  const { id } = await posted(who, { postAt });
  const change = (text: string) =>
    updateAnnouncement(t.db, other, { id, text, audience: everyone, postAt });
  await change("Chapter moved to Friday.");

  const shown = (await reachFor(who, id, null))!.saved!;
  expect(shown.view.text).toBe("Chapter moved to Friday.");
  await change("Chapter is off this week.");
  const postIt = (seen: string) =>
    postScheduledAnnouncementNow(t.db, who, { id, seen });
  expect(await postIt(shown.version)).toMatchObject({
    ok: false,
    error: "invalid-input",
    fieldErrors: { seen: [expect.any(String)] },
  });
  expect(await listAnnouncements(t.db, who.memberId, {})).toEqual([]);

  const again = (await reachFor(who, id, null))!.saved!;
  expect(again.view.text).toBe("Chapter is off this week.");
  expect(await postIt(again.version)).toMatchObject({ ok: true });
});

it("counts only the people an edit adds, and what saving then tells is that many", async () => {
  const who = await officer();
  const actives = await accountType("Actives", 1);
  const alumni = await accountType("Alumni", 2);
  await member(actives);
  const added = await member(alumni);
  const { id } = await posted(who, { audience: toTypes(actives) });
  // Theirs from joining, so adding Alumni isn't what brings it to them.
  await member(actives);
  const audience = toTypes(actives, alumni);

  const reach = await reachFor(who, id, audience);
  expect(reach).toMatchObject({ members: 3, notified: 1 });
  const saved = await updateAnnouncement(t.db, who, {
    id,
    text: "Chapter moved to Thursday.",
    audience,
  });
  expect(saved).toMatchObject({ ok: true, data: { notified: 1 } });
  const told = await t.db
    .select()
    .from(notifications)
    .where(eq(notifications.memberId, added.memberId));
  expect(told).toHaveLength(1);
  // Everyone it's for has had it now.
  expect(await reachFor(who, id, audience)).toMatchObject({ notified: 0 });
});

it("tells the people added nothing of a banner and pop-up still on it that have ended", async () => {
  const who = await officer();
  const actives = await accountType("Actives", 1);
  const alumni = await accountType("Alumni", 2);
  await member(actives);
  const added = await member(alumni);
  const windows = {
    bannerText: "Rush week",
    bannerTone: "urgent",
    bannerFrom: "2027-02-10T12:00",
    bannerUntil: "2027-02-11T09:00",
    popupTitle: "Rush week",
    popupFrom: "2027-02-10T12:00",
    popupUntil: "2027-02-11T09:00",
  };
  const { id } = await posted(who, {
    audience: toTypes(actives),
    ...windows,
  });
  pinClock(new Date("2027-02-12T20:00:00Z"));
  const saved = await updateAnnouncement(t.db, who, {
    id,
    text: "Chapter moved to Thursday.",
    audience: toTypes(actives, alumni),
    ...windows,
  });
  expect(saved.ok).toBe(true);
  const [told] = await t.db
    .select()
    .from(notifications)
    .where(eq(notifications.memberId, added.memberId));
  expect(told).toMatchObject({ bannerTone: null, popup: false });
});

it("says nothing of who the executive board's announcement is for to an officer who isn't on it", async () => {
  const board = await officer();
  const outsider = await officer();
  const { id } = await posted(board, {
    audience: { kind: "executive-board" as const },
    postAt: "2027-02-11T09:00",
  });
  expect(await reachFor(outsider, id, null)).toBeNull();
  // Whoever wrote it may still post it.
  expect(await reachFor(board, id, null)).toMatchObject({
    everyone: false,
    audienceLine: "Executive board",
  });
});

it("pins up to 3 and refuses a fourth", async () => {
  const who = await officer();
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    ids.push((await posted(who, {})).id);
  }
  for (const id of ids.slice(0, 3)) {
    expect(
      await pinAnnouncement(t.db, who, { id, pinned: true }),
    ).toMatchObject({ ok: true });
  }
  expect(
    await pinAnnouncement(t.db, who, { id: ids[3]!, pinned: true }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
  expect(
    (await listAnnouncements(t.db, who.memberId, {}))
      .slice(0, 3)
      .map((v) => v.id),
  ).toEqual(expect.arrayContaining(ids.slice(0, 3)));

  // Taking one off makes room.
  expect(
    await pinAnnouncement(t.db, who, { id: ids[0]!, pinned: false }),
  ).toMatchObject({ ok: true });
  expect(
    await pinAnnouncement(t.db, who, { id: ids[3]!, pinned: true }),
  ).toMatchObject({ ok: true });
});

it("doesn't count an executive-board announcement the officer can't manage toward their limit of 3", async () => {
  const board = await officer();
  const outsider = await officer();
  const hidden = await posted(board, { audience: { kind: "executive-board" } });
  expect(
    await pinAnnouncement(t.db, board, { id: hidden.id, pinned: true }),
  ).toMatchObject({ ok: true });
  for (let i = 0; i < 3; i++) {
    const { id } = await posted(outsider, {});
    expect(
      await pinAnnouncement(t.db, outsider, { id, pinned: true }),
    ).toMatchObject({ ok: true });
  }
  const { id } = await posted(outsider, {});
  expect(
    await pinAnnouncement(t.db, outsider, { id, pinned: true }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
});

it("shows a reader at most the 3 most recently pinned as pinned, and the rest by date", async () => {
  const who = await officer();
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) ids.push((await posted(who, {})).id);
  for (const [i, id] of ids.entries()) {
    await t.db
      .update(announcements)
      .set({
        postedAt: new Date(Date.UTC(2027, 0, 20, i)),
        // The first four are pinned, the last one most recently.
        pinnedAt: i < 4 ? new Date(Date.UTC(2027, 1, 1, i)) : null,
      })
      .where(eq(announcements.id, id));
  }
  const views = await listAnnouncements(t.db, who.memberId, {});
  expect(views.slice(0, 3).map((v) => v.id)).toEqual([ids[3], ids[2], ids[1]]);
  expect(views.map((v) => v.pinned)).toEqual([true, true, true, false, false]);
  // The rest sit by posting date, newest first.
  expect(views.slice(3).map((v) => v.id)).toEqual([ids[4], ids[0]]);
});
