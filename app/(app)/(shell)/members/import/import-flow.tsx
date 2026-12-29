"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import { CircleAlert, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ImportNeedsJavaScript } from "../import-needs-javascript";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { Page } from "@/app/(app)/_shell/page-frame";
import { refusalOf, toastRefusal } from "@/components/refusal";
import { buttonClass } from "@/components/ui/button";
import {
  FileUploadField,
  type ChosenFile,
} from "@/components/ui/file-upload-field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { StepIndicator } from "@/components/ui/step-indicator";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, within15s } from "@/lib/utils";
import {
  isApoonlineExport,
  KEPT_COLUMNS,
  NEVER_IMPORTED,
  readExportRow,
} from "@/server/members/apoonline-export";
import { FormButtons } from "../form-buttons";
import type { EmailState } from "@/server/email/state";
import type { HeldUntil } from "@/server/invitations";
import {
  InvitationsGoOut,
  invitationsWentOut,
  useInvitationsFrom,
} from "../invitations-go-out";
import { useSteps } from "../use-steps";
import { preview, runImport } from "./actions";
import {
  accountTypeValues,
  guessMapping,
  hasName,
  mappedRows,
  readFile,
  type Field,
  type Sheet,
} from "./read-csv";

// Import a spreadsheet, in four steps. The file is read in this browser and
// kept only in this page's memory: HQ receives the matched name and email
// cells, never the file. Reloading the page starts over at step 1.
// An APOonline member export is recognised by its headings: its columns
// start matched, and step 2 also matches each of its Account Type values to
// one of HQ's account types.
// Placeholder copy where the design has none, such as the file errors and
// everything the APOonline export adds.

type Result =
  | "ready"
  | "no-email"
  | "bad-email"
  | "missing-name"
  | "duplicate"
  | "not-imported"
  | "existing";
type Previewed = {
  /** One id for this import, so a double submit or a retry imports once. */
  importId: string;
  /** Each row's result, and what the officer should check about it. */
  rows: {
    result: Result;
    warnings: string[];
    /** Someone else has their name, so the officer should look. */
    toCheck: boolean;
    nameInHq: boolean;
  }[];
  ready: number;
  /** How many of the ready have no email, so nobody contacts them. */
  noEmail: number;
  existing: number;
  /** How many of those an earlier try of this file made, whose answer never came. */
  fromFirstTry: number;
  wontImport: number;
  invitationsFrom: HeldUntil;
};
type Done = {
  imported: number;
  updated: number;
  invitationsOn: string | null;
  /** How many of them have an email to be invited at. */
  invited: number;
  /** Whether what it sent goes now. */
  email: EmailState;
};
type Tab = "all" | "check" | "ready" | "wont";

const TITLE = [
  "Choose a file",
  "Match columns",
  "Check the preview",
  "Done",
] as const;

const FIELD_OPTIONS = [
  { value: "name", label: "Name" },
  { value: "first", label: "First name" },
  { value: "last", label: "Last name" },
  { value: "email", label: "Email" },
  { value: "skip", label: "Don't import" },
];

const EXPORT_OPTIONS = [
  ...Object.entries(KEPT_COLUMNS).map(([value, label]) => ({ value, label })),
  { value: "skip", label: "Don't import" },
];

const SKIP = "skip";

const RESULT: Record<
  Exclude<Result, "existing">,
  { text: string; variant: "success" | "danger" | "default" }
> = {
  ready: { text: "Ready", variant: "success" },
  "no-email": { text: "No email", variant: "default" },
  "bad-email": { text: "Bad email", variant: "danger" },
  "missing-name": { text: "Missing name", variant: "danger" },
  duplicate: { text: "Duplicate", variant: "danger" },
  "not-imported": { text: "Won't import", variant: "danger" },
};

const wont = (r: Result) =>
  r === "bad-email" ||
  r === "missing-name" ||
  r === "duplicate" ||
  r === "not-imported";

/** An Account Type value as its select's name: a blank one has none. */
const kindName = (kind: string) => kind || "No account type";

/** A server refusal that has its own words on this page. */
const refusedFor = (
  answer: { ok: boolean; fieldErrors?: Record<string, string[]> },
  reason: "saving" | "changed",
) => !answer.ok && !!answer.fieldErrors?.[reason];

const STILL_SAVING = "An import is still saving. Try again in a minute.";

type LookKey = "check" | "ready" | "wont" | "none";

