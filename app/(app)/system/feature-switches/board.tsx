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
import { Counter } from "@/components/ui/label";
import { SearchField } from "@/components/ui/search-field";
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
  fromTo,
  saveLabel,
  stillToSave,
  withDraft,
} from "./board-words";
import { useDrafts, type Draft } from "./drafts";
import {
  ChosenFeature,
  History,
  NotReadyLine,
  NotSavedLine,
  ReadyFlash,
  Section,
  WhoSeesIt,
  reachOf,
} from "./feature-details";
import {
  CancelQuestion,
  NothingSaved,
  SaveQuestion,
  START_A_TERM,
  asksAboutTerms,
  sendable,
  type Pending,
} from "./save-dialogs";
import { chosenTerms, type Ticks } from "./term-words";

// Every feature still being built, in its area, with who sees it. Changes wait
// for one save. On desktop a feature's details show in the column beside the
// list; on tablets and phones it has its own page, and both keep what isn't
// saved.

const LIST = "/system/feature-switches";

const LABEL = {
  off: { label: "Off", variant: "default" },
  some: { label: "Some people", variant: "accent" },
  everyone: { label: "Everyone", variant: "success" },
} as const;

type Filter = "all" | SwitchState;

const matches = (s: BoardSwitch, words: string) => {
  const q = words.trim().toLowerCase();
  return (
    !q ||
    s.label.toLowerCase().includes(q) ||
    s.covers.toLowerCase().includes(q)
  );
};

