"use client";

import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SwitchState } from "@/server/features/store";
import type { Board, BoardSwitch } from "./board-data";
import { WORD, sameChoice } from "./board-words";
import type { Draft } from "./drafts";
import { PeopleChooser, Visibility } from "./feature-details";

// Several ticked features, changed together with the same three choices one
// feature has: in the summary column on desktop, and in a dialog on tablets
// and phones.

const ORDER: SwitchState[] = ["everyone", "some", "off"];

export function SeveralFeatures({
  picked,
  draftOf,
  skipped,
  onPick,
  onPeople,
  board,
  inDialog,
}: {
  picked: BoardSwitch[];
  draftOf: (s: BoardSwitch) => Draft;
  /** Not ready, so the last choice left them Off. */
  skipped: BoardSwitch[];
  onPick: (state: SwitchState) => void;
  onPeople: (chosen: string[]) => void;
  board: Pick<Board, "choices" | "names">;
  inDialog?: boolean;
}) {
  // A feature that isn't ready stays Off, so it doesn't count against the rest.
  const ready = picked.filter((s) => s.notReady === null);
  const counted = (ready.length ? ready : picked).map(draftOf);
  const states = new Set(counted.map((d) => d.state));
  const now = states.size === 1 ? counted[0]!.state : null;
  const lists = counted.map((d) => d.chosen);
  const same = lists.every((l) => sameChoice(l, lists[0]!));
  const tally = ORDER.map(
    (state) =>
      [state, counted.filter((d) => d.state === state).length] as const,
  )
    .filter(([, n]) => n > 0)
    .map(([state, n]) => `${n} ${WORD[state]}`)
    .join(", ");
  return (
    <div className="flex flex-col gap-3">
      <p className={cn("text-fg-muted", TYPE.small)}>
        {picked.map((s) => s.label).join(", ")}
      </p>
      {now === null && (
        <p className={cn("text-fg-muted", TYPE.small)}>
          {`Now: ${tally}. Picking one sets all of them.`}
        </p>
      )}
      <Visibility
        value={now}
        onPick={onPick}
        under={
          same ? (
            <PeopleChooser
              chosen={lists[0]!}
              onChange={onPeople}
              board={board}
              inDialog={inDialog}
            />
          ) : (
            <div className="flex flex-col items-start gap-2">
              <p className={cn("text-fg-muted", TYPE.small)}>
                Each has its own people now.
              </p>
              <Button size="small" onClick={() => onPeople(lists[0]!)}>
                Use the same people
              </Button>
            </div>
          )
        }
      />
      {skipped.map((s) => (
        <p key={s.name} className={cn("text-fg-muted", TYPE.small)}>
          {`${s.label} isn't ready, so it stays Off. ${s.notReady}`}
        </p>
      ))}
    </div>
  );
}