const LOOK_THROUGH: Record<Exclude<LookKey, "none">, string> = {
  check: "Look through To check, then import again.",
  ready: "Look through Ready, then import again.",
  wont: "Look through Won't import, then import again.",
};

const lookThrough = (key: LookKey, appName: string) =>
  key === "none"
    ? `Everyone in this file is already in ${appName} or can't be imported.`
    : LOOK_THROUGH[key];

const resultLabel = (result: Result, appName: string) =>
  result === "existing"
    ? { text: `Already in ${appName}`, variant: "default" as const }
    : RESULT[result];

/** How many people importing would add, or fill in details for. */
const leftToDo = ({ ready, existing, fromFirstTry }: Previewed) =>
  ready + existing - fromFirstTry;

/** Where the officer should look, now that the preview reads differently. */
function whatChanged(before: Previewed, after: Previewed): LookKey {
  if (leftToDo(after) === 0) return "none";
  const some = (
    test: (now: Previewed["rows"][number], was: typeof now) => boolean,
  ) => after.rows.some((now, i) => test(now, before.rows[i]));
  // First, since these people would be added after the officer was told they
  // wouldn't be.
  if (some((now, was) => !wont(now.result) && wont(was.result) && !now.toCheck))
    return "ready";
  if (
    some(
      (now, was) =>
        now.toCheck && (!was.toCheck || (now.nameInHq && !was.nameInHq)),
    )
  )
    return "check";
  if (some((now, was) => wont(now.result) && !wont(was.result))) return "wont";
  return "ready";
}

