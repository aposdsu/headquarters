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

type Change = "block" | "unblock";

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
        toast.success(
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
    toast.success(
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
    toast.success(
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
