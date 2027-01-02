"use client";

import { Check, ChevronDown, ChevronRight, Minus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { SearchField } from "@/components/ui/search-field";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn, within15s } from "@/lib/utils";
import { AREAS } from "@/server/features/list";
import type { SwitchState } from "@/server/features/store";
import { Page } from "../../_shell/page-frame";
import { save as saveSwitches } from "./actions";
import type { Board, BoardSwitch } from "./board-data";
import {
  WORD,
  changesCount,
  features,
  people,
  saveLabel,
  stillToSave,
  unsavedWords,
  withDraft,
} from "./board-words";
import { useDrafts, type Draft } from "./drafts";
import {
  ChooseAFeature,
  ChosenFeature,
  History,
  NotReadyLine,
  ReadyFlash,
  Section,
  WhoSeesIt,
  reachOf,
} from "./feature-details";
import {
  CancelQuestion,
  DISCARD,
  NothingSaved,
  SaveQuestion,
  START_A_TERM,
  asksAboutTerms,
  lostWords,
  sendable,
  type Pending,
} from "./save-dialogs";
import { SeveralFeatures } from "./several";
import { chosenTerms, type Ticks } from "./term-words";

// Every feature still being built, in its area, with who has it. Changes wait
// for one save, in the bar at the bottom. On desktop a feature's details, or
// the ticked features, show in the column beside the list; on tablets and
// phones a feature has its own page and the ticked ones a dialog, and both
// keep what isn't saved.

const LIST = "/system/feature-switches";

type Filter = "all" | SwitchState;

const matches = (s: BoardSwitch, words: string) => {
  const q = words.trim().toLowerCase();
  return (
    !q ||
    s.label.toLowerCase().includes(q) ||
    s.covers.toLowerCase().includes(q)
  );
};

const NO_JAVASCRIPT = (
  <NeedsJavaScriptNote>
    This page needs JavaScript. Turn it on in your browser.
  </NeedsJavaScriptNote>
);

