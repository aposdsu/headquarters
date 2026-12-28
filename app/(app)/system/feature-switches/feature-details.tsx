"use client";

import { Clock } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { MemberPicker } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SwitchState } from "@/server/features/store";
import type { Change, Choice } from "@/server/features/switches";
import { MutedRow } from "../../(shell)/groups/parts";
import type { Board, BoardSwitch } from "./board-data";
import { people } from "./board-words";
import type { Draft } from "./drafts";

// A feature's details: who has it, choosing some people, and its history.
// In the summary column on desktop, and on the feature's own page on tablets
// and phones. Several ticked features get the same three choices.

export const STATES = [
  {
    value: "off",
    label: "Off",
    detail:
      "Nobody has it. Its pages say “Page not found”. Nothing in it is deleted.",
  },
  {
    value: "some",
    label: "Some people",
    detail: "Only the people and groups you choose, to try it first.",
  },
  {
    value: "everyone",
    label: "Everyone",
    detail: "Every member whose permissions allow it.",
  },
] as const;

export const NOBODY =
  "Choose at least one person, group, position or account type.";

const key = (c: { kind: string; id: string }) => `${c.kind}:${c.id}`;

/** Everyone the chosen reach, each person once. */
export function reachOf(choices: Choice[], chosen: string[]): Set<string> {
  return new Set(
    choices.filter((c) => chosen.includes(key(c))).flatMap((c) => c.reach),
  );
}

/** "Not ready:" and the code's reason. */
export function NotReadyLine({ reason }: { reason: string }) {
  return (
    <span className={cn("flex items-start gap-1.5 text-fg-muted", TYPE.small)}>
      <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-attention-fg" />
      <span>{`Not ready: ${reason}`}</span>
    </span>
  );
}

