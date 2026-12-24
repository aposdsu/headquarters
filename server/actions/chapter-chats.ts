import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Audience } from "../../lib/audience.ts";
import { letsFrom, may } from "../../lib/messages/may.ts";
import { NOBODY_CAN, tooManySays } from "../../lib/messages/chapter-chats.ts";
import { LIMITS, thing, whoMay } from "../../lib/messages/shapes.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chatMembers, chats } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import { loadNamesOrFormer } from "../members/name.ts";
import {
  allThere,
  audienceChoices,
  changeAudience,
  changeSetting,
  chatSettings,
  followChapterChats,
  holdWhoWouldFollow,
  listChapterChats,
  mainChatName,
  makeChapterChat,
  mayManage,
  READABLE_MS,
  targetsOf,
  UNDO_MS,
  whatChatIsFor,
  wholeChapterOr,
  whoWouldJoin,
} from "../messages/chapter-chats.ts";
import { lockPeople, saveChat, type NewLine } from "../messages/chats.ts";
import { tellNow } from "../messages/jobs.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  accessNow,
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  lockLastAdminCheck,
  NotFound,
  type Action,
} from "./define.ts";
import { refuseSendingOff } from "./messages.ts";

// The chapter's chats, for groups, positions and account types. Unlike what
// members do with groups of their own, every change is in the audit log.
//
// What works out people from groups, positions and account types first takes
// the lock that every change to those takes, so neither misses the other. It
// comes before the members' rows and the lock on who's in chats, as it does there.

const id = z.uuid().lowercase();
const some = z.array(id).max(500);
const chosen = { accountTypeIds: some, groupIds: some, positionIds: some };
const NOBODY: Audience = { accountTypeIds: [], groupIds: [], positionIds: [] };
const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(LIMITS.chatName, `Use up to ${LIMITS.chatName} characters.`);

const record = (
  summary: string,
  chat: { id: string; name: string | null },
) => ({
  summary,
  recordType: "chat",
  recordId: chat.id,
  recordName: chat.name ?? "",
});

/** What was chosen, each once, refused when it's nothing or no longer there. */
async function audienceFrom(tx: Database, input: Audience): Promise<Audience> {
  const audience = {
    accountTypeIds: [...new Set(input.accountTypeIds)],
    groupIds: [...new Set(input.groupIds)],
    positionIds: [...new Set(input.positionIds)],
  };
  if (targetsOf(audience).length === 0)
    throw new InvalidInput("audience", "Choose at least one.");
  if (!(await allThere(tx, audience)))
    throw new InvalidInput(
      "audience",
      "Something you chose was deleted. Check who's in it, then try again.",
    );
  return audience;
}

/** The same for whom a chat is for, which can be every current member. */
const chatIsFor = async (tx: Database, input: Audience) =>
  wholeChapterOr(tx, await audienceFrom(tx, input));

/** Counts everyone it's for, with an account or not, so it can't outgrow the limit as they join. */
function refuseTooMany({
  memberIds,
  isFor,
}: Awaited<ReturnType<typeof whoWouldJoin>>) {
  const words = tooManySays(isFor, isFor - memberIds.length);
  if (words) throw new InvalidInput("audience", words);
}

async function refuseSecondMain(tx: Database, main: boolean, besides?: string) {
  const name = main ? await mainChatName(tx, besides) : null;
  if (name !== null)
    throw new InvalidInput(
      "audience",
      `There's already a chat for all current members: ${name}.`,
    );
}

/**
 * Makes a chat for groups, positions and account types. Whoever makes it runs
 * it when they're one of its people. When they aren't, they don't join it, and
 * choose who does.
 */
