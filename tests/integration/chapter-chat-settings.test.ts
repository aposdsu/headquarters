// What a deleted group leaves of a chapter chat's settings, and a removed
// message's audit entry when HQ hears of it late. Vitest + PGlite.
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHAPTER_START } from "@/lib/messages/may.ts";
import {
  accounts,
  auditLog,
  chatAudiences,
  chatMembers,
  chatPermissionAudiences,
  chats,
  groups,
  members,
  outbox,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { followChapterChats } from "@/server/messages/chapter-chats.ts";
import { MESSAGES_CHAT } from "@/server/messages/queue.ts";
import { recordRemoved } from "@/server/messages/removed.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("MESSAGES_URL", undefined);
  clearSwitchCache();
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

it("takes a deleted group out of a chat's settings, and leaves one with nobody else to its group admins, each in the audit log", async () => {
  const { db } = t;
  const [crew, socials] = (
    await db
      .insert(groups)
      .values([{ name: "Crew" }, { name: "Socials" }])
      .returning()
  ).map((g) => g.id) as [string, string];
  const [chat] = await db
    .insert(chats)
    .values({
      kind: "chapter",
      name: "Whole crew",
      permissions: { ...CHAPTER_START, write: "some", react: "some" },
    })
    .returning();
  const chatId = chat!.id;
  await db.insert(chatAudiences).values({ chatId, groupId: crew });
  await db.insert(chatPermissionAudiences).values([
    { chatId, permission: "write", groupId: socials },
    { chatId, permission: "react", groupId: socials },
    { chatId, permission: "react", groupId: crew },
  ]);

  await db
    .update(groups)
    .set({ deletedAt: new Date() })
    .where(eq(groups.id, socials));
  await db.transaction((tx) => followChapterChats(tx));

  const [after] = await db.select().from(chats).where(eq(chats.id, chatId));
  expect(after!.permissions).toEqual({
    ...CHAPTER_START,
    write: "admins",
    react: "some",
  });
  expect(after!.version).toBeGreaterThan(chat!.version);
  expect(await db.select().from(chatPermissionAudiences)).toMatchObject([
    { permission: "react", groupId: crew },
  ]);
  const entries = await db.select().from(auditLog);
  expect(entries).toHaveLength(2);
  for (const summary of [
    "Changed who can write in a chapter chat: only group admins",
    "Changed who can react and vote in a chapter chat: group admins and Crew",
  ])
    expect(entries).toContainEqual(
      expect.objectContaining({
        actorKind: "hq",
        action: "chapter-chats.set-permission",
        summary,
        recordId: chatId,
      }),
    );
});

it("sends the service a chat once when its people and whom its settings reach change together", async () => {
  // Only queued: nothing here delivers it.
  vi.stubEnv("MESSAGES_URL", "https://messages.example.test");
  vi.stubEnv("MESSAGES_SECRET", "a secret for this test");
  const { db } = t;
  const [term] = await db
    .insert(terms)
    .values({
      name: "Always",
      startsOn: "2000-01-01",
      endsOn: "2100-01-01",
      isCurrent: true,
    })
    .returning();
  const [crew, socials] = (
    await db
      .insert(groups)
      .values([{ name: "Crew" }, { name: "Socials" }])
      .returning()
  ).map((g) => g.id) as [string, string];
  const [lead] = await db
    .insert(positions)
    .values({ groupId: crew, name: "Lead" })
    .returning();
  const people: string[] = [];
  for (const name of ["ana", "ben"]) {
    await db
      .insert(accounts)
      .values({ id: name, name, email: `${name}@example.test` });
    const [member] = await db
      .insert(members)
      .values({ firstName: name, lastName: "Rivera", accountId: name })
      .returning();
    people.push(member!.id);
  }
  const [ana, ben] = people as [string, string];
  const hold = (memberId: string) =>
    db
      .insert(positionHolders)
      .values({ positionId: lead!.id, memberId, termId: term!.id });
  const [chat] = await db
    .insert(chats)
    .values({
      kind: "chapter",
      name: "Whole crew",
      permissions: { ...CHAPTER_START, write: "some", react: "some" },
    })
    .returning();
  const chatId = chat!.id;
  await db.insert(chatAudiences).values({ chatId, groupId: crew });
  await db.insert(chatPermissionAudiences).values([
    { chatId, permission: "write", groupId: socials },
    { chatId, permission: "react", groupId: crew },
  ]);
  /** How many times following the chats raises this one's version and queues it. */
  const follow = async () => {
    const count = async () => {
      const [now] = await db.select().from(chats).where(eq(chats.id, chatId));
      const queued = await db.$count(outbox, eq(outbox.kind, MESSAGES_CHAT));
      return { version: now!.version, queued };
    };
    const before = await count();
    await db.transaction((tx) => followChapterChats(tx));
    const after = await count();
    return {
      version: after.version - before.version,
      queued: after.queued - before.queued,
    };
  };
  const once = { version: 1, queued: 1 };

  await hold(ana);
  await hold(ben);
  expect(await follow()).toEqual(once);
  const inIt = await db.select().from(chatMembers);
  expect(inIt.map((r) => r.reachedBy)).toEqual([["react"], ["react"]]);

  // Someone goes as a group that a setting was for is deleted.
  await db.delete(positionHolders).where(eq(positionHolders.memberId, ben));
  await db
    .update(groups)
    .set({ deletedAt: new Date() })
    .where(eq(groups.id, socials));
  expect(await follow()).toEqual(once);
  const [after] = await db.select().from(chats).where(eq(chats.id, chatId));
  expect(after!.permissions).toMatchObject({ write: "admins", react: "some" });

  // Only whom a setting reaches: nobody comes or goes.
  await db
    .delete(chatPermissionAudiences)
    .where(inArray(chatPermissionAudiences.permission, ["react"]));
  expect(await follow()).toEqual(once);
  expect(await follow()).toEqual({ version: 0, queued: 0 });
});

it("still says who removed a message once the chat itself is gone", async () => {
  const { db } = t;
  const [ana] = await db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Rivera" })
    .returning();
  const removal = {
    key: randomUUID(),
    chatId: randomUUID(),
    byMemberId: ana!.id,
    at: Date.parse("2027-02-10T20:00:00Z"),
  };
  await recordRemoved(db, removal);
  await recordRemoved(db, removal);
  expect(await db.select().from(auditLog)).toMatchObject([
    {
      actorMemberId: ana!.id,
      at: new Date(removal.at),
      recordId: removal.chatId,
      recordName: "",
    },
  ]);
});