/** "Visibility": Off, Some people and Everyone, with what's under Some people while it's picked. */
export function Visibility({
  value,
  locked,
  onPick,
  under,
}: {
  /** What's picked, or nothing when the features differ. */
  value: SwitchState | null;
  locked?: (state: SwitchState) => boolean;
  onPick: (state: SwitchState) => void;
  under?: ReactNode;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className={cn("mb-1", TYPE.label)}>Visibility</legend>
      {STATES.map((o) => {
        const off = locked?.(o.value) ?? false;
        return (
          <div key={o.value}>
            <label
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2 py-1 lg:min-h-8",
                off && "cursor-not-allowed opacity-50",
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                disabled={off}
                onChange={() => onPick(o.value)}
                className="mt-1 size-4 shrink-0 accent-accent-emphasis"
              />
              <span>
                {o.label}
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {o.detail}
                </span>
              </span>
            </label>
            {o.value === "some" && value === "some" && under && (
              <div className="mb-2 ml-6">{under}</div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/** The people chooser, with who it reaches or that nobody is chosen. */
export function PeopleChooser({
  chosen: wanted,
  onChange,
  board,
  inDialog = false,
}: {
  chosen: string[];
  onChange: (chosen: string[]) => void;
  board: Pick<Board, "choices" | "names">;
  inDialog?: boolean;
}) {
  const errorId = useId();
  const items = board.choices.map((c) => ({ ...c, id: key(c) }));
  // A choice since deleted is no longer offered, so it drops out here.
  const chosen = wanted.filter((id) => items.some((i) => i.id === id));
  return (
    <>
      <MemberPicker
        members={items}
        chosen={chosen}
        onChange={onChange}
        label="Add a person or group"
        placeholder="Add a person or group"
        title="Choose who sees it"
        inDialog={inDialog}
        describedBy={chosen.length ? undefined : errorId}
        error={chosen.length ? undefined : NOBODY}
      />
      {chosen.length === 0 ? (
        <FieldError id={errorId}>{NOBODY}</FieldError>
      ) : (
        <Reach reached={reachOf(board.choices, chosen)} names={board.names} />
      )}
    </>
  );
}

/** One feature's Visibility, with the people chooser under Some people. */
export function WhoSeesIt({
  s,
  draft,
  onChange,
  board,
  inDialog,
}: {
  s: BoardSwitch;
  draft: Draft;
  onChange: (draft: Draft) => void;
  board: Pick<Board, "choices" | "names">;
  inDialog?: boolean;
}) {
  return (
    <Visibility
      value={draft.state}
      locked={(state) => s.notReady !== null && state !== "off"}
      onPick={(state) => onChange({ ...draft, state })}
      under={
        <PeopleChooser
          chosen={draft.chosen}
          onChange={(chosen) => onChange({ ...draft, chosen })}
          board={board}
          inDialog={inDialog}
        />
      }
    />
  );
}

/** "7 people see it.", counting each person once, with who they are. */
function Reach({
  reached,
  names,
}: {
  reached: Set<string>;
  names: [string, string][];
}) {
  const [open, setOpen] = useState(false);
  const n = reached.size;
  return (
    <div className={cn("mt-2 text-fg-muted", TYPE.small)}>
      <span>{`${people(n)} ${n === 1 ? "sees" : "see"} it.`}</span>{" "}
      {n > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-link"
        >
          See who
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Visibility"
          description={people(n)}
          footer={
            <DialogClose asChild>
              <Button>Close</Button>
            </DialogClose>
          }
        >
          <ul>
            {names
              .filter(([id]) => reached.has(id))
              .map(([id, name]) => (
                <li key={id} className="py-1">
                  {name}
                </li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// The last three, since the question is what changed lately; then ten more.
const FIRST = 3;
const MORE = 10;

const said = ({ who, what }: Change) =>
  who.kind === "member"
    ? `${who.name}, admin, ${what}.`
    : who.kind === "developer"
      ? `A developer ${what}.`
      : who.named
        ? `${who.name}, ${what}.`
        : `A system admin ${what}.`;

/** Every saved change to one feature, newest first, ten rows at a time. */
export function History({ changes }: { changes: Change[] }) {
  const [shown, setShown] = useState(FIRST);
  const total = changes.length;
  const left = total - Math.min(shown, total);
  return (
    <div>
      <Section title="History">
        <ul>
          {total === 0 && <MutedRow>Not changed yet.</MutedRow>}
          {changes.slice(0, shown).map((c) => (
            <li
              key={c.id}
              className="border-border-muted px-4 py-3 not-first:border-t"
            >
              <span className="block">{said(c)}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {c.when}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      {total > FIRST && (
        <div className="mt-3 flex flex-col items-start gap-2">
          <span className={cn("text-fg-muted", TYPE.small)}>
            {left ? `${shown} of ${total}` : `That's all ${total}.`}
          </span>
          {left > 0 && (
            <Button onClick={() => setShown(shown + MORE)}>
              {left > MORE ? `Show ${MORE} more` : `Show the last ${left}`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A box with its heading, as the column's other boxes. */
export function Section({
  title,
  count,
  aside,
  head,
  children,
  label,
}: {
  title: string;
  count?: number;
  /** On the header's right. */
  aside?: ReactNode;
  /** Before the title, such as the Not saved dot. */
  head?: ReactNode;
  children: ReactNode;
  /** Its accessible name, when it isn't the title. */
  label?: string;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={label ? undefined : id}
      aria-label={label}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        {head}
        <h2 id={id} className={cn("min-w-0", TYPE.sectionTitle)}>
          {title}
        </h2>
        {count !== undefined && <Counter>{count}</Counter>}
        {aside && <span className="ml-auto flex items-center">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** The chosen feature's box in the column, with its history under it. */
export function ChosenFeature({
  s,
  draft,
  onChange,
  board,
}: {
  s: BoardSwitch;
  draft: Draft;
  onChange: (draft: Draft) => void;
  board: Pick<Board, "choices" | "names" | "changes">;
}) {
  return (
    <>
      <Section title={s.label}>
        <div className="flex flex-col gap-3 p-4">
          {s.everyoneSince && <ReadyFlash since={s.everyoneSince} />}
          <p className={cn("text-fg-muted", TYPE.small)}>{s.covers}</p>
          {s.notReady && <NotReadyLine reason={s.notReady} />}
          <WhoSeesIt s={s} draft={draft} onChange={onChange} board={board} />
        </div>
      </Section>
      <History
        key={s.name}
        changes={board.changes.filter((c) => c.name === s.name)}
      />
    </>
  );
}

/** The column before anything is chosen: what to do here, and what each choice means. */
export function ChooseAFeature() {
  return (
    <Section title="Choose a feature">
      <p className={cn("px-4 pt-3 pb-2 text-fg-muted", TYPE.small)}>
        Pick one from the list to change who has it and see its history. Tick
        several to change them together.
      </p>
      <dl>
        {STATES.map((o) => (
          <div
            key={o.value}
            className="border-border-muted px-4 py-2 not-first:border-t"
          >
            <dt className="font-semibold">{o.label}</dt>
            <dd className={cn("text-fg-muted", TYPE.small)}>{o.detail}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export function ReadyFlash({ since }: { since: string }) {
  return (
    <Flash variant="info">
      {`On for everyone since ${since}. A developer can now take this switch out of the app.`}
    </Flash>
  );
}