// Placeholder copy, following the design's wording for pages that need JavaScript.
const NO_JAVASCRIPT = (
  <NeedsJavaScriptNote>
    Feature switches need JavaScript. Turn it on in your browser to change who
    sees them.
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
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{
    label: string | null;
    count: number;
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
    loss: `${changesCount(n)} to feature switches will be lost.`,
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
    setSaid(`${next.length} selected`);
  }

  function bulk(state: "off" | "everyone") {
    const picked = switches.filter((s) => ticked.includes(s.name));
    const skipped =
      state === "everyone" ? picked.filter((s) => s.notReady !== null) : [];
    const set = picked.filter((s) => !skipped.includes(s));
    let next = drafts;
    for (const s of set) {
      next = withDraft(next, s, { ...draftOf(s), state });
    }
    setDrafts(next);
    setTicked([]);
    const what = `${features(set.map((s) => s.label))} set to ${WORD[state]}.`;
    const skip = skipped.map((s) => `${s.label} isn't ready, so it stays off.`);
    toast.success(
      skip.length
        ? [what, ...skip].join(" ")
        : `${what} Save changes to apply.`,
    );
    setSaid(
      [
        what,
        "Not saved.",
        stillToSave(Object.keys(next).length),
        ...skipped.map((s) => `${s.label} isn't ready, so it stays Off.`),
      ].join(" "),
    );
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
    router.refresh();
  }

  function cancelAll() {
    setDrafts({});
    setCancelling(false);
    toast.success("Changes cancelled.");
    setSaid("Changes cancelled. Nothing to save.");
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

  const chosenSwitch = chosen ? byName.get(chosen) : undefined;
  // A newly chosen feature's box starts at the top of the column.
  const column = useRef<HTMLElement>(null);
  useEffect(() => {
    column.current?.scrollTo({ top: 0 });
  }, [chosen]);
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
        onCancel={cancelAll}
        onClose={() => setCancelling(false)}
      />
    </>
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
          {drafts[ownPage.name] && <NotSavedLine s={ownPage} draft={draft} />}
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

  function choose(event: MouseEvent, s: BoardSwitch) {
    if (!desktop) return;
    event.preventDefault();
    setChosen(s.name);
  }

  return (
    <Page
      title="Feature switches"
      width="full"
      sub="Who sees each feature. Tick several to change them together, or open one to choose people. Nothing changes until you save."
    >
      {live}
      {dialogs}
      {NO_JAVASCRIPT}
      {fresh && (
        <Flash variant="attention" className="mb-4">
          <span className="block font-semibold">
            Every feature is off in a new copy of the app.
          </span>
          <span className="block">
            Members see an almost empty app until you turn features on. Start
            with Members, Events and Requirements.
          </span>
        </Flash>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6">
        <aside
          ref={column}
          aria-label={chosenSwitch && desktop ? "Chosen feature" : "Totals"}
          className="flex min-w-0 flex-col gap-4 *:shrink-0 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto"
        >
          {n > 0 && (
            <div className="hidden lg:block">
              <NotSavedBox
                pending={pending}
                onChoose={setChosen}
                onSave={() => setAsking(true)}
                onCancel={() => setCancelling(true)}
              />
            </div>
          )}
          {chosenSwitch && desktop ? (
            <ChosenFeature
              s={chosenSwitch}
              draft={draftOf(chosenSwitch)}
              changed={Boolean(drafts[chosenSwitch.name])}
              onChange={(d) => setChoice(chosenSwitch, d)}
              onClose={() => setChosen(null)}
              board={board}
            />
          ) : (
            <Totals switches={switches} />
          )}
        </aside>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-4">
            <SearchField
              label="Search features"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              className="w-full md:max-w-[420px]"
            />
            <UnderlineTabs
              label="Show"
              tabs={tabs}
              value={filter}
              onChange={setFilter}
              className="shrink-0 max-md:hidden"
            />
            <ShowPicker tabs={tabs} value={filter} onChange={setFilter} />
          </div>
          {ticked.length > 0 && (
            <BulkBar
              count={ticked.length}
              hidden={hiddenTicks.length}
              onClear={() => tick(ticked, false)}
              onBulk={bulk}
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
              const on = rows.filter((s) => s.state !== "off").length;
              const all = rows.every((s) => ticked.includes(s.name));
              const some = rows.some((s) => ticked.includes(s.name));
              return (
                <Section
                  key={area.key}
                  title={area.label}
                  count={rows.length}
                  head={
                    <Tick
                      label={`Select every feature in ${area.label}`}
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
                      {`${on} on`}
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
                        open={desktop && chosen === s.name}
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

/** A checkbox that can be mixed, for a row or a whole area. */
function Tick({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean | "mixed";
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(checked !== true)}
      className={cn(
        "relative flex size-4 shrink-0 items-center justify-center rounded-[3px] border border-border-field bg-canvas before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 lg:before:size-8",
        checked && "border-accent-emphasis bg-accent-emphasis",
      )}
    >
      {checked === "mixed" ? (
        <Minus aria-hidden className="size-3 text-white" strokeWidth={2.5} />
      ) : (
        checked && (
          <Check aria-hidden className="size-3 text-white" strokeWidth={2.5} />
        )
      )}
    </button>
  );
}

function Row({
  s,
  draft,
  changed,
  ticked,
  open,
  reach,
  onTick,
  onChoose,
}: {
  s: BoardSwitch;
  draft: Draft;
  changed: boolean;
  ticked: boolean;
  open: boolean;
  reach?: number;
  onTick: (next: boolean) => void;
  onChoose: (event: MouseEvent) => void;
}) {
  const label = LABEL[draft.state];
  const who =
    draft.state === "some"
      ? draft.chosen.length === 0
        ? "Nobody chosen"
        : `${reach} ${reach === 1 ? "person" : "people"}`
      : null;
  const status = (
    <span className="flex items-center gap-2 lg:flex-col lg:items-end lg:gap-0.5">
      <StatusLabel variant={label.variant} className="bg-canvas">
        {label.label}
      </StatusLabel>
      {who && <span className={cn("text-fg-muted", TYPE.small)}>{who}</span>}
    </span>
  );
  return (
    <li
      className={cn(
        "flex items-start gap-3 border-border-muted pl-4 not-first:border-t",
        ticked ? "bg-accent-muted" : open && "bg-control-hover",
      )}
    >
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
          {changed && <NotSavedLine s={s} draft={draft} className="mt-1.5" />}
          <span className="mt-2 lg:hidden">{status}</span>
        </span>
        <span className="hidden shrink-0 items-center gap-2 lg:flex">
          {status}
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </span>
      </Link>
    </li>
  );
}

function Totals({ switches }: { switches: BoardSwitch[] }) {
  const count = (state: SwitchState) =>
    switches.filter((s) => s.state === state).length;
  const rows = [
    ["Everyone", count("everyone")],
    ["Some people", count("some")],
    ["Off", count("off")],
  ] as const;
  return (
    <Section title="Who sees the features now">
      <dl>
        {rows.map(([label, n]) => (
          <div
            key={label}
            className="flex items-center justify-between border-b border-border-muted px-4 py-2"
          >
            <dt className="text-fg-muted">{label}</dt>
            <dd className="tabular-nums">{n}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between px-4 py-2 font-semibold">
          <dt>All features</dt>
          <dd className="tabular-nums">{switches.length}</dd>
        </div>
      </dl>
    </Section>
  );
}

function NotSavedBox({
  pending,
  onChoose,
  onSave,
  onCancel,
}: {
  pending: Pending[];
  onChoose: (name: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <Section
      title="Not saved"
      head={
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full bg-danger-fg"
        />
      }
      aside={<Counter>{pending.length}</Counter>}
    >
      <ul>
        {pending.map(({ s, draft }) => (
          <li
            key={s.name}
            className="flex items-baseline justify-between gap-2 border-b border-border-muted px-4 py-2"
          >
            <button
              type="button"
              onClick={() => onChoose(s.name)}
              className="min-w-0 text-left text-link"
            >
              {s.label}
            </button>
            <span
              className={cn("shrink-0 text-right text-fg-muted", TYPE.small)}
            >
              {fromTo(s, draft)}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 p-4">
        <Button variant="primary" onClick={onSave} className="w-full">
          {saveLabel(pending.length)}
        </Button>
        <Button onClick={onCancel} className="w-full">
          Cancel
        </Button>
      </div>
    </Section>
  );
}

function BulkBar({
  count,
  hidden,
  onClear,
  onBulk,
}: {
  count: number;
  hidden: number;
  onClear: () => void;
  onBulk: (state: "off" | "everyone") => void;
}) {
  return (
    <div className="sticky top-0 z-10 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border-default bg-canvas px-4 py-2">
      <Tick label="Clear selection" checked onChange={onClear} />
      <span className="font-semibold">{`${count} selected`}</span>
      {hidden > 0 && (
        <span className={cn("text-fg-muted", TYPE.small)}>
          {`${hidden} not shown`}
        </span>
      )}
      <span className="flex w-full flex-wrap items-center gap-2 md:ml-auto md:w-auto">
        <Button size="small" onClick={() => onBulk("everyone")}>
          Turn on for everyone
        </Button>
        <Button size="small" onClick={() => onBulk("off")}>
          Turn off
        </Button>
        <Button size="small" variant="invisible" onClick={onClear}>
          Clear
        </Button>
      </span>
    </div>
  );
}

/** Tablets' and phones' bar while anything isn't saved. */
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
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          <span aria-hidden className="size-2 rounded-full bg-danger-fg" />
          <span className="md:hidden">{`${count} not saved`}</span>
          <span className="max-md:hidden">{`${changesCount(count)} not saved`}</span>
        </span>
        <span className="ml-auto flex items-center gap-2">
          <Button variant="invisible" size="bar" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" size="bar" onClick={onSave}>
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
