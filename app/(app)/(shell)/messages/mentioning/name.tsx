"use client";

import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import { PersonSheet, YouSheet } from "../people/person";

/** Someone's name in a message, as it was written, which opens them. */
export function MentionedName({
  chatId,
  memberId,
  mine,
  children,
}: {
  chatId: string;
  memberId: string;
  /** In a message of the member looking, which has a color of its own. */
  mine: boolean;
  children: string;
}) {
  const { me, people, showSheet } = useMessages();
  const inChat = useModel((state) => state.rooms[chatId]?.people);
  const you = memberId === me;
  const look = cn(
    "font-semibold",
    you && !mine && "rounded bg-attention-muted px-[0.1875rem] text-fg-default",
  );
  // Someone who has left the chapter has nothing to open.
  const isKnown =
    you ||
    people?.has(memberId) ||
    inChat?.some((one) => one.memberId === memberId);
  if (!isKnown) return <span className={look}>{children}</span>;
  return (
    <button
      type="button"
      onClick={() =>
        showSheet({
          Whole: () =>
            you ? (
              <YouSheet chatId={chatId} />
            ) : (
              <PersonSheet chatId={chatId} memberId={memberId} />
            ),
        })
      }
      className={cn(
        look,
        "inline text-left wrap-anywhere whitespace-pre-wrap hover:underline focus-visible:outline-current",
      )}
    >
      {children}
    </button>
  );
}
