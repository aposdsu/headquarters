import type { Audience } from "../../../lib/audience.ts";
import type { ChapterSettings, Thing } from "../../../lib/messages/shapes.ts";
import type { Database } from "../../db/index.ts";
import type { Access } from "../../permissions/check.ts";
import { isOn } from "../../features/check.ts";
import {
  chatAudiences,
  chatMembers,
  chatPermissionAudiences,
  chats,
} from "../../db/schema.ts";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { formerStatus } from "../../former-status.ts";
import { loadNamesOrFormer } from "../../members/name.ts";
import { CHAPTER_START } from "../../../lib/messages/may.ts";
import {
  audienceOf,
  currentTypes,
  mayManage,
  named,
  peopleIn,
  targetNames,
} from "./chat-reach.ts";

export type ChapterChatSettings = {
  id: string;
  name: string;
  everyone: boolean;
  audience: Audience;
  /** What it's for, by name; none for the whole chapter. */
  audienceNames: string[];
  /** Everyone in it now, by id. */
  memberIds: string[];
  size: number;
  /** How many it's for who don't fit. */
  waiting: number;
  /** Since when new people see what was said, or null while they don't. */
  earlierSince: number | null;
  permissions: ChapterSettings;
  /** Whom each setting that's "some" lets besides the group admins. */
  some: Partial<Record<Thing, { audience: Audience; names: string[] }>>;
  admins: { id: string; name: string }[];
  /** Whether whoever asks is in it, and so can read it. */
  inChat: boolean;
  readOnlyUntil: number | null;
};

/**
 * What "Who can do what" shows, for a group admin in the chat or anyone with
 * "Manage chapter chats", and null for everyone else. It's all that someone
 * outside the chat gets: nothing in it comes from the messages service.
 */
export async function chatSettings(
  db: Database,
  access: Access,
  chatId: string,
): Promise<ChapterChatSettings | null> {
  if (!(await isOn(db, "messages", access))) return null;
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.kind, "chapter")));
  if (!chat) return null;
  const inside = await db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chatId), isNull(chatMembers.leftAt)));
  const me = inside.find((p) => p.memberId === access.memberId);
  if (!me?.isAdmin && !mayManage(access)) return null;

  const rows = await db
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chatId));
  const settings = await db
    .select()
    .from(chatPermissionAudiences)
    .where(eq(chatPermissionAudiences.chatId, chatId));
  const targets = await targetNames(db);
  const audience = chat.everyone
    ? {
        ...audienceOf([]),
        accountTypeIds: currentTypes(targets.types, await formerStatus(db)),
      }
    : audienceOf(rows);
  const inIt = new Set(inside.map((p) => p.memberId));
  const adminIds = inside.flatMap((p) => (p.isAdmin ? p.memberId : []));
  const people = await loadNamesOrFormer(db, adminIds);
  return {
    id: chat.id,
    name: chat.name ?? "",
    everyone: chat.everyone,
    audience,
    audienceNames: named(rows, targets.names),
    memberIds: [...inIt],
    size: inIt.size,
    waiting: chat.waiting,
    earlierSince: chat.earlierVisibleSince?.getTime() ?? null,
    permissions: chat.permissions ?? CHAPTER_START,
    some: Object.fromEntries(
      [...Map.groupBy(settings, (r) => r.permission)].map(([thing, those]) => [
        thing,
        { audience: audienceOf(those), names: named(those, targets.names) },
      ]),
    ),
    admins: [...people.values()]
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    inChat: me !== undefined,
    readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
  };
}

/** What a chat is for by name, for the people in it; null for anyone else. */
export async function whatChatIsFor(
  db: Database,
  access: Access,
  chatId: string,
): Promise<string[] | null> {
  if (!(await isOn(db, "messages", access))) return null;
  if (
    !(await peopleIn(db, [chatId]))
      .get(chatId)
      ?.some((p) => p.memberId === access.memberId)
  )
    return null;
  const rows = await db
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chatId));
  return named(rows, (await targetNames(db)).names);
}

export type ChapterChatRow = {
  id: string;
  name: string;
  size: number;
  /** How many it's for who don't fit. */
  waiting: number;
  /** Who can write in it. */
  write: ChapterSettings["write"];
  inChat: boolean;
  /** Set once it was deleted: until when it can be read. */
  readOnlyUntil: number | null;
};

/** Every chapter chat, or the ones for one group, by name, for people with "Manage chapter chats"; null for everyone else. */
export async function listChapterChats(
  db: Database,
  access: Access,
  { groupId }: { groupId?: string } = {},
): Promise<ChapterChatRow[] | null> {
  if (!mayManage(access) || !(await isOn(db, "messages", access))) return null;
  const all = await db
    .select()
    .from(chats)
    .where(
      and(
        eq(chats.kind, "chapter"),
        groupId
          ? inArray(
              chats.id,
              db
                .select({ id: chatAudiences.chatId })
                .from(chatAudiences)
                .where(eq(chatAudiences.groupId, groupId)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(chats.name), asc(chats.createdAt));
  const inside = await peopleIn(
    db,
    all.map((c) => c.id),
  );
  return all.map((chat) => {
    const people = inside.get(chat.id) ?? [];
    return {
      id: chat.id,
      name: chat.name ?? "",
      size: people.length,
      waiting: chat.waiting,
      write: (chat.permissions ?? CHAPTER_START).write,
      inChat: people.some((p) => p.memberId === access.memberId),
      readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
    };
  });
}