/** The file's rows, each with an id that stays the same however often it's sent. */
type SheetRows = Sheet & { ids: string[] };

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export function ImportFlow({
  accountTypeId,
  accountTypes,
  apoonline,
  canChangeZone,
  canOpenMembers,
}: {
  accountTypeId: string | null;
  accountTypes: { id: string; name: string }[];
  /** Whether an APOonline export is recognised (its feature switch). */
  apoonline: boolean;
  /** They can open the chapter setting for the time zone. */
  canChangeZone: boolean;
  /** They can open Membership's Members tab. */
  canOpenMembers: boolean;
}) {
  const { appName } = useShell();
  const router = useRouter();
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [fileError, setFileError] = useState<string>();
  const [sheet, setSheet] = useState<SheetRows | null>(null);
  const [mapping, setMapping] = useState<Field[]>([]);
  const [isExport, setIsExport] = useState(false);
  // For an APOonline export: the HQ account type for each Account Type value.
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [mappingError, setMappingError] = useState<string>();
  const [checked, setChecked] = useState<Previewed | null>(null);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [importing, setImporting] = useState(false);
  useInvitationsFrom(checked?.invitationsFrom != null, (invitationsFrom) =>
    setChecked((c) => c && { ...c, invitationsFrom }),
  );
  const [done, setDone] = useState<Done | null>(null);
  // Set when HQ's members changed after the preview, so nothing was imported.
  const [changed, setChanged] = useState<LookKey | null>(null);
  // The button they pressed is at the end of the list, the flash at the top.
  useEffect(() => {
    if (!changed) return;
    const flash = document.getElementById("import-changed");
    flash?.scrollIntoView({ block: "center" });
    flash?.focus({ preventScroll: true });
  }, [changed]);
  const [step, go] = useSteps(
    "/members/import",
    (n) => (n === 4 ? !!done : !!sheet && (n === 2 || (n === 3 && !!checked))),
    () => {
      setChanged(null);
      dropPreview();
    },
  );
  // Counts the files chosen, so an answer about an earlier one is recognised.
  const chosenFile = useRef(0);
  // Counts the previews asked for, so a late answer is dropped once the
  // officer has moved on.
  const askedPreview = useRef(0);

  function dropPreview() {
    askedPreview.current++;
    setChecking(false);
  }

  async function choose(chosen: File) {
    // An answer still on its way is about the file before this one.
    chosenFile.current++;
    dropPreview();
    setImporting(false);
    setFileError(undefined);
    const read = await readFile(chosen);
    if ("error" in read) {
      setFileError(read.error);
      return;
    }
    setFile({
      name: chosen.name,
      detail: `CSV · ${people(read.sheet.records.length)}`,
    });
    setSheet({
      ...read.sheet,
      ids: read.sheet.records.map(() => crypto.randomUUID()),
    });
    const exported =
      apoonline && isApoonlineExport(read.sheet.columns.map((c) => c.name));
    setIsExport(exported);
    setMapping(guessMapping(read.sheet, exported));
    setKinds({});
    setChecked(null);
    setDone(null);
  }

  function remove() {
    dropPreview();
    setFile(null);
    setSheet(null);
    setFileError(undefined);
    setChecked(null);
  }

  // Its own steps aren't leaving: they share one address.
  // An earlier try did all there is to do, so there's nothing to lose.
  const allDone =
    checked !== null && checked.fromFirstTry > 0 && leftToDo(checked) === 0;
  const leaving = useAskBeforeLeaving({
    changed: sheet !== null && !allDone,
    saving: importing,
    onLeave: remove,
  });

  function setField(column: number, field: Field) {
    // A field belongs to one column: giving it to this one frees the other.
    setMapping((m) =>
      m.map((f, i) =>
        i === column ? field : field !== "skip" && f === field ? "skip" : f,
      ),
    );
    setMappingError(undefined);
    setChecked(null);
    dropPreview();
  }

  async function toPreview() {
    if (!sheet || checking) return;
    if (!hasName(mapping)) {
      setMappingError(
        isExport
          ? "Match columns to First name and Last name."
          : "Match a column to Name.",
      );
      return;
    }
    const asked = ++askedPreview.current;
    setChecking(true);
    try {
      const fresh = await loadPreview(sheet);
      if (askedPreview.current !== asked) return;
      if (!fresh) {
        toast.error(STILL_SAVING);
        return;
      }
      setChecked(fresh);
      setTab("all");
      go(3);
    } catch {
      if (askedPreview.current === asked) {
        toast.error("Couldn't check the file. Try again.");
      }
    } finally {
      if (askedPreview.current === asked) setChecking(false);
    }
  }

  /** The rows as HQ sees them now, or null while another import is saving. */
  async function loadPreview(from: SheetRows): Promise<Previewed | null> {
    const result = await within15s(
      preview({
        rows: mappedRows(from, mapping, isExport).map((r, i) => ({
          id: from.ids[i],
          ...r,
        })),
        ...kindsInput(),
      }),
      { read: true },
    );
    if (refusedFor(result, "saving")) return null;
    if (!result.ok) throw new Error(result.error);
    return { importId: crypto.randomUUID(), ...result.data };
  }

  const kindValues = sheet && isExport ? accountTypeValues(sheet, mapping) : [];

  /** The officer's account type for each Account Type value, for the actions. */
  function kindsInput() {
    if (!isExport) return {};
    return {
      kinds: Object.fromEntries(
        kindValues.map((k) => [
          k,
          kinds[k] && kinds[k] !== SKIP && k !== NEVER_IMPORTED
            ? kinds[k]
            : null,
        ]),
      ),
    };
  }

  async function save() {
    if (!sheet || !checked || importing) return;
    if (!isExport && !accountTypeId) return;
    const asked = chosenFile.current;
    const name = file?.name;
    setChanged(null);
    setImporting(true);
    try {
      const rows = mappedRows(sheet, mapping, isExport).map((r, i) => ({
        id: sheet.ids[i],
        ...r,
        wouldImport: !wont(checked.rows[i].result),
        nameInHq: checked.rows[i].nameInHq,
      }));
      const result = await within15s(
        runImport({
          id: checked.importId,
          rows,
          ...(isExport ? kindsInput() : { accountTypeId }),
        }),
      );
      const another = chosenFile.current !== asked;
      if (!another && refusedFor(result, "saving")) {
        toast.error(STILL_SAVING);
        return;
      }
      if (!another && refusedFor(result, "changed")) {
        await showChanged(sheet, checked, asked);
        return;
      }
      if (!another && refusalOf(result)) {
        toastRefusal(result, "");
        return;
      }
      if (!result.ok) throw new Error(result.error);
      const { madeBefore, updated = 0, invitationsOn, email } = result.data;
      // An earlier try that timed out may have made them. Those the preview
      // already said are in HQ from it aren't counted again.
      const imported = result.data.imported + madeBefore - checked.fromFirstTry;
      const { keptAsMade = 0 } = result.data;
      if (keptAsMade > 0) {
        toast.error(
          `Your first try did go through. What you changed after it for ${people(keptAsMade)} wasn't saved.`,
          canOpenMembers
            ? {
                action: {
                  label: "View",
                  onClick: () => router.push("/members/manage"),
                },
              }
            : undefined,
        );
        if (another) return;
      }
      if (another) {
        toast.success(
          imported === 0
            ? `${people(updated)} updated from ${name}.`
            : `${people(imported)} imported from ${name}.`,
        );
        return;
      }
      chosenFile.current++;
      const invited = imported - result.data.withoutEmail;
      setDone({ imported, updated, invitationsOn, invited, email });
      // Going back to change a match had cleared it, and Done names the day.
      setChecked((c) => c ?? checked);
      // Nothing of the file stays once it's imported.
      dropPreview();
      setImporting(false);
      setFile(null);
      setSheet(null);
      go(4);
    } catch {
      toast.error(
        chosenFile.current === asked
          ? "Couldn't import the file. Try again."
          : `Couldn't confirm the import of ${name}. Choose that file again to see who's missing.`,
      );
    } finally {
      if (chosenFile.current === asked) setImporting(false);
    }
  }

  /** Loads the preview again and says why nothing was imported. */
  async function showChanged(
    from: SheetRows,
    before: Previewed,
    asked: number,
  ) {
    const fresh = await loadPreview(from);
    if (chosenFile.current !== asked) throw new Error("Another file.");
    if (!fresh) {
      toast.error(STILL_SAVING);
      return;
    }
    // They went back to an earlier step meanwhile, where the flash isn't.
    if (window.location.hash !== "#step-3") throw new Error("Not imported.");
    const look = whatChanged(before, fresh);
    setChecked(fresh);
    setChanged(look);
    setTab(look === "none" ? "wont" : look);
  }

  const rows = useMemo(
    () =>
      sheet && checked
        ? mappedRows(sheet, mapping, isExport).map((r, i) => ({
            ...r,
            pnmClass: r.apoonline ? readExportRow(r.apoonline).pnmClass : "",
            result: checked.rows[i].result,
            warnings: checked.rows[i].warnings,
            toCheck: checked.rows[i].toCheck,
          }))
        : [],
    [sheet, checked, mapping, isExport],
  );
  const showPnm = isExport && mapping.includes("Potential New Member Class");
  const inTab: Record<Tab, (r: (typeof rows)[number]) => boolean> = {
    all: () => true,
    check: (r) => r.toCheck,
    ready: (r) => !wont(r.result),
    wont: (r) => wont(r.result),
  };
  const shown = rows.filter(inTab[tab]);
  const toCheck = rows.filter(inTab.check).length;

  const stepNote = (
    <StepIndicator step={step} steps={4} className="mt-4 mb-3" />
  );

  return (
    <Page title={TITLE[step - 1]} width="list" titleInContent>
      {leaving.question}
      <div className={cn("max-w-[640px]", step === 3 && "max-w-none")}>
        <ImportNeedsJavaScript />
        <div className="max-w-[640px]">{stepNote}</div>
        <h1
          id="page-title"
          tabIndex={-1}
          className="max-w-[640px] text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
        >
          {TITLE[step - 1]}
        </h1>

        {step === 1 && (
          <form
            className="mt-4 max-w-[640px]"
            onSubmit={(e) => {
              e.preventDefault();
              if (!sheet) {
                setFileError("Choose a CSV file.");
                return;
              }
              go(2);
            }}
          >
            <FileUploadField
              id="import-file"
              label="Choose a file"
              hint="A CSV file with a column of names and, if you have them, a column of emails."
              accept=".csv,text/csv"
              file={file}
              error={fileError}
              onChoose={(f) => void choose(f)}
              onRemove={remove}
            />
            <FormButtons
              submit="Match columns"
              busy={false}
              busyLabel="Reading…"
              cancelLabel="Cancel"
              quiet
              onCancel={() => leaving.go("/members/invitations")}
            />
          </form>
        )}

        {step === 2 && sheet && (
          <form
            className="mt-4 max-w-[640px]"
            onSubmit={(e) => {
              e.preventDefault();
              void toPreview();
            }}
          >
            {mappingError && (
              <p
                role="alert"
                className={cn("mb-4 flex gap-2 text-danger-fg", TYPE.small)}
              >
                <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
                {mappingError}
              </p>
            )}
            <section
              aria-labelledby="columns-box"
              className="overflow-hidden rounded-md border border-border-default"
            >
              <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
                <h2 id="columns-box" className={TYPE.sectionTitle}>
                  Columns
                </h2>
                <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
                  {sheet.columns.length}
                </span>
              </div>
              <ul>
                {sheet.columns.map((c, i) => (
                  <li
                    key={i}
                    className="flex flex-col gap-2 border-border-muted px-4 py-3 not-first:border-t md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4"
                  >
                    <div className="min-w-20 md:flex-1">
                      <p
                        id={`column-${i}`}
                        className={cn("truncate", TYPE.itemTitle)}
                      >
                        {c.name}
                      </p>
                      <p className={cn("truncate text-fg-muted", TYPE.small)}>
                        {c.samples.join(", ") || "No values"}
                      </p>
                    </div>
                    <Select
                      aria-label={c.name}
                      value={mapping[i]}
                      onChange={(v) => setField(i, v as Field)}
                      options={isExport ? EXPORT_OPTIONS : FIELD_OPTIONS}
                      className="max-w-full md:w-60 md:shrink-0"
                    />
                  </li>
                ))}
              </ul>
            </section>
            {kindValues.length > 0 && (
              <section
                aria-labelledby="kinds-box"
                className="mt-4 overflow-hidden rounded-md border border-border-default"
              >
                <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
                  <h2 id="kinds-box" className={TYPE.sectionTitle}>
                    Account types
                  </h2>
                  <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
                    {kindValues.length}
                  </span>
                </div>
                <ul>
                  {kindValues.map((k) => (
                    <li
                      key={k}
                      className="flex flex-col gap-2 border-border-muted px-4 py-3 not-first:border-t md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-4"
                    >
                      <div className="min-w-20 md:flex-1">
                        <p className={cn("truncate", TYPE.itemTitle)}>
                          {kindName(k)}
                        </p>
                        {k === NEVER_IMPORTED && (
                          <p className={cn("text-fg-muted", TYPE.small)}>
                            APOonline&apos;s own account, never imported.
                          </p>
                        )}
                      </div>
                      <Select
                        aria-label={kindName(k)}
                        value={k === NEVER_IMPORTED ? SKIP : (kinds[k] ?? SKIP)}
                        onChange={(v) => {
                          setKinds((m) => ({ ...m, [k]: v }));
                          setChecked(null);
                          dropPreview();
                        }}
                        options={[
                          ...(k === NEVER_IMPORTED
                            ? []
                            : accountTypes.map((t) => ({
                                value: t.id,
                                label: t.name,
                              }))),
                          { value: SKIP, label: "Don't import" },
                        ]}
                        className="max-w-full md:w-60 md:shrink-0"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <FormButtons
              submit="Preview import"
              busy={checking}
              busyLabel="Checking…"
              cancelLabel="Back"
              onCancel={() => window.history.back()}
            />
          </form>
        )}

        {step === 3 && checked && (
          <div className="mt-4">
            {changed ? (
              <div id="import-changed" tabIndex={-1} className="max-w-[640px]">
                <Flash variant="attention">
                  <strong>Nothing was imported.</strong> The members changed
                  after you opened this preview.
                  <br />
                  {lookThrough(changed, appName)}
                </Flash>
              </div>
            ) : (
              <>
                {checked.fromFirstTry > 0 && (
                  <Flash variant="attention" className="mb-3 max-w-[640px]">
                    <strong>Your first try did go through.</strong> It added{" "}
                    {people(checked.fromFirstTry)}, and importing again
                    won&apos;t change them.
                  </Flash>
                )}
                {!allDone && (
                  <p className="text-fg-muted">
                    {checked.fromFirstTry > 0 ? "Nothing else" : "Nothing"} is
                    saved until you import, and the app doesn&apos;t keep the
                    file.
                  </p>
                )}
              </>
            )}
            <p className="mt-3">
              <strong>{checked.ready}</strong> ready
              {toCheck > 0 && (
                <>
                  ,{" "}
                  <span className="font-semibold text-attention-fg">
                    {toCheck} to check
                  </span>
                </>
              )}
              {checked.existing > 0 && (
                <span>
                  {" "}
                  · {checked.existing} already in {appName}
                </span>
              )}
              {checked.wontImport > 0 && (
                <span className="font-semibold text-danger-fg">
                  {" "}
                  · {checked.wontImport} won&apos;t import
                </span>
              )}
            </p>
            {checked.ready > checked.noEmail && checked.invitationsFrom && (
              <InvitationsGoOut
                held={checked.invitationsFrom}
                canChangeZone={canChangeZone}
                before="import"
              />
            )}
            <UnderlineTabs
              label="Rows"
              tabs={[
                { value: "all", label: "All", count: rows.length },
                ...(toCheck > 0
                  ? [
                      {
                        value: "check" as const,
                        label: "To check",
                        count: toCheck,
                      },
                    ]
                  : []),
                // Members already in HQ are updated, so they count here too.
                {
                  value: "ready",
                  label: "Ready",
                  count: checked.ready + checked.existing,
                },
                {
                  value: "wont",
                  label: "Won't import",
                  count: checked.wontImport,
                },
              ]}
              value={tab}
              onChange={setTab}
              className="mt-2 border-b border-border-default max-md:-mx-4 max-md:px-4"
            />
            {tab === "check" && (
              <p className={cn("mt-4 max-w-[640px] text-fg-muted", TYPE.small)}>
                These import too. To leave someone out, delete their row from
                the file and choose it again.
              </p>
            )}
            {/* Phones: rows in a box, so a warning is never squeezed into a column. */}
            <ul
              aria-label="People in the file"
              className="mt-4 overflow-hidden rounded-md border border-border-default md:hidden"
            >
              {shown.map((r, i) => {
                const details = [
                  r.email,
                  showPnm && r.pnmClass ? `${r.pnmClass} PNM class` : "",
                ].filter(Boolean);
                return (
                  <li
                    key={i}
                    className="border-border-muted px-4 py-3 not-first:border-t"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className={cn("min-w-0 break-words", TYPE.itemTitle)}>
                        {r.name || <span className="text-fg-muted">—</span>}
                      </p>
                      <StatusLabel
                        variant={resultLabel(r.result, appName).variant}
                      >
                        {resultLabel(r.result, appName).text}
                      </StatusLabel>
                    </div>
                    {details.length > 0 && (
                      <p className={cn("break-all text-fg-muted", TYPE.small)}>
                        {details.join(" · ")}
                      </p>
                    )}
                    {r.warnings.map((w) => (
                      <p
                        key={w}
                        className={cn("mt-1 text-fg-muted", TYPE.small)}
                      >
                        {w}
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
            <div
              role="region"
              aria-label="People in the file"
              tabIndex={0}
              className="mt-4 hidden overflow-x-auto rounded-md border border-border-default md:block"
            >
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr
                    className={cn("bg-canvas-subtle text-fg-muted", TYPE.small)}
                  >
                    <th
                      scope="col"
                      className="sticky left-0 bg-canvas-subtle px-4 py-2 font-semibold"
                    >
                      Name
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Result
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      Email
                    </th>
                    {showPnm && (
                      <th scope="col" className="px-4 py-2 font-semibold">
                        PNM class
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i} className="border-t border-border-muted">
                      <td className="sticky left-0 min-w-40 bg-canvas px-4 py-2">
                        {r.name || <span className="text-fg-muted">—</span>}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-2",
                          r.warnings.length > 0 && "min-w-60",
                        )}
                      >
                        <StatusLabel
                          variant={resultLabel(r.result, appName).variant}
                        >
                          {resultLabel(r.result, appName).text}
                        </StatusLabel>
                        {r.warnings.map((w) => (
                          <p
                            key={w}
                            className={cn("mt-1 text-fg-muted", TYPE.small)}
                          >
                            {w}
                          </p>
                        ))}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {r.email || <span className="text-fg-muted">—</span>}
                      </td>
                      {showPnm && (
                        <td className="px-4 py-2 whitespace-nowrap">
                          {r.pnmClass || (
                            <span className="text-fg-muted">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form
              className="max-w-[640px]"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <FormButtons
                // The first try's people count in neither.
                submit={
                  allDone
                    ? { label: "See invitations", href: "/members/invitations" }
                    : checked.ready === 0 && leftToDo(checked) > 0
                      ? `Update ${people(leftToDo(checked))}`
                      : `Import ${people(checked.ready)}`
                }
                busy={importing}
                busyLabel="Importing…"
                disabled={
                  leftToDo(checked) === 0 || (!isExport && !accountTypeId)
                }
                cancelLabel="Back"
                onCancel={() => window.history.back()}
              />
            </form>
          </div>
        )}

        {step === 4 && done && (
          <div className="mt-4 flex max-w-[640px] flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Users aria-hidden className="size-6 text-fg-muted" />
            <p className={TYPE.sectionTitle}>
              {done.imported === 0 && done.updated > 0
                ? `${people(done.updated)} updated`
                : `${people(done.imported)} imported`}
            </p>
            {done.invited > 0 && (
              <p className="text-fg-muted">
                {invitationsWentOut(
                  done.invitationsOn
                    ? (checked?.invitationsFrom ?? null)
                    : null,
                  undefined,
                  { count: done.invited, email: done.email },
                )}
              </p>
            )}
            <Link
              href="/members/invitations"
              className={cn(buttonClass("default"), "mt-2")}
            >
              See invitations
            </Link>
          </div>
        )}
      </div>
    </Page>
  );
}
