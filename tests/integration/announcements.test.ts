import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  deleteAnnouncement,
  postAnnouncement,
  postScheduledAnnouncementNow,
  updateAnnouncement,
} from "@/server/actions/announcements.ts";
import {
  announcementForEditing,
  announcementImageUrl,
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
  rolePermissions,
  roles,
  storedFiles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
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
