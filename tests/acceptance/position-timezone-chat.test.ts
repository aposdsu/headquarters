// A new time zone can make a term that was over run again. Whoever was only on
// its record then holds the position again, and a chapter chat for that
// position has to have them in it. Vitest + PGlite.
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import { pinClock } from "@/server/clock.ts";
import {
  chatAudiences,
  chatMembers,
  chats,
  positionHolders,
} from "@/server/db/schema.ts";
import { CHAPTER_START } from "@/lib/messages/may.ts";
import { followChapterChats } from "@/server/messages/chapter-chats.ts";
import {
  saved,
  startChapter,
  type Chapter,
} from "./position-records-helpers.ts";

let c: Chapter | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
  vi.unstubAllEnvs();
});

it("Confirm a time zone change that brings a term back puts the position's holder in its chapter chat again", async () => {
  c = await startChapter();
  const { db, ada, chair, spring } = c;
  const holder = await c.member("Hal");
  await c.hold(chair, holder);
  // Spring 2027 ends on May 14. On that evening in Los Angeles it's already
  // May 15 in Tokyo.
  pinClock(new Date("2027-05-14T20:00:00Z"));
  await saved(changeChapterSettings(db, ada, { timeZone: "Asia/Tokyo" }));
  // A correction made while the term is over is on its record only.
  await db
    .update(positionHolders)
    .set({ recordOnly: true })
    .where(
      and(
        eq(positionHolders.positionId, chair),
        eq(positionHolders.termId, spring),
      ),
    );
  const [chat] = await db
    .insert(chats)
    .values({ kind: "chapter", name: "Chairs", permissions: CHAPTER_START })
    .returning();
  await db
    .insert(chatAudiences)
    .values({ chatId: chat!.id, positionId: chair });
  await db.transaction((tx) => followChapterChats(tx));
  const inChat = async () =>
    (
      await db
        .select()
        .from(chatMembers)
        .where(
          and(eq(chatMembers.chatId, chat!.id), isNull(chatMembers.leftAt)),
        )
    ).map((m) => m.memberId);
  expect(await inChat()).not.toContain(holder);

  await saved(
    changeChapterSettings(db, ada, { timeZone: "America/Los_Angeles" }),
  );

  expect(await inChat()).toContain(holder);
});