const create = defineAction({
  name: "chapter-chats.create",
  // Made by the browser, so sending it twice makes one.
  input: z.object({ id, name, ...chosen, adminMemberId: id.optional() }),
  permission: "manage-chapter-chats",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    // Who may was checked before the wait.
    await accessNow(tx, actor, "manage-chapter-chats");
    /** The chat a first try made, if this is a second. */
    const madeBefore = async () => {
      const [chat] = await tx
        .select({
          id: chats.id,
          name: chats.name,
          kind: chats.kind,
          by: chats.startedByMemberId,
        })
        .from(chats)
        .where(eq(chats.id, input.id));
      if (!chat) return null;
      if (chat.kind !== "chapter" || chat.by !== actor.memberId)
        throw new NotFound("That chat");
      return { id: chat.id, name: chat.name, job: null };
    };
    // Before anything is refused: what was chosen may have been deleted since.
    const first = await madeBefore();
    if (first) return first;
    const audience = await chatIsFor(tx, input);
    // The members' rows before the lock on who's in chats, as everywhere.
    await holdMembership(tx, (await whoWouldJoin(tx, audience)).memberIds);
    await lockPeople(tx);
    const meanwhile = await madeBefore();
    if (meanwhile) return meanwhile;
    await refuseSendingOff(tx, actor.memberId);
    await refuseSecondMain(tx, audience === "everyone");
    const joining = await whoWouldJoin(tx, audience);
    refuseTooMany(joining);
    const { memberIds } = joining;
    if (memberIds.length === 0) throw new InvalidInput("audience", NOBODY_CAN);
    const adminId = memberIds.includes(actor.memberId)
      ? actor.memberId
      : input.adminMemberId;
    if (!adminId || !memberIds.includes(adminId))
      throw new InvalidInput("adminMemberId", "Choose a group admin.");
    const job = await makeChapterChat(tx, {
      id: input.id,
      name: input.name,
      audience,
      startedBy: actor.memberId,
      adminId,
      memberIds,
    });
    return { id: input.id, name: input.name, job };
  },
  audit: (_input, chat) =>
    chat.job ? record("Made a chapter chat", chat) : null,
});

export const createChapterChat: Action<{ id: string }> = async (
  db,
  actor,
  input,
) => {
  const result = await create(db, actor, input);
  if (!result.ok) return result;
  const { id, job } = result.data;
  if (job) await tellNow(db, job);
  return { ok: true, data: { id } };
};

/**
 * The chat, with who's in chats held still, for someone who may change it: a
 * group admin in it now, or anyone with "Manage chapter chats". Someone who's
 * neither, and not in it, is answered as if it didn't exist.
 */
async function theirChat(tx: Database, actor: string, chatId: string) {
  await lockPeople(tx);
  const [chat] = await tx
    .select()
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.kind, "chapter")))
    .for("update");
  if (!chat) throw new NotFound("That chat");
  const [me] = await tx
    .select({ isAdmin: chatMembers.isAdmin })
    .from(chatMembers)
    .where(
      and(
        eq(chatMembers.chatId, chatId),
        eq(chatMembers.memberId, actor),
        isNull(chatMembers.leftAt),
      ),
    );
  if (me?.isAdmin || mayManage(await loadAccess(tx, actor))) {
    // Deleted already, it can only be read.
    if (chat.readOnlyUntil) throw new NotFound("That chat");
    return chat;
  }
  throw me ? new Forbidden() : new NotFound("That chat");
}

/** Changes whom a chat is for, and its people with it. */
export const setChapterChatPeople = defineAction({
  name: "chapter-chats.set-people",
  input: z.object({ chatId: id, ...chosen }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    // Held before the lock `theirChat` takes; who may ask is checked there.
    const wanted = await wholeChapterOr(tx, input);
    await holdMembership(tx, (await whoWouldJoin(tx, wanted)).memberIds);
    const chat = await theirChat(tx, actor.memberId, input.chatId);
    const audience = await chatIsFor(tx, input);
    await refuseSecondMain(tx, audience === "everyone", chat.id);
    refuseTooMany(await whoWouldJoin(tx, audience));
    const changed = await changeAudience(tx, chat, audience, actor.memberId);
    return { id: chat.id, name: chat.name, changed };
  },
  audit: (_input, chat) =>
    chat.changed ? record("Changed who's in a chapter chat", chat) : null,
});

/** Changes who can do one thing in a chat. */
export const setChapterChatPermission = defineAction({
  name: "chapter-chats.set-permission",
  // The three lists count only for "some".
  input: z.object({ chatId: id, permission: thing, allows: whoMay, ...chosen }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    const chat = await theirChat(tx, actor.memberId, input.chatId);
    const { permission, allows } = input;
    const says = await changeSetting(
      tx,
      chat,
      permission,
      allows,
      allows === "some" ? await audienceFrom(tx, input) : NOBODY,
    );
    return { id: chat.id, name: chat.name, says };
  },
  audit: (_input, chat) => (chat.says ? record(chat.says, chat) : null),
});

