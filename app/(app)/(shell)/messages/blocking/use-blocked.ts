"use client";

import { useState } from "react";
import { toast, type ExternalToast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { useMessages, useModel } from "../context";
import type { State } from "../model";
import type { MessagesService } from "../service";
import { firstName } from "../words";

const NOBODY: readonly string[] = [];

/** Everyone this member blocked, as far as this tab has been told. */
export const blockedIn = (state: State): readonly string[] =>
  state.you?.blocked ?? NOBODY;
export const useBlocked = () => useModel(blockedIn);

/** Who a one-to-one is with, when this member blocked them. */
export function blockedOther(state: State, chat: ChatView): string | null {
  const [other] = chat.kind === "direct" ? chat.first : [];
  return other && blockedIn(state).includes(other.memberId)
    ? other.memberId
    : null;
}

/**
 * Whether a message is out of sight: in a shared chat, while whoever wrote it
 * is blocked. A one-to-one shows what was said before the block. Goes by who's
 * blocked now, because a message this tab already has isn't sent again when
 * that changes, and by what the service said until it has told who that is.
 */
const isHidden = (state: State, chat: ChatView, message: MessageView) =>
  chat.kind !== "direct" &&
  (state.you ? state.you.blocked.includes(message.from) : message.hidden);

const asHidden = (message: MessageView, hidden: boolean): MessageView =>
  hidden === message.hidden ? message : { ...message, hidden };

/** A chat for its row in the list, its last message hidden or not as it is now. */
export function useRowChat(chat: ChatView): ChatView {
  const { last } = chat;
  const hidden = useModel(
    (state) => last?.kind === "message" && isHidden(state, chat, last),
  );
  if (last?.kind !== "message" || last.hidden === hidden) return chat;
  return { ...chat, last: { ...last, hidden } };
}

/**
 * Whose part in a gray line is left out: someone this member blocked. Until
 * this tab has been told who that is, everyone else's is.
 */
export function useHiddenInLines(): (memberId: string) => boolean {
  const { me } = useMessages();
  const you = useModel((state) => state.you);
  return (memberId) => (you ? you.blocked.includes(memberId) : memberId !== me);
}

/** A message as this member is shown it: hidden or not, unless they chose Show. */
export function useHidden(
  chat: ChatView,
  message: MessageView,
): { view: MessageView; show: () => void } {
  const hidden = useModel((state) => isHidden(state, chat, message));
  const [chosen, setChosen] = useState(false);
  return {
    view: asHidden(message, hidden && !chosen),
    show: () => setChosen(true),
  };
}

type Change = "block" | "unblock";

/** The last toast about each person. */
const said = new Map<string, string | number>();
/**
 * Says what was done, in place of what was said about them before: its Undo
 * would now undo the wrong thing.
 */
function say(memberId: string, words: string, options?: ExternalToast) {
  const last = said.get(memberId);
  if (last !== undefined) toast.dismiss(last);
  said.set(memberId, toast.success(words, options));
}

const failed = (what: Change, name: string) =>
  `Couldn't ${what} ${firstName(name)}. Try again.`;

async function change(
  what: Change,
  service: MessagesService | null,
  memberId: string,
  name: string,
  /** What to say once it's done. */
  says: () => void,
): Promise<boolean> {
  const done = await service?.[what](memberId).catch(() => null);
  if (done?.ok) says();
  else toast.error(done?.words ?? failed(what, name));
  return done?.ok ?? false;
}

/** Undo for a change: says plainly what it did, with no Undo of its own. */
const undo = (
  what: Change,
  ...[service, memberId, name]: [MessagesService | null, string, string]
) =>
  withUndo(
    () =>
      void change(what, service, memberId, name, () =>
        say(
          memberId,
          `${what === "block" ? "Blocked" : "Unblocked"} ${firstName(name)}.`,
        ),
      ),
  );

/** Blocks someone, and says so with Undo. Answers whether it was done. */
export const blockPerson = (
  service: MessagesService | null,
  memberId: string,
  name: string,
) =>
  change("block", service, memberId, name, () =>
    say(
      memberId,
      `Blocked ${firstName(name)}. You can unblock them in Settings, under Privacy.`,
      undo("unblock", service, memberId, name),
    ),
  );

/** Unblocks someone, and says so with Undo. */
export const unblockPerson = (
  service: MessagesService | null,
  memberId: string,
  name: string,
) =>
  change("unblock", service, memberId, name, () =>
    say(
      memberId,
      `Unblocked ${firstName(name)}.`,
      undo("block", service, memberId, name),
    ),
  );

/** Blocking and unblocking one person from a screen, one press at a time. */
export function useBlocking(memberId: string, name: string) {
  const { service } = useMessages();
  const isBlocked = useBlocked().includes(memberId);
  const [saving, setSaving] = useState(false);
  const once = (saves: typeof blockPerson) => async () => {
    if (saving) return false;
    setSaving(true);
    const done = await saves(service, memberId, name);
    setSaving(false);
    return done;
  };
  return {
    isBlocked,
    saving,
    block: once(blockPerson),
    unblock: once(unblockPerson),
  };
}
