"use client";

import {
  ChartBar,
  ChartLine,
  Columns3,
  Lock,
  SlidersHorizontal,
  Table,
  Users,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { Page } from "@/app/(app)/_shell/page-frame";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { KeptState } from "@/components/signed-out/kept-state";
import { ByWidth } from "@/components/ui/by-width";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import {
  DEFAULT_COLUMNS,
  filterRows,
  offered,
  sortRows,
  EMPTY_PREVIEW,
  SUBJECT_LABELS,
  type Definition,
  type ReportData,
  type Sort,
  type Subject,
  type View,
} from "@/lib/report-builder";
import {
  chartChoice,
  chartColumns,
  periodLabel,
  type ChartChoice,
} from "@/lib/report-chart";
import { shortDate } from "@/lib/term-dates";
import { TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { useActionCall } from "@/lib/use-action-call";
import { CONDITIONS, rowIsOn } from "@/server/members/table-view";
import { TablePanel } from "../../members/manage/table-panel";
import { actionBar, actionBarButton } from "../../groups/parts";
import { download, load, save } from "./actions";
import { ReportChart } from "./chart";
import { ColumnsPanel, FiltersPanel } from "./panels";
import { ReportTable } from "./table";

// The report view: what to report on and for which term, the columns and
// filters, the table, and saving it. Changing columns, filters or sorting
// happens here; changing what it's about or the term reads it again.

export type Saved = {
  id: string;
  name: string;
  shared: boolean;
  mine: boolean;
  canChange: boolean;
  ownerName: string;
  savedOn: string;
};

/** What signing in again brings back. */
type SetUp = { definition: Definition; sort: Sort | null; leftOut: number };

const defaultsFor = (subject: Subject, data: ReportData) =>
  DEFAULT_COLUMNS[subject].filter((k) => data.columns.some((c) => c.key === k));

export const Builder = startsAfresh(OpenBuilder);

function OpenBuilder({
  saved,
  initial,
  initialData,
  subjects,
  terms,
  today,
  now,
  canDownload,
  readyName,
  leftOut: initialLeftOut,
}: {
  saved: Saved | null;
  /** How many of a saved report's columns this viewer can't see. */
  leftOut: number;
  /** A ready-made report's name: it can only be saved as a copy. */
  readyName?: string;
  initial: Definition;
  initialData: ReportData;
  /** The kinds the officer may report on. */
  subjects: Subject[];
  /** "This term" first, then earlier ones; "All terms" is added. */
  terms: { value: string; label: string }[];
  /** "Mar 15": a new report's name carries it. */
  today: string;
  /** When the page was read, for "in the last 30 days". */
  now: number;
  canDownload: boolean;
}) {
  const router = useRouter();
  const wide = useMedia(TABLET_UP);
  // Until the scripts run, what each width has of its own is drawn for both,
  // and the styles show what fits.
  const hydrated = useHydrated();
  const onWide = !hydrated || wide;
  const onPhone = !hydrated || !wide;
  // On phones the count sticks right under the view switch, which sticks under
  // the app bar and grows with the text size.
  const switchRow = useRef<HTMLDivElement>(null);
  const [switchHeight, setSwitchHeight] = useState(46);
  useEffect(() => {
    const row = switchRow.current;
    if (!row) return;
    const sizes = new ResizeObserver(() => setSwitchHeight(row.offsetHeight));
    sizes.observe(row);
    return () => sizes.disconnect();
  }, [wide]);
  const [data, setData] = useState(initialData);
  const [definition, setDefinition] = useState(initial);
  // Columns a shared report has that this viewer can't see.
  const [leftOut, setLeftOut] = useState(initialLeftOut);
  const [sort, setSort] = useState<Sort | null>(null);
  const [panel, setPanel] = useState<"columns" | "filter" | "settings" | null>(
    null,
  );
  const [startOver, setStartOver] = useState<Subject | null>(null);
  const [saving, setSaving] = useState<{
    name: string;
    shared: "me" | "everyone";
    error?: string;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const {
    pending: loading,
    start: startLoading,
    call: callLoad,
  } = useActionCall();
  const { pending: busy, start: startSaving, call } = useActionCall();
  const leaving = useAskBeforeLeaving({
    // A ready-made report, or one that's someone else's, is there to look
    // around in: changing what it shows isn't work to lose.
    typed: (saved ? saved.canChange : !readyName) && definition,
    saving: busy,
  });

  const { subject, columns, filters } = definition;
  const chosen = columns.flatMap(
    (k) => data.columns.find((c) => c.key === k) ?? [],
  );
  const rows = sortRows(filterRows(data, filters, now), sort);
  const screenOnly = chosen.filter((c) => c.screenOnly).length;
  const plottable = chartColumns(chosen);
  const hasNumber = plottable.numbers.length > 0;
  const choice = chartChoice(definition.view, definition.chart, chosen);
  const view: View = choice?.view ?? "table";
  const on = filters.rows.filter(rowIsOn);
  const termLabel =
    definition.term === "all"
      ? "All terms"
      : (terms.find((t) => t.value === definition.term)?.label ?? "");
  const termOptions = [...terms, { value: "all", label: "All terms" }];

  /** Reads another kind or term. A report with no columns gets the kind's usual ones. */
  function read(next: Definition) {
    const fresh = next.columns.length === 0;
    setFailed(false);
    setDefinition(next);
    startLoading(async () => {
      const result = await callLoad(load(next.subject, next.term), {
        read: true,
        after: (answer) => {
          if (!answer.ok) return;
          setData(answer.data);
          setDefinition(
            fresh
              ? { ...next, columns: defaultsFor(next.subject, answer.data) }
              : offered(next, answer.data),
          );
          if (fresh) {
            setLeftOut(0);
            setSort(null);
          }
        },
      });
      if (!result?.ok) setFailed(true);
    });
  }

  /** Puts back what was set up before the member had to sign in again. */
  function restore(kept: SetUp) {
    setSort(kept.sort);
    setLeftOut(kept.leftOut);
    const next = kept.definition;
    const loaded = next.subject === subject && next.term === definition.term;
    if (loaded && next.columns.length > 0) {
      setDefinition(offered(next, data));
    } else read(next);
  }

  const reset = (to: Subject) => {
    setStartOver(null);
    read({
      ...definition,
      subject: to,
      columns: [],
      filters: { rows: [] },
      view: "table",
      chart: undefined,
    });
  };
  function pickSubject(value: string) {
    const to = value as Subject;
    if (to === subject) return;
    const changed =
      filters.rows.length > 0 ||
      columns.join() !== defaultsFor(subject, data).join();
    if (changed) setStartOver(to);
    else reset(to);
  }

  const settings = (
    <>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Report on</span>
        <Select
          aria-label="Report on"
          value={subject}
          onChange={pickSubject}
          options={subjects.map((s) => ({
            value: s,
            label: SUBJECT_LABELS[s],
          }))}
          className="md:w-48"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Term</span>
        <Select
          aria-label="Term"
          value={definition.term}
          onChange={(term) => read({ ...definition, term })}
          options={termOptions}
          className="md:w-48"
        />
      </label>
    </>
  );
  // While another kind or term is read, its columns aren't known yet: a tick
  // made now would be undone when they arrive.
  const columnsPanel = loading ? (
    <SkeletonRows />
  ) : (
    <ColumnsPanel
      columns={data.columns}
      chosen={columns}
      onChange={(next) => setDefinition({ ...definition, columns: next })}
    />
  );
  const filtersPanel = (
    <FiltersPanel
      columns={data.columns}
      rows={filters.rows}
      onChange={(next) =>
        setDefinition({ ...definition, filters: { rows: next } })
      }
    />
  );
  const filterButton = (
    <Button disabled={loading}>
      <SlidersHorizontal aria-hidden />
      Filter
      {on.length > 0 && <span>{on.length}</span>}
    </Button>
  );
  const filterPanel = (
    <TablePanel
      wide={wide}
      title="Filter"
      open={panel === "filter"}
      onOpenChange={(open) =>
        setPanel(open ? "filter" : wide ? null : "settings")
      }
      button={filterButton}
    >
      {filtersPanel}
    </TablePanel>
  );

  /** Changes one part of the chart, keeping the rest as drawn. */
  const plot = (part: Partial<NonNullable<Definition["chart"]>>) =>
    choice &&
    setDefinition({
      ...definition,
      view: choice.view,
      chart: {
        shows: choice.shows.key,
        forEach: choice.forEach.key,
        by: choice.by,
        ...part,
      },
    });
  const viewSwitch = (
    <SegmentedControl
      label="View"
      value={view}
      disabled={loading}
      onChange={(next) => setDefinition({ ...definition, view: next })}
      options={[
        { value: "table", label: "Table", icon: Table },
        {
          value: "bar",
          label: "Bar",
          icon: ChartBar,
          disabled: !hasNumber || plottable.texts.length === 0,
        },
        {
          value: "line",
          label: "Line",
          icon: ChartLine,
          disabled: !hasNumber || plottable.dates.length === 0,
        },
      ]}
    />
  );
  // The first column of the kind a chart needs, or none when this kind of
  // report has none to add.
  const numberColumn = data.columns.find((c) => c.type === "number");
  const dateColumn = data.columns.find((c) => c.type === "date");
  const noChart = !hasNumber
    ? numberColumn
      ? `Add the ${numberColumn.label} column to see a chart.`
      : `${SUBJECT_LABELS[subject]} reports have no numbers, so there's no chart.`
    : plottable.dates.length === 0
      ? dateColumn
        ? `Add the ${dateColumn.label} column to see a line chart.`
        : `${SUBJECT_LABELS[subject]} reports have no dates, so there's no line chart.`
      : null;

  /** Saves the definition under a name; a saved report stays where it is. */
  function write(name: string, shared: boolean, id?: string) {
    startSaving(async () => {
      const result = await call(save({ ...definition, id, name, shared }), {
        failed: "Couldn't save the report.",
        after: (answer) => {
          if (!answer.ok) return;
          toast.success(
            !id && shared
              ? "Saved. Everyone with View reports can see it."
              : "Saved.",
          );
          leaving.saved();
          setSaving(null);
          if (id) router.refresh();
          else router.push(`/reports/${answer.data.id}`);
        },
      });
      if (!result || result.ok) return;
      const error =
        result.error === "invalid-input"
          ? result.fieldErrors.name?.[0]
          : undefined;
      if (error && saving) setSaving({ ...saving, error });
      else toast.error("Couldn't save the report. Try again.");
    });
  }

  /** The report this one started from, saved or ready-made. */
  const from = saved?.name ?? readyName;

  const actions = (bar: boolean) => (
    <>
      {canDownload && columns.length > screenOnly && (
        <DownloadCsvButton
          label="Download CSV"
          download={() => download(definition, saved?.id)}
          className={bar ? "max-lg:h-11 md:max-lg:h-11" : "max-md:hidden"}
        />
      )}
      <Button
        variant="primary"
        busy={busy && !saving}
        disabled={loading || columns.length === 0}
        className={bar ? actionBarButton : "max-md:hidden"}
        onClick={() => {
          if (saved?.canChange) write(saved.name, saved.shared, saved.id);
          else {
            setSaving({
              name: from
                ? `${from} (copy)`
                : `${SUBJECT_LABELS[subject]}, ${today}`,
              shared: "me",
            });
          }
        }}
      >
        {saved?.canChange ? "Save changes" : from ? "Save as a copy" : "Save"}
      </Button>
    </>
  );

  const count = `${rows.length.toLocaleString("en-US")} ${
    rows.length === 1 ? "row" : "rows"
  }`;
  // Phones: numbers come right after the first column, and a column the
  // filters fix to one value is left out.
  const fixed = new Set(
    on.filter((r) => r.condition === "is").map((r) => r.column),
  );
  const [first, ...rest] = chosen;
  const columnsFor = (table: boolean) =>
    table || !first
      ? chosen
      : [
          first,
          ...rest.filter((c) => c.type === "number"),
          ...rest.filter((c) => c.type !== "number" && !fixed.has(c.key)),
        ];

  return (
    <Page
      title={from ?? "New report"}
      width="full"
      actions={onWide && actions(false)}
    >
      {leaving.question}
      <KeptState<SetUp>
        name="report"
        start={{ definition: initial, sort: null, leftOut: initialLeftOut }}
        value={{ definition, sort, leftOut }}
        onRestore={restore}
      />
      {saved && (
        <p
          className={cn(
            "-mt-2 mb-3 flex items-center gap-1 text-fg-muted",
            TYPE.small,
          )}
        >
          {saved.shared ? (
            <>
              <Users aria-hidden className="size-4" />
              Shared by {saved.mine ? "you" : saved.ownerName} ·{" "}
              {shortDate(saved.savedOn)}
            </>
          ) : (
            <>
              <Lock aria-hidden className="size-4" />
              Only you
            </>
          )}
        </p>
      )}
      <div className="max-md:hidden">
        <div className="flex flex-wrap items-end gap-2">{settings}</div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {wide && (
            <>
              <TablePanel
                wide
                title="Columns"
                open={panel === "columns"}
                onOpenChange={(open) => setPanel(open ? "columns" : null)}
                button={
                  <Button>
                    <Columns3 aria-hidden />
                    Columns <span>{columns.length}</span>
                  </Button>
                }
              >
                {columnsPanel}
              </TablePanel>
              {filterPanel}
              <div className="ml-auto w-80">{viewSwitch}</div>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 md:hidden">
        <p className={cn("min-w-20 flex-1 text-fg-muted", TYPE.small)}>
          <span className="font-semibold text-fg-default">
            {SUBJECT_LABELS[subject]}
          </span>{" "}
          · {termLabel} · {columns.length}{" "}
          {columns.length === 1 ? "column" : "columns"} · {on.length}{" "}
          {on.length === 1 ? "filter" : "filters"}
        </p>
        <Button onClick={() => setPanel("settings")}>Edit</Button>
      </div>
      {!wide && (
        <Dialog
          open={panel === "settings" || panel === "filter"}
          onOpenChange={(open) => !open && setPanel(null)}
        >
          <DialogContent
            title="Report settings"
            // Each choice applies at once, so there's nothing to discard.
            changed={false}
            footer={<Button onClick={() => setPanel(null)}>Done</Button>}
          >
            <div data-kept-with-page className="flex flex-col gap-3">
              {settings}
              {columnsPanel}
              <div className="[&>button]:w-full">{filterPanel}</div>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {on.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {on.map((r, i) => {
            const name =
              data.columns.find((c) => c.key === r.column)?.label ?? "";
            const value = `${CONDITIONS[r.condition as keyof typeof CONDITIONS]} ${r.value}`;
            return (
              <button
                key={i}
                type="button"
                aria-label={`${name} ${value}, remove`}
                onClick={() =>
                  setDefinition({
                    ...definition,
                    filters: { rows: filters.rows.filter((o) => o !== r) },
                  })
                }
                className={cn(
                  "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5",
                  TYPE.small,
                )}
              >
                <span className="text-fg-muted">{name}</span>{" "}
                <span className="font-semibold">{value}</span>
                <X aria-hidden className="size-3" />
              </button>
            );
          })}
        </div>
      )}
      {onPhone && (
        <div
          ref={switchRow}
          className="sticky top-(--app-bar) z-10 mt-3 bg-canvas py-1 md:hidden"
        >
          {viewSwitch}
        </div>
      )}
      {noChart && !loading && (
        <p className={cn("mt-1 text-fg-muted md:text-right", TYPE.small)}>
          {noChart}
        </p>
      )}
      {leftOut > 0 && (
        <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
          {leftOut === 1 ? "1 column is" : `${leftOut} columns are`} left out
          because you can&apos;t see {leftOut === 1 ? "it" : "them"}.
        </p>
      )}
      {canDownload && screenOnly > 0 && (
        <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
          {columns.length > screenOnly
            ? "Dues change note isn't in the CSV, because a file can be forwarded."
            : "There's no CSV for this report. The dues change note stays on screen, because a file can be forwarded."}
        </p>
      )}

      {failed ? (
        <div className="mt-4">
          <Flash
            variant="danger"
            action={<Button onClick={() => read(definition)}>Try again</Button>}
          >
            Couldn&rsquo;t load this page. Check your connection and try again.
          </Flash>
        </div>
      ) : (
        <section
          aria-labelledby="report-box"
          aria-busy={loading}
          // On phones a control reached from below stops clear of the two rows
          // that stick under the app bar, or at the top of a short window.
          className="mt-4 overflow-clip rounded-md border border-border-default bg-canvas max-md:mb-24 max-md:[&_:is(a,button)]:scroll-mt-[calc(var(--view-switch)+3rem)]"
          style={{ "--view-switch": `${switchHeight}px` } as CSSProperties}
        >
          <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-2 max-md:sticky max-md:top-[calc(var(--app-bar)+var(--view-switch))] max-md:z-10">
            <h2
              id="report-box"
              className={cn(TYPE.sectionTitle, "tabular-nums")}
            >
              {loading ? SUBJECT_LABELS[subject] : count}
            </h2>
          </div>
          {loading ? (
            <SkeletonRows widths={[60, 45, 70, 50, 65]} />
          ) : rows.length > 0 && choice ? (
            <>
              <ChartSelects choice={choice} columns={chosen} onChange={plot} />
              <ReportChart rows={rows} choice={choice} />
            </>
          ) : rows.length > 0 && chosen.length > 0 ? (
            <ByWidth desktop={wide} at="md">
              {(table) => (
                <ReportTable
                  caption={from ?? `${SUBJECT_LABELS[subject]} report`}
                  columns={columnsFor(table)}
                  rows={rows}
                  sort={sort}
                  onSort={setSort}
                  wide={table}
                />
              )}
            </ByWidth>
          ) : on.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
              Nothing matches these filters.
              <Button
                onClick={() =>
                  setDefinition({ ...definition, filters: { rows: [] } })
                }
              >
                Clear filters
              </Button>
            </div>
          ) : (
            <p className="px-4 py-3 text-fg-muted">{EMPTY_PREVIEW[subject]}</p>
          )}
        </section>
      )}
      {onPhone && (
        <div data-bottom-bar className={cn(actionBar, "gap-2 md:hidden")}>
          {actions(true)}
        </div>
      )}

      <Dialog
        open={startOver !== null}
        onOpenChange={(open) => !open && setStartOver(null)}
      >
        {startOver && (
          <DialogContent
            title={`Start over with ${SUBJECT_LABELS[startOver]}?`}
            description="Your columns and filters are cleared."
            footer={
              <>
                <Button onClick={() => setStartOver(null)}>Cancel</Button>
                <Button variant="danger" onClick={() => reset(startOver)}>
                  Start over
                </Button>
              </>
            }
          />
        )}
      </Dialog>

      <Dialog
        open={saving !== null}
        onOpenChange={(open) => !open && setSaving(null)}
      >
        {saving && (
          <DialogContent
            title={from ? "Save a copy" : "Save report"}
            footer={
              <>
                <Button onClick={() => setSaving(null)}>Cancel</Button>
                <Button
                  variant="primary"
                  busy={busy}
                  onClick={() =>
                    write(saving.name, saving.shared === "everyone")
                  }
                >
                  {busy ? "Saving…" : "Save report"}
                </Button>
              </>
            }
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) write(saving.name, saving.shared === "everyone");
              }}
              className="flex flex-col gap-4"
            >
              <label className="flex flex-col gap-1">
                <span className="font-semibold">Name</span>
                <input
                  value={saving.name}
                  maxLength={100}
                  aria-invalid={saving.error ? true : undefined}
                  onChange={(e) =>
                    setSaving({
                      ...saving,
                      name: e.target.value,
                      error: undefined,
                    })
                  }
                  className={fieldClass(saving.error)}
                />
                {saving.error && (
                  <span className={cn("text-danger-fg", TYPE.small)}>
                    {saving.error}
                  </span>
                )}
              </label>
              <RadioGroup
                label="Visibility"
                value={saving.shared}
                onChange={(shared) => setSaving({ ...saving, shared })}
                options={[
                  { value: "me", label: "Only me" },
                  {
                    value: "everyone",
                    label: "Everyone with View reports",
                    hint: "They see it under Saved reports. Only you and admins can change, rename or delete it.",
                  },
                ]}
              />
            </form>
          </DialogContent>
        )}
      </Dialog>
    </Page>
  );
}

/** What the chart plots: the number, and what each bar or point stands for. */
function ChartSelects({
  choice,
  columns,
  onChange,
}: {
  choice: ChartChoice;
  columns: ReportData["columns"];
  onChange: (part: Partial<NonNullable<Definition["chart"]>>) => void;
}) {
  const { numbers, texts, dates } = chartColumns(columns);
  const bar = choice.view === "bar";
  const across = bar
    ? texts.map((c) => ({ value: c.key, label: c.label }))
    : dates.flatMap((c) =>
        (["week", "month"] as const).map((by) => ({
          value: `${c.key}:${by}`,
          label: periodLabel(c, by),
        })),
      );
  const showsLabel = bar ? "Bars show" : "The line shows";
  // "Week (Next due)" is too long for half a phone's width.
  const stacked = !bar && dates.some((c) => c.key !== "date");
  return (
    <div
      className={cn(
        "flex gap-2 px-4 pt-3",
        stacked ? "flex-col md:flex-row md:flex-wrap" : "flex-wrap",
      )}
    >
      <label className="flex min-w-0 flex-1 flex-col gap-1 md:flex-none">
        <span className="font-semibold">{showsLabel}</span>
        <Select
          aria-label={showsLabel}
          value={choice.shows.key}
          onChange={(shows) => onChange({ shows })}
          options={numbers.map((c) => ({ value: c.key, label: c.label }))}
          className="md:w-48"
        />
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1 md:flex-none">
        <span className="font-semibold">For each</span>
        <Select
          aria-label="For each"
          value={
            bar ? choice.forEach.key : `${choice.forEach.key}:${choice.by}`
          }
          onChange={(value) => {
            const [forEach = "", by] = value.split(":");
            onChange({
              forEach,
              by: by === "week" || by === "month" ? by : undefined,
            });
          }}
          options={across}
          className="md:w-48"
        />
      </label>
    </div>
  );
}