/** Makes someone in a chat one of its group admins, or stops them being one while another stays. */
export const setChapterChatAdmin = defineAction({
  name: "chapter-chats.set-admin",
  input: z.object({ chatId: id, memberId: id, isAdmin: z.boolean() }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const chat = await theirChat(tx, actor.memberId, input.chatId);
    const people = await tx
      .select()
      .from(chatMembers)
      .where(and(eq(chatMembers.chatId, chat.id), isNull(chatMembers.leftAt)));
    const them = people.find((p) => p.memberId === input.memberId);
    if (!them) throw new NotFound("That person");
    const { memberId } = them;
    const name =
      (await loadNamesOrFormer(tx, [memberId])).get(memberId)?.name ?? "";
    const result = { memberId, name, chat: chat.name ?? "" };
    if (them.isAdmin === input.isAdmin) return { ...result, changed: false };
    if (!input.isAdmin && people.filter((p) => p.isAdmin).length === 1)
      throw new InvalidInput(
        "memberId",
        "A chat needs a group admin. Choose another one first.",
      );
    await tx
      .update(chatMembers)
      .set({ isAdmin: input.isAdmin })
      .where(eq(chatMembers.id, them.id));
    await saveChat(tx, chat.id);
    return { ...result, changed: true };
  },
  audit: ({ isAdmin }, { memberId, name, chat, changed }) =>
    changed
      ? {
          summary: isAdmin
            ? `Added a group admin to the chapter chat ${chat}`
            : `Removed a group admin of the chapter chat ${chat}`,
          recordType: "member",
          recordId: memberId,
          recordName: name,
        }
      : null,
});

/** Lets people who join from now on see what was said since this was turned on, or stops that. */
export const setChapterChatEarlier = defineAction({
  name: "chapter-chats.set-earlier",
  input: z.object({ chatId: id, on: z.boolean() }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const chat = await theirChat(tx, actor.memberId, input.chatId);
    const result = { id: chat.id, name: chat.name };
    if (input.on === (chat.earlierVisibleSince !== null))
      return { ...result, changed: false };
    await saveChat(
      tx,
      chat.id,
      { earlierVisibleSince: input.on ? now() : null },
      [
        {
          what: input.on ? "earlier-on" : "earlier-off",
          byMemberId: actor.memberId,
        },
      ],
    );
    return { ...result, changed: true };
  },
  audit: ({ on }, chat) =>
    chat.changed
      ? record(
          on
            ? "Let new people see earlier messages in a chapter chat"
            : "Stopped new people from seeing earlier messages in a chapter chat",
          chat,
        )
      : null,
});

/** Deletes a chat for everyone. Its people can read it for 30 more days. */
export const deleteChapterChat = defineAction({
  name: "chapter-chats.delete",
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const chat = await theirChat(tx, actor.memberId, input.chatId);
    await saveChat(tx, chat.id, {
      readOnlyUntil: new Date(now().getTime() + READABLE_MS),
      readOnlyWhy: "deleted",
      deletedByMemberId: actor.memberId,
    });
    return { id: chat.id, name: chat.name };
  },
  audit: (_input, chat) => record("Deleted a chapter chat", chat),
});

/** Brings a chat back, for whoever deleted it and for 10 minutes. */
export const undoDeleteChapterChat = defineAction({
  name: "chapter-chats.undo-delete",
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockLastAdminCheck(tx);
    await holdWhoWouldFollow(tx, input.chatId);
    await lockPeople(tx);
    const [chat] = await tx
      .select()
      .from(chats)
      .where(and(eq(chats.id, input.chatId), eq(chats.kind, "chapter")))
      .for("update");
    const deletedAt = (chat?.readOnlyUntil?.getTime() ?? 0) - READABLE_MS;
    if (
      !chat ||
      chat.readOnlyWhy !== "deleted" ||
      chat.deletedByMemberId !== actor.memberId
    )
      throw new NotFound("That chat");
    if (now().getTime() > deletedAt + UNDO_MS) {
      const until = formatChapterTime(
        chat.readOnlyUntil!,
        (await getChapterSettings(tx)).timeZone,
        "MMM d",
      );
      throw new InvalidInput(
        "chatId",
        `It's too late to undo. People can read the chat until ${until}, then it's deleted.`,
      );
    }
    if (chat.everyone && (await mainChatName(tx)) !== null)
      throw new InvalidInput(
        "chatId",
        "There's a new chat for all current members, so this one stays deleted.",
      );
    await saveChat(tx, chat.id, {
      readOnlyUntil: null,
      readOnlyWhy: null,
      deletedByMemberId: null,
    });
    // Whatever changed while it was deleted.
    await followChapterChats(tx, chat.id);
    return { id: chat.id, name: chat.name };
  },
  audit: (_input, chat) => record("Brought back a deleted chapter chat", chat),
});

