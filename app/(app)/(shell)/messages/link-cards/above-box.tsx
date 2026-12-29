"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect } from "react";
import type { ChatView } from "@/lib/messages/shapes";
import { now } from "@/server/clock";
import { clockTime } from "../words";
import { useMessages, useModel } from "../context";
import type { Box } from "../part";
import { Thumb } from "./card";
import {
  dropOld,
  forget,
  keepPlain,
  linkIn,
  read,
  shownWith,
  writingIn,
} from "./writing";

/** How long a link has stood still before it's read, so half an address isn't. */
const TYPED_MS = 500;

/** The card of the link that's about to be sent, above the box. */
export function LinkAboveBox({ chat, box }: { chat: ChatView; box: Box }) {
  const { model, timeZone } = useMessages();
  const { chatId } = chat;
  const { text } = box;
  const address = linkIn(text);
  const isNew = useModel((state) => {
    const { address: asked, plain } = writingIn(state, chatId);
    return (
      address !== null &&
      address !== asked &&
      !plain.includes(address) &&
      state.connection.is === "open"
    );
  });
  useEffect(() => {
    if (!isNew || !address) return;
    const timer = setTimeout(() => void read(model, chatId, address), TYPED_MS);
    return () => clearTimeout(timer);
  }, [isNew, address, model, chatId]);
  useEffect(() => {
    if (!address) forget(model, chatId);
  }, [address, model, chatId]);

  const cardUntil = useModel((state) => writingIn(state, chatId).cardUntil);
  useEffect(() => {
    const left = cardUntil - now().getTime();
    if (left <= 0) return;
    const timer = setTimeout(() => dropOld(model, chatId), left + 1);
    return () => clearTimeout(timer);
  }, [cardUntil, model, chatId]);

  // What the model keeps is the same until it changes, and this is made anew.
  const card = useModel((state) => shownWith(state, chatId, text)?.card);
  const isPrivate = useModel(
    (state) => shownWith(state, chatId, text)?.isPrivate,
  );
  const paused = useModel((state) => shownWith(state, chatId, text)?.paused);
  if (!address) return null;
  if (paused)
    return (
      <p
        role="status"
        className="flex items-center gap-2 px-4 pt-2 pb-0.5 text-sm text-fg-muted"
      >
        <CircleAlert aria-hidden className="size-4 shrink-0" />
        {`Link previews are paused for today. You can still send the link.${
          paused.until
            ? ` Previews return after ${clockTime(paused.until, timeZone)}.`
            : ""
        }`}
      </p>
    );
  if (isPrivate)
    return (
      <p
        role="status"
        className="flex items-center gap-2 px-4 pt-2 pb-0.5 text-sm text-fg-muted"
      >
        <CircleAlert aria-hidden className="size-4 shrink-0" />
        Only people given access can open this. Share it so anyone with the link
        can view.
      </p>
    );
  if (!card) return null;
  return (
    <div className="flex px-4 pt-2.5 pb-0.5">
      <div className="relative flex min-h-16 max-w-[min(17.5rem,100%)] items-center gap-2 rounded-[0.625rem] bg-control-hover py-1 pr-10 pl-1 text-sm">
        <Thumb card={card} />
        <span className="min-w-0">
          <span className="block truncate font-semibold">{card.title}</span>
          {/* All of it: its end says whose site it is. */}
          <span className="block wrap-anywhere text-fg-muted">{card.site}</span>
        </span>
        <button
          type="button"
          aria-label="Remove preview, keep the link"
          onClick={() => {
            keepPlain(model, chatId, address);
            box.focus();
          }}
          className="absolute top-1 right-1 flex size-6.5 items-center justify-center rounded-full bg-fg-default text-canvas before:absolute before:-inset-y-1 before:-right-1 before:-left-3.5"
        >
          <X aria-hidden className="size-3.5" strokeWidth={3} />
        </button>
      </div>
    </div>
  );
}
