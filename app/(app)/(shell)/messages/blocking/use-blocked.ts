"use client";

import { useState } from "react";
import { toast } from "sonner";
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
 * A message as this member is shown it: out of sight in a shared chat while
 * whoever wrote it is blocked, unless they chose Show. A one-to-one shows what
 * was said before the block. Goes by who's blocked now, because a message
 * already on screen isn't sent again when that changes.
 */
export function useHidden(
  chat: ChatView,
  message: MessageView,
): { view: MessageView; show: () => void } {
  const blocked = useModel((state) => state.you?.blocked);
  const [chosen, setChosen] = useState(false);
  const theirs = blocked ? blocked.includes(message.from) : message.hidden;
  const hidden = theirs && chat.kind !== "direct" && !chosen;
  return {
    view: hidden === message.hidden ? message : { ...message, hidden },
    show: () => setChosen(true),
  };
}

const failed = (what: "block" | "unblock", name: string) =>
  `Couldn't ${what} ${firstName(name)}. Try again.`;

/** Blocks someone, and says so with Undo. Answers whether it was done. */
export async function blockPerson(
  service: MessagesService | null,
  memberId: string,
  name: string,
): Promise<boolean> {
  const done = await service?.block(memberId).catch(() => null);
  if (!done?.ok) {
    toast.error(done?.words ?? failed("block", name));
    return false;
  }
  toast.success(
    `Blocked ${firstName(name)}. To unblock, go to Message settings.`,
    withUndo(() => void unblockPerson(service, memberId, name)),
  );
  return true;
}

/** Unblocks someone, and says so with Undo. */
export async function unblockPerson(
  service: MessagesService | null,
  memberId: string,
  name: string,
): Promise<boolean> {
  const done = await service?.unblock(memberId).catch(() => null);
  if (!done?.ok) {
    toast.error(done?.words ?? failed("unblock", name));
    return false;
  }
  toast.success(
    `Unblocked ${firstName(name)}.`,
    withUndo(() => void blockPerson(service, memberId, name)),
  );
  return true;
}

/** Blocking and unblocking one person from a screen, one press at a time. */
export function useBlocking(memberId: string, name: string) {
  const { service } = useMessages();
  const isBlocked = useBlocked().includes(memberId);
  const [saving, setSaving] = useState(false);
  const once = (change: typeof blockPerson) => async () => {
    if (saving) return false;
    setSaving(true);
    const done = await change(service, memberId, name);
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
