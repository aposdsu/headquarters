import type { OfferedType } from "../../../lib/included-types.ts";
import type { MessagesPerson } from "../people.ts";
import type { Database } from "../../db/index.ts";
import type { Access } from "../../permissions/check.ts";
import { messagesPeople } from "../people.ts";
import { typesInOrder } from "../../audience.ts";
import { listGroups } from "../../groups.ts";
import { formerStatus } from "../../former-status.ts";
import {
  chatAudiences,
  chatPermissionAudiences,
  chats,
} from "../../db/schema.ts";
import { and, asc, eq, inArray } from "drizzle-orm";
import { CHAPTER_START } from "../../../lib/messages/may.ts";
import { saveChat } from "../chats.ts";
import { goingOn, mayManage, readReaching } from "./chat-reach.ts";
import { chatSettings } from "./chapter-chat-settings.ts";
import { type SettingRow } from "./reach-changes.ts";

export type AudienceChoice = {
  kind: "account-type" | "group" | "position";
  id: string;
  name: string;
  /** "Group · 9 members", counting whoever could be in a chat. */
  detail: string;
  /** Everyone it reaches, whether or not they could be in one. */
  memberIds: string[];
};
export type AudienceChoices = {
  /** The member asking. */
  me: string;
  offered: AudienceChoice[];
  types: (OfferedType & { count: number })[];
  /** The account type of former members, which the whole chapter's chat leaves out. */
  former: string | null;
  /** Every current member, by id. */
  everyone: string[];
  /** Everyone who could be in a chat. */
  people: MessagesPerson[];
};

/**
 * The account types, groups and positions a chat can be for, with whom each
 * brings. For someone with "Manage chapter chats" or a group admin of the chat
 * they're changing, and null for everyone else.
 */
export async function audienceChoices(
  db: Database,
  access: Access,
  chatId?: string,
): Promise<AudienceChoices | null> {
  const allowed =
    mayManage(access) || (chatId && (await chatSettings(db, access, chatId)));
  const people = allowed ? await messagesPeople(db, access) : null;
  if (!people) return null;
  const { reach, canJoin, everyone } = await readReaching(db);
  const could = new Set(canJoin);
  const reaches = (key: string) => [...(reach?.members.get(key) ?? [])];
  const count = (ids: readonly string[]) =>
    ids.filter((id) => could.has(id)).length;
  const said = (what: string, ids: readonly string[]) =>
    `${what} · ${count(ids)} ${count(ids) === 1 ? "member" : "members"}`;
  const types = (await typesInOrder(db)).filter((t) => !t.deleted);
  const all = await listGroups(db, null);
  const offer = (
    kind: AudienceChoice["kind"],
    { id, name }: { id: string; name: string },
    what: string,
  ): AudienceChoice => {
    const memberIds = reaches(`${kind}:${id}`);
    return { kind, id, name, detail: said(what, memberIds), memberIds };
  };
  return {
    me: access.memberId,
    former: await formerStatus(db),
    everyone: [...(everyone ?? [])],
    offered: [
      ...types.map((t) => offer("account-type", t, "Account type")),
      ...all.map((g) => offer("group", g, "Group")),
      ...all.flatMap((g) =>
        g.positions.map((p) => offer("position", p, g.name)),
      ),
    ],
    types: types.map((t) => ({
      ...t,
      count: count(reaches(`account-type:${t.id}`)),
    })),
    people,
  };
}

// ---- Undoing that a position was disabled ----

/** What chapter chats had chosen a position for. */
export type ChatPicks = {
  audiences: (typeof chatAudiences.$inferSelect)[];
  settings: SettingRow[];
};

/** The chats that go on that are for a position, and their settings for it. */
export async function chatPicksOf(
  db: Database,
  positionId: string,
): Promise<ChatPicks> {
  const going = db.select({ id: chats.id }).from(chats).where(goingOn);
  return {
    audiences: await db
      .select()
      .from(chatAudiences)
      .where(
        and(
          eq(chatAudiences.positionId, positionId),
          inArray(chatAudiences.chatId, going),
        ),
      ),
    settings: await db
      .select()
      .from(chatPermissionAudiences)
      .where(
        and(
          eq(chatPermissionAudiences.positionId, positionId),
          inArray(chatPermissionAudiences.chatId, going),
        ),
      ),
  };
}

/**
 * Puts a position back in the chats it was taken out of. One that ended because
 * nobody was left goes on again. What someone else chose since stays.
 */
export async function putBackChatPicks(tx: Database, picks: ChatPicks) {
  const ids = [...picks.audiences, ...picks.settings].map((r) => r.chatId);
  if (!ids.length) return;
  const found = await tx
    .select()
    .from(chats)
    .where(and(inArray(chats.id, ids), eq(chats.kind, "chapter")))
    .orderBy(asc(chats.id));
  for (const chat of found) {
    if (chat.readOnlyUntil && chat.readOnlyWhy !== "group-deleted") continue;
    const permissions = { ...(chat.permissions ?? CHAPTER_START) };
    const settings = picks.settings.filter(
      (r) => r.chatId === chat.id && permissions[r.permission] !== "everyone",
    );
    for (const r of settings) permissions[r.permission] = "some";
    if (settings.length) {
      await tx
        .insert(chatPermissionAudiences)
        .values(settings)
        .onConflictDoNothing();
    }
    const audiences = picks.audiences.filter((r) => r.chatId === chat.id);
    if (audiences.length && !chat.everyone) {
      await tx.insert(chatAudiences).values(audiences).onConflictDoNothing();
    }
    await saveChat(tx, chat.id, {
      permissions,
      readOnlyUntil: null,
      readOnlyWhy: null,
    });
  }
}
