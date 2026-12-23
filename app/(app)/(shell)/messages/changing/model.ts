import { toast } from "sonner";
import type { Refusal } from "@/lib/messages/contract";
import { may } from "@/lib/messages/may";
import { LIMITS, type ChatView, type MessageView } from "@/lib/messages/shapes";
import type { Asked, MessagesModel } from "../model";

// Reacting to a message, and editing or deleting your own: what may be done,
// and what's being done now. It draws nothing.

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

const NOTHING: Changing = { editing: {}, tooLate: {}, reacting: {} };

const OFFLINE =
  "You're offline, so that didn't save. Try again once you're back.";

type Change = Extract<Asked, { type: "react" | "edit" | "delete" }>;

function createChanging(model: MessagesModel) {
  let state = NOTHING;
  const listeners = new Set<() => void>();
  /** The newest reaction to each message, so an older answer changes nothing. */
  const newest = new Map<string, symbol>();

  function set(change: Partial<Changing>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  function setEditing(chatId: string, to: Editing | null) {
    const { [chatId]: _, ...others } = state.editing;
    set({ editing: to ? { ...others, [chatId]: to } : others });
  }

  /** Null once it's done, or why it wasn't. */
  async function ask(command: Change): Promise<Refusal | "offline" | null> {
    if (model.state.connection.is !== "open") return "offline";
    const answer = await model.ask(command);
    if (answer?.type === "done") return null;
    return answer?.type === "refused" ? answer.why : "failed";
  }
  const say = (why: Refusal | "offline", failed: string) =>
    toast.error(why === "offline" ? OFFLINE : failed);

  return {
    get state() {
      return state;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Reacts, or takes it back when it's the one they have. */
    async react(message: MessageView, me: string, emoji: string) {
      const { id, chatId } = message;
      const had = id in state.reacting ? state.reacting[id] : undefined;
      const now = had === undefined ? yoursIn(message.reactions, me) : had;
      const next = now === emoji ? null : emoji;
      if (model.state.connection.is !== "open") return void say("offline", "");
      const turn = Symbol();
      newest.set(id, turn);
      set({ reacting: { ...state.reacting, [id]: next } });
      const why = await ask({
        type: "react",
        chatId,
        messageId: id,
        emoji: next,
      });
      if (newest.get(id) === turn) {
        newest.delete(id);
        const { [id]: _, ...others } = state.reacting;
        set({ reacting: others });
      }
      if (why) say(why, "Couldn't add your reaction. Try again.");
    },

    startEditing(message: MessageView) {
      setEditing(message.chatId, {
        messageId: message.id,
        text: message.text,
        saving: false,
      });
    },
    setEdited(chatId: string, text: string) {
      const editing = state.editing[chatId];
      if (editing) setEditing(chatId, { ...editing, text });
    },
    stopEditing: (chatId: string) => setEditing(chatId, null),
    async saveEdited(chatId: string) {
      const editing = state.editing[chatId];
      if (!editing || editing.saving) return;
      const { messageId } = editing;
      const text = editing.text.trim();
      if (!text) return;
      setEditing(chatId, { ...editing, saving: true });
      const why = await ask({ type: "edit", chatId, messageId, text });
      const now = state.editing[chatId];
      // Cancelled, or another one opened, while it was being saved.
      if (now?.messageId !== messageId) {
        if (why) say(why, "Couldn't save your change. Try again.");
        return;
      }
      if (!why) return setEditing(chatId, null);
      if (why !== "edit-too-late") {
        setEditing(chatId, { ...now, saving: false });
        return void say(why, "Couldn't save your change. Try again.");
      }
      // The words stay in the box, to send as a new one, over what was there.
      const draft = model.state.drafts[chatId];
      const words = draft ? `${now.text}\n${draft}` : now.text;
      model.setDraft(chatId, words);
      set({ tooLate: { ...state.tooLate, [chatId]: words } });
      setEditing(chatId, null);
    },

    /** Whether it's deleted now. */
    async remove({ chatId, id }: MessageView): Promise<boolean> {
      const why = await ask({ type: "delete", chatId, messageId: id });
      if (why) say(why, "Couldn't delete the message. Try again.");
      else if (state.editing[chatId]?.messageId === id)
        setEditing(chatId, null);
      return !why;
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
