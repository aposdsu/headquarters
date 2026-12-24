// What a deleted group leaves of a chapter chat's settings, and a removed
// message's audit entry when HQ hears of it late. Vitest + PGlite.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHAPTER_START } from "@/lib/messages/may.ts";
import {
  auditLog,
  chatAudiences,
  chatPermissionAudiences,
  chats,
  groups,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { followChapterChats } from "@/server/messages/chapter-chats.ts";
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

it("takes a deleted group out of a chat's settings, and leaves one with nobody else to its group admins", async () => {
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
  expect(await db.select().from(auditLog)).toMatchObject([
    {
      actorKind: "hq",
      action: "chapter-chats.set-permission",
      summary: "Changed who can write in a chapter chat: only group admins",
      recordId: chatId,
    },
  ]);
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
