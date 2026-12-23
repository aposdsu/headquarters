import { Check, Minus } from "lucide-react";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SwitchOnTerm } from "@/server/term-start";
import { Box } from "../../../(shell)/groups/parts";
import { choiceLine, isTicked, termLine, type Ticks } from "./term-words";

/**
 * A box with a row for each term that isn't over. In the question before
 * "Start a new term" goes on for everyone, each one that can be chosen has a
 * checkbox.
 */
export function TermsBox({
  title,
  terms,
  choose,
}: {
  title: string;
  terms: SwitchOnTerm[];
  choose?: { ticks: Ticks; onTick: (id: string, ticked: boolean) => void };
}) {
  return (
    <Box title={title}>
      {terms.map((term) => (
        <li
          key={term.id}
          className="border-border-muted px-4 py-3 not-first:border-t"
        >
          {choose && term.what === "choose" ? (
            <Choice term={term} {...choose} />
          ) : (
            <Row term={term} />
          )}
        </li>
      ))}
    </Box>
  );
}

function Choice({
  term,
  ticks,
  onTick,
}: {
  term: SwitchOnTerm;
  ticks: Ticks;
  onTick: (id: string, ticked: boolean) => void;
}) {
  const ticked = isTicked(term, ticks);
  return (
    <CheckboxRow
      checked={ticked}
      onCheckedChange={(next) => onTick(term.id, next)}
      detail={
        <span className={ticked ? undefined : "text-attention-fg"}>
          {choiceLine(term, ticked)}
        </span>
      }
    >
      {`Carry over into ${term.name}`}
    </CheckboxRow>
  );
}

function Row({ term }: { term: SwitchOnTerm }) {
  const left =
    term.what === "leave" ||
    term.nothingYet ||
    (term.what === "choose" && !term.ticked);
  const Icon = left ? Minus : Check;
  return (
    <div className="flex gap-2">
      <Icon aria-hidden className="mt-1 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0">
        <p className={TYPE.itemTitle}>{term.name}</p>
        <p className={cn("text-fg-muted", TYPE.small)}>{termLine(term)}</p>
      </div>
    </div>
  );
}
