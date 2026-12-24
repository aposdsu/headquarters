"use client";

import { useEffect, useState } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel } from "../context";
import { TextButton } from "../states";
import { followVoters, pollIn } from "./model";

/** The people who chose each option. It follows the poll while it's open. */
export function WhoVoted({
  chatId,
  id,
  question,
}: {
  chatId: string;
  id: string;
  question: string;
}) {
  const { model, me, nameOf } = useMessages();
  const poll = useModel((state) => pollIn(state, { chatId, id }));
  const [chosen, setChosen] = useState<string[][] | "failed" | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(
    () =>
      followVoters(model, { chatId, id }, (now) =>
        // Without an answer, what's here already stays.
        setChosen((before) => now ?? before ?? "failed"),
      ),
    [model, chatId, id, tries],
  );

  if (chosen === "failed")
    return (
      <p role="alert" className="py-4 text-center text-fg-muted">
        {/* Placeholder words, until the design has some for this. */}
        {"Couldn't load who voted. "}
        <TextButton
          onClick={() => {
            setChosen(null);
            setTries(tries + 1);
          }}
        >
          Try again
        </TextButton>
      </p>
    );
  if (!chosen || !poll)
    return (
      <div role="status" aria-label="Loading who voted…">
        <SkeletonRows />
      </div>
    );
  return (
    <>
      <p className="wrap-anywhere">{question}</p>
      {poll.options.map((option, i) => {
        const ids = [...(chosen[i] ?? [])].sort(
          (a, b) => Number(b === me) - Number(a === me),
        );
        return (
          <section key={i} className="pt-3">
            <h3 className={cn("wrap-anywhere text-fg-muted", TYPE.label)}>
              {`${option.text} · ${ids.length}`}
            </h3>
            {ids.length === 0 ? (
              <p className="py-1 text-fg-muted">No votes.</p>
            ) : (
              <ul>
                {ids.map((one) => (
                  <li key={one} className="flex min-h-11 items-center gap-3">
                    <PersonPhoto memberId={one} size="message" />
                    <span className="min-w-0 wrap-anywhere">
                      {one === me ? "You" : nameOf(one, chatId)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}
