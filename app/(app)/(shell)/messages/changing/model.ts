import { toast } from "sonner";
import type { MessagesEvent, Refusal } from "@/lib/messages/contract";
import { may } from "@/lib/messages/may";
import { LIMITS, type ChatView, type MessageView } from "@/lib/messages/shapes";
import { mentionsFor } from "../mentioning/model";
import type { Asked, MessagesModel } from "../model";
import { refusedSays } from "./limits";

// Reacting to a message, editing or deleting your own, and removing someone
// else's: what may be done, and what's being done now. It draws nothing.

export const QUICK = ["👍", "❤️", "😂", "🎉", "😮", "😢"] as const;

type Reactions = MessageView["reactions"];

/** How many pills show before the rest are counted. */
const PILLS = 4;

/**
 * The pills under a message: all of them up to four kinds, then the three most
 * used, always this member's among them, and how many more kinds there are.
 */
export function pillsOf(
  reactions: Reactions,
  me: string,
): { shown: Reactions; more: number } {
  if (reactions.length <= PILLS) return { shown: reactions, more: 0 };
  const shown = reactions.slice(0, PILLS - 1);
  const yours = reactions.find((one) => one.memberIds.includes(me));
  if (yours && !shown.includes(yours)) shown[shown.length - 1] = yours;
  return { shown, more: reactions.length - shown.length };
}

export const yoursIn = (reactions: Reactions, me: string) =>
  reactions.find((one) => one.memberIds.includes(me))?.emoji ?? null;

/** The reactions as they'll be once this member's own is this one, or none. */
export function withYours(
  reactions: Reactions,
  me: string,
  emoji: string | null,
): Reactions {
  if (yoursIn(reactions, me) === emoji) return reactions;
  const others = reactions
    .map((one) => ({
      ...one,
      memberIds: one.memberIds.filter((id) => id !== me),
    }))
    .filter((one) => one.memberIds.length > 0);
  if (emoji === null) return others;
  const same = others.find((one) => one.emoji === emoji);
  if (same) same.memberIds.push(me);
  else others.push({ emoji, memberIds: [me] });
  return others.sort((a, b) => b.memberIds.length - a.memberIds.length);
}

/** Whether a message's words can still be changed from here. */
export const canEdit = (
  chat: ChatView,
  message: MessageView,
  mine: boolean,
  now: number,
) =>
  mine &&
  !message.gone &&
  !message.poll &&
  message.text.trim() !== "" &&
  now <= message.at + LIMITS.editMs &&
  may(chat.you, chat, "write");

// ---- What's being done now ----

export type Editing = {
  messageId: string;
  /** What's in the box now. */
  text: string;
  saving: boolean;
};

export type Changing = {
  /** By chat. */
  editing: Readonly<Record<string, Editing>>;
  /** Words whose change came after the 5 minutes, back in the box, by chat. */
  tooLate: Readonly<Record<string, string>>;
  /** Reactions that aren't answered yet, by message. */
  reacting: Readonly<Record<string, string | null>>;
};

const without = <T>(all: Readonly<Record<string, T>>, key: string) =>
  Object.fromEntries(Object.entries(all).filter(([one]) => one !== key));

/** Where the model keeps it. */
const KEPT = "changing";
const NOTHING: Changing = { editing: {}, tooLate: {}, reacting: {} };

export const OFFLINE =
  "You're offline, so that didn't save. Try again once you're back.";

type Change = Extract<Asked, { type: "react" | "edit" | "delete" | "remove" }>;

/** What's being changed now, from what the model keeps. */
export const changingIn = (state: MessagesModel["state"]): Changing =>
  (state.kept[KEPT] as Changing | undefined) ?? NOTHING;

/** One with photos or files may lose its words. */
export const holdsFiles = (
  { rooms }: MessagesModel["state"],
  chatId: string,
  messageId: string,
): boolean =>
  rooms[chatId]?.items.some(
    (item) =>
      item.id === messageId && item.kind === "message" && item.files.length > 0,
  ) ?? false;

