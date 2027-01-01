"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SwitchOnTerm } from "@/server/term-start";
import type { BoardSwitch } from "./board-data";
import { changesCount, fromTo, saveLabel } from "./board-words";
import type { Draft } from "./drafts";
import { TermsBox } from "./term-rows";
import {
  questionWords,
  settledBefore,
  stopWords,
  type Ticks,
} from "./term-words";

export const START_A_TERM = "start-a-term";
const TWO_STEP = "two-step-sign-in";

/** One change on its way to being saved, with how many people each side reaches. */
export type Pending = {
  s: BoardSwitch;
  draft: Draft;
  /** Who Some people reaches now, when that's the saved state. */
  savedReach?: number;
  /** Who Some people would reach, when that's the new state. */
  draftReach?: number;
};

const blocked = (p: Pending) =>
  (p.s.notReady !== null && p.draft.state !== "off") ||
  (p.draft.state === "some" && p.draft.chosen.length === 0);

/** The changes a save sends: those that can be saved. */
export const sendable = (list: Pending[]) => list.filter((p) => !blocked(p));

/** Whether this save turns "Start a new term" on for everyone, which asks about the terms. */
export const asksAboutTerms = (list: Pending[]) =>
  sendable(list).some(
    (p) =>
      p.s.name === START_A_TERM &&
      p.draft.state === "everyone" &&
      p.s.state !== "everyone",
  );