export function SwitchBoard({ board, name }: { board: Board; name?: string }) {
  const router = useRouter();
  const desktop = useMedia(DESKTOP, false);
  const { drafts, setDrafts, ticked, setTicked } = useDrafts();
  const [chosen, setChosen] = useState<string | null>(name ?? null);
  const [words, setWords] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [said, setSaid] = useState("");
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [changing, setChanging] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{
    label: string | null;
    count: number;
    answered: boolean;
  } | null>(null);
  const [ticks, setTicks] = useState<Ticks>({});
  const [terms, setTerms] = useState(board.terms);
  const [termsChanged, setTermsChanged] = useState<string | null>(null);

  const { switches } = board;
  const byName = new Map<string, BoardSwitch>(switches.map((s) => [s.name, s]));
  const draftOf = (s: BoardSwitch): Draft =>
    drafts[s.name] ?? { state: s.state, chosen: s.chosen };
  const pending: Pending[] = switches
    .filter((s) => drafts[s.name])
    .map((s) => {
      const draft = drafts[s.name]!;
      return {
        s,
        draft,
        savedReach: s.state === "some" ? s.reach : undefined,
        draftReach:
          draft.state === "some"
            ? reachOf(board.choices, draft.chosen).size
            : undefined,
      };
    });
  const n = pending.length;

  const leaving = useAskBeforeLeaving({
    changed: n > 0,
    saving: busy,
    title: DISCARD.title,
    leave: DISCARD.button,
    loss: lostWords(n),
    within: LIST,
  });

  function setDraft(s: BoardSwitch, draft: Draft) {
    const next = withDraft(drafts, s, draft);
    setDrafts(next);
    const left = Object.keys(next).length;
    setSaid(
      next[s.name]
        ? `${s.label} set to ${WORD[draft.state]}. Not saved. ${stillToSave(left)}`
        : `${s.label} is back to ${WORD[s.state]}. ${stillToSave(left)}`,
    );
  }

  /** A change to who's chosen, announced by the chooser itself. */
  function setChoice(s: BoardSwitch, draft: Draft) {
    if (draft.state !== draftOf(s).state) return setDraft(s, draft);
    setDrafts(withDraft(drafts, s, draft));
  }

  function tick(names: string[], on: boolean) {
    const next = on
      ? [...new Set([...ticked, ...names])]
      : ticked.filter((t) => !names.includes(t));
    setTicked(next);
    setSkipped([]);
    if (!next.length) setChanging(false);
    setSaid(`${next.length} selected`);
  }

  const picked = switches.filter((s) => ticked.includes(s.name));

  /** One choice for every ticked feature. The ticks stay, so the choice still shows. */
  function pickForAll(state: SwitchState) {
    const stays =
      state === "off" ? [] : picked.filter((s) => s.notReady !== null);
    const set = picked.filter((s) => !stays.includes(s));
    let next = drafts;
    for (const s of set) next = withDraft(next, s, { ...draftOf(s), state });
    setDrafts(next);
    setSkipped(stays.map((s) => s.name));
    const skip = stays.map((s) => `${s.label} isn't ready, so it stays Off.`);
    const what = set.length
      ? [
          `${set.length === 1 ? set[0]!.label : features(set.length)} set to ${WORD[state]}.`,
          "Not saved.",
          stillToSave(Object.keys(next).length),
        ]
      : [];
    setSaid([...what, ...skip].join(" "));
    // The dialog closes on Done, so a phone or tablet keeps the line in a toast.
    if (skip.length && !desktop) toast(skip.join(" "));
  }

  /** The same people for every ticked feature on Some people. */
  function samePeople(chosen: string[]) {
    let next = drafts;
    for (const s of picked) {
      if (s.notReady !== null || draftOf(s).state !== "some") continue;
      next = withDraft(next, s, { state: "some", chosen });
    }
    setDrafts(next);
  }

  async function save() {
    if (busy) return;
    const list = sendable(pending);
    setBusy(true);
    const result = await within15s(
      saveSwitches({
        changes: list.map(({ s, draft }) => {
          const of = (kind: string) =>
            draft.chosen
              .filter((c) => c.startsWith(`${kind}:`))
              .map((c) => c.slice(kind.length + 1));
          return {
            name: s.name,
            state: draft.state,
            ...(draft.state === "some" && {
              groupIds: of("group"),
              positionIds: of("position"),
              accountTypeIds: of("account-type"),
              memberIds: of("member"),
            }),
            ...(s.name === START_A_TERM &&
              asksAboutTerms(pending) && { terms: chosenTerms(terms, ticks) }),
          };
        }),
      }),
    ).catch(() => null);
    setBusy(false);
    if (result && !result.ok && result.terms) {
      setTerms(result.terms);
      setTermsChanged(
        (result.error === "invalid-input" && result.fieldErrors.terms?.[0]) ||
          null,
      );
      return;
    }
    setAsking(false);
    setTermsChanged(null);
    if (!result?.ok) {
      const stopped =
        result?.error === "invalid-input"
          ? Object.keys(result.fieldErrors).find((k) => byName.has(k))
          : undefined;
      setFailed({
        label: stopped ? byName.get(stopped)!.label : null,
        count: list.length,
        answered: result !== null,
      });
      return;
    }
    setFailed(null);
    const sent = new Set<string>(list.map((p) => p.s.name));
    const left = Object.fromEntries(
      Object.entries(drafts).filter(([k]) => !sent.has(k)),
    );
    setDrafts(left);
    if (!Object.keys(left).length) leaving.saved();
    toast.success(
      list.length === 1
        ? "Saved. It changes for members within a minute."
        : `Saved ${list.length} changes. They reach members within a minute.`,
    );
    keepInView.current = list[0]
      ? { name: list[0].s.name, at: window.scrollY }
      : null;
    router.refresh();
  }

  // The refreshed list can reorder and regroup, so the row that was just saved
  // is brought back into view once it's there.
  const keepInView = useRef<{ name: string; at: number } | null>(null);
  useEffect(() => {
    const saved = keepInView.current;
    if (!saved) return;
    keepInView.current = null;
    // Someone who scrolled meanwhile has moved to where they want to be.
    if (window.scrollY !== saved.at) return;
    const { name } = saved;
    document
      .querySelector(`[data-switch="${name}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [switches]);

  function discard() {
    setDrafts({});
    setSkipped([]);
    setCancelling(false);
    toast.success("Changes discarded.");
    setSaid("Changes discarded. Nothing to save.");
  }

  const current = (s: BoardSwitch) => draftOf(s).state;
  const count = (state: SwitchState) =>
    switches.filter((s) => current(s) === state).length;
  const tabs = [
    { value: "all", label: "All", count: switches.length },
    { value: "off", label: "Off", count: count("off") },
    { value: "some", label: "Some people", count: count("some") },
    { value: "everyone", label: "Everyone", count: count("everyone") },
  ] as const;
  const shown = switches.filter(
    (s) => (filter === "all" || current(s) === filter) && matches(s, words),
  );
  const hiddenTicks = ticked.filter((t) => !shown.some((s) => s.name === t));
  const fresh =
    board.changes.length === 0 && switches.every((s) => s.state === "off");

  // One ticked feature shows as if it were chosen; while any are ticked, the
  // column shows them rather than the chosen one.
  const chosenSwitch =
    picked.length === 1
      ? picked[0]
      : !picked.length && chosen
        ? byName.get(chosen)
        : undefined;
  const several = picked.length > 1;
  // A newly chosen feature's box starts at the top of the column.
  const column = useRef<HTMLElement>(null);
  const showing = several ? ticked.join() : chosenSwitch?.name;
  useEffect(() => {
    column.current?.scrollTo({ top: 0 });
  }, [showing]);
  const ownPage = name !== undefined && !desktop ? byName.get(name) : undefined;

  const live = (
    <p aria-live="polite" className="sr-only">
      {said}
    </p>
  );
  const dialogs = (
    <>
      {leaving.question}
      <SaveQuestion
        open={asking}
        list={pending}
        terms={terms}
        ticks={ticks}
        onTick={(id, on) => setTicks({ ...ticks, [id]: on })}
        termsChanged={termsChanged}
        busy={busy}
        onSave={save}
        onClose={() => {
          setAsking(false);
          setTermsChanged(null);
        }}
      />
      <NothingSaved
        failed={failed}
        busy={busy}
        onRetry={save}
        onClose={() => setFailed(null)}
      />
      <CancelQuestion
        open={cancelling}
        count={n}
        onDiscard={discard}
        onClose={() => setCancelling(false)}
      />
    </>
  );
  const changeTogether = (
    <Dialog
      open={changing && !desktop && picked.length > 0}
      onOpenChange={setChanging}
    >
      {changing && picked.length > 0 && (
        <DialogContent
          title={
            picked.length === 1 ? picked[0]!.label : features(picked.length)
          }
          changed={false}
          footer={
            <DialogClose asChild>
              <Button>Done</Button>
            </DialogClose>
          }
        >
          {picked.length === 1 ? (
            <WhoSeesIt
              s={picked[0]!}
              draft={draftOf(picked[0]!)}
              onChange={(d) => setChoice(picked[0]!, d)}
              board={board}
              inDialog
            />
          ) : (
            <SeveralFeatures
              picked={picked}
              draftOf={draftOf}
              skipped={picked.filter((s) => skipped.includes(s.name))}
              onPick={pickForAll}
              onPeople={samePeople}
              board={board}
              inDialog
            />
          )}
        </DialogContent>
      )}
    </Dialog>
  );
  const bar = n > 0 && (
    <SaveBar
      count={n}
      onSave={() => setAsking(true)}
      onCancel={() => setCancelling(true)}
    />
  );

  if (ownPage) {
    const draft = draftOf(ownPage);
    return (
      <Page title={ownPage.label} width="form" sub={ownPage.covers}>
        {live}
        {dialogs}
        {NO_JAVASCRIPT}
        <div className="flex flex-col gap-4">
          {ownPage.everyoneSince && (
            <ReadyFlash since={ownPage.everyoneSince} />
          )}
          {ownPage.notReady && <NotReadyLine reason={ownPage.notReady} />}
          <WhoSeesIt
            s={ownPage}
            draft={draft}
            onChange={(d) => setChoice(ownPage, d)}
            board={board}
          />
          <History
            changes={board.changes.filter((c) => c.name === ownPage.name)}
          />
        </div>
        {bar}
      </Page>
    );
  }

  // While anything is ticked, pressing a row ticks or unticks it, so what the
  // column shows and what's ticked stay the same thing. Otherwise it opens the
  // feature.
  function choose(event: MouseEvent, s: BoardSwitch) {
    if (ticked.length) {
      event.preventDefault();
      tick([s.name], !ticked.includes(s.name));
      return;
    }
    setSkipped([]);
    if (!desktop) return;
    event.preventDefault();
    setChosen(s.name);
  }

  return (
    <Page
      title="Feature switches"
      width="full"
      sub="Turn features on for some people or everyone. Changes apply when you save."
    >
      {live}
      {dialogs}
      {changeTogether}
      {NO_JAVASCRIPT}
      {fresh && (
        <Flash variant="attention" className="mb-4">
          <span className="block font-semibold">
            Every feature is off in a new copy of the app.
          </span>
          <span className="block">
            Members see an almost empty app until you turn features on. Start
            with Invitations and Roles and grants, so the first admin can join,
            then Members, Events and Requirements.
          </span>
        </Flash>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6">
        <aside
          ref={column}
          aria-label={
            several
              ? "Ticked features"
              : chosenSwitch
                ? "Chosen feature"
                : "Choose a feature"
          }
          className={cn(
            "flex min-w-0 flex-col gap-4 *:shrink-0 max-lg:hidden lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:overflow-y-auto",
            // It stops at the save bar's top edge.
            n > 0
              ? "lg:max-h-[calc(100dvh-2rem-4.3125rem)]"
              : "lg:max-h-[calc(100dvh-2rem)]",
          )}
        >
          {desktop && several ? (
            <Section title={features(picked.length)}>
              <div className="p-4">
                <SeveralFeatures
                  picked={picked}
                  draftOf={draftOf}
                  skipped={picked.filter((s) => skipped.includes(s.name))}
                  onPick={pickForAll}
                  onPeople={samePeople}
                  board={board}
                />
              </div>
            </Section>
          ) : desktop && chosenSwitch ? (
            <ChosenFeature
              s={chosenSwitch}
              draft={draftOf(chosenSwitch)}
              onChange={(d) => setChoice(chosenSwitch, d)}
              board={board}
            />
          ) : (
            <ChooseAFeature />
          )}
        </aside>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <SearchField
              label="Search features"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              className="flex-[1_1_280px] max-md:basis-full md:max-w-[420px]"
            />
            <UnderlineTabs
              label="Show"
              tabs={tabs}
              value={filter}
              onChange={setFilter}
              className="flex-[1_1_auto] max-md:hidden"
            />
            <ShowPicker tabs={tabs} value={filter} onChange={setFilter} />
          </div>
          {ticked.length > 0 && (
            <BulkBar
              count={ticked.length}
              hidden={hiddenTicks.length}
              onClear={() => tick(ticked, false)}
              onChange={() => setChanging(true)}
            />
          )}
          <div className="mt-4 flex flex-col gap-4">
            {shown.length === 0 && (
              <section className="flex flex-col items-center gap-1 rounded-md border border-border-default bg-canvas px-4 py-10 text-center">
                <Search aria-hidden className="size-6 text-fg-muted" />
                <h2 className={TYPE.sectionTitle}>No features match</h2>
                <p className={cn("text-fg-muted", TYPE.small)}>
                  Try another word, or show All.
                </p>
              </section>
            )}
            {AREAS.map((area) => {
              const rows = shown.filter((s) => s.area === area.key);
              if (!rows.length) return null;
              const on = rows.filter((s) => current(s) !== "off").length;
              const all = rows.every((s) => ticked.includes(s.name));
              const some = rows.some((s) => ticked.includes(s.name));
              return (
                <Section
                  key={area.key}
                  title={area.label}
                  head={
                    <Tick
                      label={`Select every feature in ${area.label}`}
                      className="max-md:-my-2.5 max-md:-mr-3"
                      checked={all ? true : some ? "mixed" : false}
                      onChange={(next) =>
                        tick(
                          rows.map((s) => s.name),
                          next,
                        )
                      }
                    />
                  }
                  aside={
                    <span className={cn("text-fg-muted", TYPE.small)}>
                      {`${on} of ${rows.length} on`}
                    </span>
                  }
                >
                  <ul>
                    {rows.map((s) => (
                      <Row
                        key={s.name}
                        s={s}
                        draft={draftOf(s)}
                        changed={Boolean(drafts[s.name])}
                        ticked={ticked.includes(s.name)}
                        open={desktop && !ticked.length && chosen === s.name}
                        selecting={ticked.length > 0}
                        reach={
                          draftOf(s).state === "some"
                            ? reachOf(board.choices, draftOf(s).chosen).size
                            : undefined
                        }
                        onTick={(next) => tick([s.name], next)}
                        onChoose={(e) => choose(e, s)}
                      />
                    ))}
                  </ul>
                </Section>
              );
            })}
          </div>
        </div>
      </div>
      {bar}
    </Page>
  );
}

/**
 * A checkbox that can be mixed, for a row or a whole area: a 16px box. On a
 * phone its button is the whole 44px tap area and reaches right of the box:
 * the app bar's menu button ends 16px into it, and a row scrolled under the
 * bar would otherwise leave less than 24px of it clear.
 */
function Tick({
  label,
  checked,
  onChange,
  className,
}: {
  label: string;
  checked: boolean | "mixed";
  onChange: (next: boolean) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(checked !== true)}
      className={cn(
        "relative flex size-6 shrink-0 items-center justify-center before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 max-md:h-11 max-md:w-11 max-md:justify-start max-md:before:hidden lg:before:size-8",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-4 items-center justify-center rounded-[3px] border border-border-field bg-canvas",
          checked && "border-accent-emphasis bg-accent-emphasis",
        )}
      >
        {checked === "mixed" ? (
          <Minus className="size-3 text-white" strokeWidth={2.5} />
        ) : (
          checked && <Check className="size-3 text-white" strokeWidth={2.5} />
        )}
      </span>
    </button>
  );
}

function Row({
  s,
  draft,
  changed,
  ticked,
  open,
  selecting,
  reach,
  onTick,
  onChoose,
}: {
  s: BoardSwitch;
  draft: Draft;
  changed: boolean;
  ticked: boolean;
  open: boolean;
  /** Something is ticked, so pressing the row ticks it instead of opening it. */
  selecting: boolean;
  reach?: number;
  onTick: (next: boolean) => void;
  onChoose: (event: MouseEvent) => void;
}) {
  // Everyone is the usual state, so it's plain text; the others are labels,
  // found by scanning.
  const status = (
    <span className={cn("flex items-center", TYPE.small)}>
      {draft.state === "everyone" ? (
        <span className="text-fg-muted">{WORD.everyone}</span>
      ) : draft.state === "off" ? (
        <StatusLabel className="bg-canvas">{WORD.off}</StatusLabel>
      ) : (
        <StatusLabel variant="accent" className="bg-canvas">
          <span className="sr-only">{`${WORD.some}, `}</span>
          {draft.chosen.length === 0 ? "Nobody chosen" : people(reach ?? 0)}
        </StatusLabel>
      )}
    </span>
  );
  return (
    <li
      data-switch={s.name}
      className={cn(
        "relative flex scroll-mb-28 items-start gap-3 border-border-muted pl-4 not-first:border-t max-md:gap-0",
        ticked ? "bg-accent-muted" : open && "bg-control-hover",
      )}
    >
      {changed && (
        <>
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 w-[3px] bg-attention-fg"
          />
          <span className="sr-only">
            {unsavedWords(
              s,
              draft,
              s.state === "some" ? s.reach : undefined,
              reach,
            )}
          </span>
        </>
      )}
      <span className="flex min-h-11 items-center lg:min-h-12">
        <Tick label={`Select ${s.label}`} checked={ticked} onChange={onTick} />
      </span>
      <Link
        href={`${LIST}/${s.name}`}
        onClick={onChoose}
        aria-current={open || undefined}
        className="flex min-w-0 flex-1 items-start gap-3 py-3 pr-4 focus-inside hover:bg-control-hover"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={TYPE.itemTitle}>{s.label}</span>
          <span className={cn("text-fg-muted", TYPE.small)}>{s.covers}</span>
          {s.notReady && <NotReadyLine reason={s.notReady} />}
          <span className="mt-2 lg:hidden">{status}</span>
        </span>
        <span className="hidden shrink-0 items-center gap-2 lg:flex">
          {status}
          {!selecting && (
            <ChevronRight aria-hidden className="size-4 text-fg-muted" />
          )}
        </span>
      </Link>
    </li>
  );
}

function BulkBar({
  count,
  hidden,
  onClear,
  onChange,
}: {
  count: number;
  hidden: number;
  onClear: () => void;
  onChange: () => void;
}) {
  return (
    <div className="sticky top-0 z-10 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border-default bg-canvas px-4 py-2">
      <Tick
        label="Clear selection"
        className="max-md:-my-2.5 max-md:-mr-5"
        checked
        onChange={onClear}
      />
      <span className="font-semibold">{`${count} selected`}</span>
      {hidden > 0 && (
        <span className={cn("text-fg-muted", TYPE.small)}>
          {`${hidden} not shown`}
        </span>
      )}
      <span className="ml-auto flex items-center gap-2">
        {/* Tablets and phones have no column, so the choices open in a dialog. */}
        <Button size="small" onClick={onChange} className="lg:hidden">
          Change visibility
        </Button>
        <Button size="small" variant="invisible" onClick={onClear}>
          Clear
        </Button>
      </span>
    </div>
  );
}

/**
 * What isn't saved, with Cancel and Save, kept in view: fixed above the tab
 * bar on phones and tablets, and at the bottom of the content on desktop,
 * where the list scrolls above it.
 */
function SaveBar({
  count,
  onSave,
  onCancel,
}: {
  count: number;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <div aria-hidden className="h-17.25 lg:hidden" />
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:sticky lg:inset-x-auto lg:bottom-0 lg:mt-4 lg:px-4"
      >
        <span className="font-semibold">
          <span className="md:hidden">{`${count} not saved`}</span>
          <span className="max-md:hidden">{`${changesCount(count)} not saved`}</span>
        </span>
        <span className="ml-auto flex items-center gap-2">
          <Button
            variant="invisible"
            size="bar"
            onClick={onCancel}
            className="lg:h-8"
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="bar"
            onClick={onSave}
            className="lg:h-8"
          >
            {saveLabel(count)}
          </Button>
        </span>
      </div>
    </>
  );
}

type ShowTab = { value: Filter; label: string; count: number };

/** Phones' "Show: All (49)" in place of the tabs, which don't fit. */
function ShowPicker({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly ShowTab[];
  value: Filter;
  onChange: (value: Filter) => void;
}) {
  const now = tabs.find((t) => t.value === value)!;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="h-auto min-h-10 w-full justify-start px-3 md:hidden">
          <span className="font-normal text-fg-muted">Show:</span>
          <span className="min-w-0 flex-1 text-left font-semibold">
            {`${now.label} (${now.count})`}
          </span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(v) => onChange(v as Filter)}
        >
          {tabs.map((t) => (
            <DropdownMenuRadioItem key={t.value} value={t.value}>
              {`${t.label} (${t.count})`}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