function createChanging(model: MessagesModel) {
  /** The newest reaction to each message, so an older answer changes nothing. */
  const newest = new Map<string, symbol>();

  const now = () => changingIn(model.state);
  const set = (change: Partial<Changing>) =>
    model.keep(KEPT, { ...now(), ...change });
  function setEditing(chatId: string, to: Editing | null) {
    const editing = without(now().editing, chatId);
    set({ editing: to ? { ...editing, [chatId]: to } : editing });
  }

  // One deleted from somewhere else has nothing left to edit.
  model.subscribe(() => {
    for (const [chatId, { messageId }] of Object.entries(now().editing)) {
      const { items } = model.state.rooms[chatId] ?? { items: [] };
      const message = items.find((one) => one.id === messageId);
      if (message?.kind === "message" && message.gone) setEditing(chatId, null);
    }
  });

  /** Null once it's done, or why it wasn't, with the service's answer. */
  async function ask(
    command: Change,
  ): Promise<[Refusal | "offline" | null, MessagesEvent | null]> {
    if (model.state.connection.is !== "open") return ["offline", null];
    const answer = await model.ask(command);
    if (answer?.type === "done") return [null, answer];
    return [answer?.type === "refused" ? answer.why : "failed", answer];
  }
  const say = (
    why: Refusal | "offline",
    failed: string,
    answer: MessagesEvent | null,
  ) =>
    toast.error(
      why === "offline" ? OFFLINE : refusedSays(model, answer, failed),
    );

  return {
    /** Reacts, or takes it back when it's the one they have. */
    async react(message: MessageView, me: string, emoji: string) {
      const { id, chatId } = message;
      const waiting = now().reacting[id];
      const has =
        waiting === undefined ? yoursIn(message.reactions, me) : waiting;
      const next = has === emoji ? null : emoji;
      if (model.state.connection.is !== "open")
        return void say("offline", "", null);
      const turn = Symbol();
      newest.set(id, turn);
      set({ reacting: { ...now().reacting, [id]: next } });
      const [why, answer] = await ask({
        type: "react",
        chatId,
        messageId: id,
        emoji: next,
      });
      if (newest.get(id) === turn) {
        newest.delete(id);
        set({ reacting: without(now().reacting, id) });
      }
      if (why) say(why, "Couldn't add your reaction. Try again.", answer);
    },

    startEditing(message: MessageView) {
      setEditing(message.chatId, {
        messageId: message.id,
        text: message.text,
        saving: false,
      });
    },
    setEdited(chatId: string, text: string) {
      const editing = now().editing[chatId];
      if (editing) setEditing(chatId, { ...editing, text });
    },
    stopEditing: (chatId: string) => setEditing(chatId, null),
    async saveEdited(chatId: string) {
      const editing = now().editing[chatId];
      if (!editing || editing.saving) return;
      const { messageId } = editing;
      const text = editing.text.trim();
      if (!text && !holdsFiles(model.state, chatId, messageId)) return;
      setEditing(chatId, { ...editing, saving: true });
      const mentions = mentionsFor(model.state, chatId, text, messageId);
      const [why, answer] = await ask({
        type: "edit",
        chatId,
        messageId,
        text,
        ...(mentions.length > 0 && { mentions }),
      });
      const after = now().editing[chatId];
      // Deleted meanwhile, which the chat says in its place.
      if (why === "gone") {
        if (after?.messageId === messageId) setEditing(chatId, null);
        return;
      }
      // Cancelled, or another one opened, while it was being saved.
      if (after?.messageId !== messageId) {
        if (why) say(why, "Couldn't save your change. Try again.", answer);
        return;
      }
      if (!why) return setEditing(chatId, null);
      if (why !== "edit-too-late") {
        setEditing(chatId, { ...after, saving: false });
        return void say(why, "Couldn't save your change. Try again.", answer);
      }
      // The words stay in the box, to send as a new one, over what was there.
      const draft = model.state.drafts[chatId];
      const words = draft ? `${after.text}\n${draft}` : after.text;
      model.setDraft(chatId, words);
      set({ tooLate: { ...now().tooLate, [chatId]: words } });
      setEditing(chatId, null);
    },

    /** Whether it's deleted now. */
    async remove({ chatId, id }: MessageView): Promise<boolean> {
      const [why, answer] = await ask({
        type: "delete",
        chatId,
        messageId: id,
      });
      if (why) say(why, "Couldn't delete the message. Try again.", answer);
      else if (now().editing[chatId]?.messageId === id)
        setEditing(chatId, null);
      return !why;
    },

    /** Takes someone else's from everyone in a chapter chat. */
    async removeTheirs({ chatId, id }: MessageView): Promise<void> {
      const [why, answer] = await ask({
        type: "remove",
        chatId,
        messageId: id,
      });
      if (why) say(why, "Couldn't remove the message. Try again.", answer);
      else toast.success("Message removed.");
    },
  };
}

export type ChangingModel = ReturnType<typeof createChanging>;

const all = new WeakMap<MessagesModel, ChangingModel>();

/** The one that goes with these Messages, for as long as they're there. */
export function changingOf(model: MessagesModel): ChangingModel {
  let changing = all.get(model);
  if (!changing) all.set(model, (changing = createChanging(model)));
  return changing;
}