/**
 * Saves a chat's name, description and photo, for whoever its own setting lets.
 * The photo is one the browser sent to the messages service for this chat,
 * which shows none when it's anything else.
 */
export const saveChapterChatDetails = defineAction({
  name: "chapter-chats.save-details",
  input: z.object({
    chatId: id,
    // One left out stays as it is, so nobody's change to it is lost.
    name: name.optional(),
    description: z
      .string()
      .trim()
      .max(LIMITS.chatDescription)
      .transform((typed) => typed || null)
      .optional(),
    photoFileId: z.uuid().lowercase().nullable().optional(),
  }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockPeople(tx);
    const [chat] = await tx
      .select()
      .from(chats)
      .where(and(eq(chats.id, input.chatId), eq(chats.kind, "chapter")))
      .for("update");
    const people = await tx
      .select()
      .from(chatMembers)
      .where(
        and(eq(chatMembers.chatId, input.chatId), isNull(chatMembers.leftAt)),
      );
    const me = people.find((p) => p.memberId === actor.memberId);
    if (!chat?.permissions || !me) throw new NotFound("That chat");
    await refuseSendingOff(tx, actor.memberId);
    const allowed = may(
      {
        inChat: true,
        isAdmin: me.isAdmin,
        maySend: true,
        lets: letsFrom(chat.permissions, me.isAdmin, (one) =>
          me.reachedBy.includes(one),
        ),
      },
      {
        kind: "chapter",
        size: people.length,
        readOnly: chat.readOnlyUntil && {},
        takesMessages: true,
      },
      "edit",
    );
    if (!allowed) throw new Forbidden();

    const setBy = { memberId: actor.memberId, at: now().toISOString() };
    const detailsSet = { ...chat.detailsSet };
    const lines: NewLine[] = [];
    const {
      name = chat.name,
      description = chat.description,
      photoFileId = chat.photoFileId,
    } = input;
    const what: string[] = [];
    if (name !== chat.name) {
      what.push("name");
      detailsSet.name = setBy;
      lines.push({
        what: "named",
        byMemberId: actor.memberId,
        value: name,
      });
    }
    if (photoFileId !== chat.photoFileId) {
      what.push("photo");
      detailsSet.photo = setBy;
      lines.push({ what: "photographed", byMemberId: actor.memberId });
    }
    if (description !== chat.description) {
      what.push("description");
      detailsSet.description = setBy;
      lines.push({ what: "described", byMemberId: actor.memberId });
    }
    const result = { id: chat.id, name, what };
    if (lines.length === 0) return result;
    await saveChat(
      tx,
      chat.id,
      { name, description, photoFileId, detailsSet },
      lines,
    );
    return result;
  },
  audit: (_input, chat) =>
    chat.what.length > 0
      ? // Placeholder copy, not yet worded by the designer: only the name's and
        // the description's are.
        record(
          `Changed a chapter chat's ${new Intl.ListFormat("en-GB").format(chat.what)}`,
          chat,
        )
      : null,
});

// ---- What the screens read ----

const found = <T>(what: T | null): T => {
  if (what === null) throw new NotFound("That chat");
  return what;
};

/** What a chat can be for, to make one or, with `chatId`, to change one. */
export const readChatChoices = defineRead({
  input: z.object({ chatId: id.optional() }),
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor, input }) =>
    found(
      await audienceChoices(
        db,
        await loadAccess(db, actor.memberId),
        input.chatId,
      ),
    ),
});

/** "Who can do what" for one chat. */
export const readChatSettings = defineRead({
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor, input }) =>
    found(
      await chatSettings(
        db,
        await loadAccess(db, actor.memberId),
        input.chatId,
      ),
    ),
});

/** Every chapter chat there is. */
export const readChapterChats = defineRead({
  input: z.object({}),
  permission: "manage-chapter-chats",
  feature: "messages",
  run: async ({ db, actor }) =>
    found(await listChapterChats(db, await loadAccess(db, actor.memberId))),
});

/** What a chat is for by name, for the people in it. */
export const readWhatChatIsFor = defineRead({
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor, input }) =>
    found(
      await whatChatIsFor(
        db,
        await loadAccess(db, actor.memberId),
        input.chatId,
      ),
    ),
});
