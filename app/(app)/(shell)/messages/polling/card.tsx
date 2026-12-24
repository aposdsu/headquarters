"use client";

import { Check } from "lucide-react";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import { cardBox } from "../event-cards/card";
import { WENT_TO } from "../message";
import { TextButton } from "../states";
import { canVote, pollIn, vote, votingIn, withVote } from "./model";
import { WhoVoted } from "./who-voted";

const votesSay = (votes: number) =>
  `${votes} ${votes === 1 ? "vote" : "votes"}`;

/** A poll in the chat: its question, a toggle button for each option, and how many voted. */
export function PollInChat({
  chat,
  message,
}: {
  chat: ChatView;
  message: MessageView;
}) {
  const { model, showSheet } = useMessages();
  const { id, chatId, text } = message;
  const waiting = useModel((state) => votingIn(state)[id]);
  // Not while it's still being sent.
  const isSent = useModel((state) => pollIn(state, message) !== null);
  const mayVote = useModel((state) => canVote(chat, state));
  const poll = waiting ? withVote(message.poll!, waiting) : message.poll!;
  const ended = poll.endedAt !== null;
  const isOpen = isSent && mayVote && !ended;
  const most = Math.max(...poll.options.map(({ votes }) => votes));

  return (
    <div role="group" aria-label={text} className={cn(cardBox, WENT_TO)}>
      <span className="text-base leading-6 font-semibold wrap-anywhere">
        {text}
      </span>
      <span className="text-fg-muted">
        {ended ? "Poll ended" : poll.many ? "Choose any" : "Choose one"}
      </span>
      {/* The chat is read out as it changes, which each vote would be. */}
      <div aria-live="off" className="grid gap-1">
        {poll.options.map((option, i) => {
          const yours = poll.yours.includes(i);
          const strong = ended ? most > 0 && option.votes === most : yours;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={yours}
              // Still reached by keyboard, so its votes can be read.
              aria-disabled={!isOpen || undefined}
              onClick={() => {
                if (isOpen) void vote(model, message, i);
              }}
              className={cn(
                "relative grid min-h-11.5 w-full grid-cols-[1.375rem_1fr_auto] items-center gap-x-2 gap-y-1 rounded-md py-1.5 text-left text-[0.9375rem] focus-inside aria-disabled:cursor-default",
                strong && "font-semibold",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-5 items-center justify-center border",
                  poll.many ? "rounded-[0.3125rem]" : "rounded-full",
                  yours
                    ? "border-accent-emphasis bg-accent-emphasis text-white"
                    : "border-border-field",
                )}
              >
                {yours && <Check className="size-3.5" strokeWidth={3} />}
              </span>
              <span aria-hidden className="min-w-0 wrap-anywhere">
                {option.text}
              </span>
              <span
                aria-hidden
                className="font-normal text-fg-muted tabular-nums"
              >
                {option.votes}
              </span>
              <span className="sr-only">
                {`${option.text}, ${votesSay(option.votes)}`}
              </span>
              <span
                aria-hidden
                className="col-span-2 col-start-2 h-1 overflow-hidden rounded-full bg-progress-track"
              >
                <span
                  className="block h-full rounded-full bg-accent-emphasis transition-[width] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
                  style={{
                    width: `${poll.voters ? (option.votes / poll.voters) * 100 : 0}%`,
                  }}
                />
              </span>
            </button>
          );
        })}
        <span className="mt-1 flex flex-wrap items-center justify-between gap-x-2.5 text-fg-muted">
          <span>
            {poll.voters === 0
              ? "No votes yet"
              : `${poll.voters} ${poll.voters === 1 ? "person" : "people"} voted`}
          </span>
          {isSent && mayVote && poll.voters > 0 && (
            <TextButton
              onClick={() =>
                showSheet({
                  title: "Who voted",
                  body: <WhoVoted chatId={chatId} id={id} question={text} />,
                })
              }
            >
              See who voted
            </TextButton>
          )}
        </span>
      </div>
    </div>
  );
}