/** "Save these 2 changes?": every change, what it means, and the terms question. */
export function SaveQuestion({
  open,
  list,
  terms,
  ticks,
  onTick,
  termsChanged,
  busy,
  onSave,
  onClose,
}: {
  open: boolean;
  list: Pending[];
  terms: SwitchOnTerm[];
  ticks: Ticks;
  onTick: (id: string, ticked: boolean) => void;
  /** What the server said when the terms changed while this was open. */
  termsChanged: string | null;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const changedNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (termsChanged) changedNotice.current?.focus();
  }, [termsChanged]);
  const ok = sendable(list);
  const nobody = list.filter(
    (p) => p.draft.state === "some" && p.draft.chosen.length === 0,
  );
  const notReady = list.filter(
    (p) => p.s.notReady !== null && p.draft.state !== "off",
  );
  const n = ok.length;
  const offs = ok.filter((p) => p.draft.state === "off");
  const term = ok.find((p) => p.s.name === START_A_TERM);
  const stops =
    term && term.s.state === "everyone" && term.draft.state !== "everyone";
  const asks = asksAboutTerms(list);
  const words = asks ? questionWords(terms) : null;
  const title =
    n === 0
      ? "Nothing can be saved yet"
      : n === 1
        ? "Save this change?"
        : `Save these ${n} changes?`;
  const button = nobody.length
    ? `Save the other ${n}`
    : busy
      ? "Saving…"
      : saveLabel(n);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      {open && (
        <DialogContent
          title={title}
          className="lg:max-w-[560px]"
          changed={false}
          hideX={n === 0}
          description={
            n > 0
              ? `This changes who sees ${n === 1 ? "1 feature" : `${n} features`}, within a minute:`
              : undefined
          }
          footer={
            n === 0 ? (
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            ) : (
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Cancel</Button>
                </DialogClose>
                <Button variant="primary" busy={busy} onClick={onSave}>
                  {button}
                </Button>
              </>
            )
          }
        >
          <div className="flex flex-col gap-3">
            {termsChanged && (
              <Flash
                ref={changedNotice}
                tabIndex={-1}
                variant="danger"
                className="focus-inside"
              >
                <span className="block font-semibold">{termsChanged}</span>
                <span className="block">
                  What&apos;s below is the latest. Check what&apos;s ticked
                  before you save.
                </span>
              </Flash>
            )}
            {nobody.map((p) => (
              <div key={p.s.name} className="flex flex-col gap-2">
                <Flash variant="danger">
                  {`${p.s.label} can't be saved yet: choose at least one person for it, or pick Off or Everyone.`}
                </Flash>
                <p>
                  <strong className="font-semibold">{p.s.label}</strong>
                  {`: ${fromTo(p.s, p.draft, p.savedReach, p.draftReach)}`}
                </p>
              </div>
            ))}
            {n > 0 && (
              <ul className="flex flex-col gap-1">
                {ok.map((p) => (
                  <li key={p.s.name}>
                    <strong className="font-semibold">{p.s.label}</strong>
                    {`: ${fromTo(p.s, p.draft, p.savedReach, p.draftReach)}`}
                    {stops && p === term && (
                      <span className="block text-attention-fg">
                        {stopWords(terms)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {notReady.map((p) => (
              <Flash key={p.s.name} variant="attention">
                <span className="block font-semibold">{`${p.s.label} stays off.`}</span>
                <span className="block">{p.s.notReady}</span>
              </Flash>
            ))}
            {offs.length > 0 && (
              <p className={cn("text-fg-muted", TYPE.small)}>
                Features turned off disappear for members within a minute.
                Nothing in them is deleted.
              </p>
            )}
            {offs.some((p) => p.s.name === TWO_STEP) && (
              <p className={cn("text-fg-muted", TYPE.small)}>
                Members sign in with only their password or Google within a
                minute. What they set up is kept.
              </p>
            )}
            {asks && words && (
              <section aria-label="Start a new term: your terms">
                <h3 className={TYPE.sectionTitle}>
                  {settledBefore(terms)
                    ? "What was chosen for your terms"
                    : "Start a new term: your terms"}
                </h3>
                <p className={cn("mt-1 mb-3 text-fg-muted", TYPE.small)}>
                  {[words.before, words.after].filter(Boolean).join(" ")}
                </p>
                {terms.length > 0 && (
                  <TermsBox
                    title="Your terms"
                    terms={terms}
                    choose={{ ticks, onTick }}
                  />
                )}
              </section>
            )}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** Why nothing was saved when no one feature stopped it. */
function blameless(count: number, answered: boolean): string {
  if (answered) {
    return count === 1
      ? "The app couldn't save your change. It's still here to save again."
      : `The app couldn't save them, so none of the ${changesCount(count)} were. They're all still here to save again.`;
  }
  return count === 1
    ? "The app didn't answer, so your change wasn't saved. Check your connection and try again."
    : `The app didn't answer, so none of the ${changesCount(count)} were saved. Check your connection and try again.`;
}

/** "Nothing was saved": the changes went together, so none of them did. */
export function NothingSaved({
  failed,
  onRetry,
  onClose,
  busy,
}: {
  /** `answered` is false when no answer came back, such as a lost connection. */
  failed: { label: string | null; count: number; answered: boolean } | null;
  onRetry: () => void;
  onClose: () => void;
  busy: boolean;
}) {
  const words = !failed
    ? ""
    : failed.label === null
      ? blameless(failed.count, failed.answered)
      : failed.count === 1
        ? `${failed.label} couldn't be saved, so its change wasn't either. It's still here to save again.`
        : `${failed.label} couldn't be saved, so none of the ${failed.count} changes were. They're all still here to save again.`;
  return (
    <Dialog open={failed !== null} onOpenChange={(open) => !open && onClose()}>
      {failed && (
        <DialogContent
          title="Nothing was saved"
          description={words}
          changed={false}
          hideX
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Close</Button>
              </DialogClose>
              <Button variant="primary" busy={busy} onClick={onRetry}>
                {busy ? "Saving…" : "Try again"}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}

/** Cancel asks what leaving the page asks, since both lose the same changes. */
export function CancelQuestion({
  open,
  count,
  onDiscard,
  onClose,
}: {
  open: boolean;
  count: number;
  onDiscard: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent
          title={DISCARD.title}
          description={lostWords(count)}
          changed={false}
          footerWeight="equal"
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep editing</Button>
              </DialogClose>
              <Button variant="danger" onClick={onDiscard}>
                {DISCARD.button}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}

export const DISCARD = {
  title: "Discard your changes?",
  button: "Discard",
} as const;

/** "2 changes to feature switches will be lost." */
export const lostWords = (n: number) =>
  `${changesCount(n)} to feature switches will be lost.`;
