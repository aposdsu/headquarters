"use client";

import { CircleAlert, Users } from "lucide-react";
import Link from "next/link";
import { ImportNeedsJavaScript } from "../import-needs-javascript";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import {
  FileUploadField,
  type ChosenFile,
} from "@/components/ui/file-upload-field";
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
import type { HeldUntil } from "@/server/invitations";
import {
  InvitationsGoOut,
  invitationsWentOut,
  useInvitationsFrom,
} from "../invitations-go-out";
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
  /** Each row's result, and what of an APOonline row HQ can't keep. */
  rows: { result: Result; warnings: string[] }[];
  ready: number;
  /** How many of the ready have no email, so nobody contacts them. */
  noEmail: number;
  existing: number;
  wontImport: number;
  invitationsFrom: HeldUntil;
};
type Tab = "all" | "ready" | "wont";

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
  Result,
  { text: string; variant: "success" | "danger" | "default" }
> = {
  ready: { text: "Ready", variant: "success" },
  "no-email": { text: "No email", variant: "default" },
  "bad-email": { text: "Bad email", variant: "danger" },
  "missing-name": { text: "Missing name", variant: "danger" },
  duplicate: { text: "Duplicate", variant: "danger" },
  "not-imported": { text: "Won't import", variant: "danger" },
  existing: { text: "Already in HQ", variant: "default" },
};

const wont = (r: Result) =>
  r === "bad-email" ||
  r === "missing-name" ||
  r === "duplicate" ||
  r === "not-imported";

/** An Account Type value as its select's name: a blank one has none. */
const kindName = (kind: string) => kind || "No account type";

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export function ImportFlow({
  accountTypeId,
  accountTypes,
  apoonline,
  canChangeZone,
}: {
  accountTypeId: string | null;
  accountTypes: { id: string; name: string }[];
  /** Whether an APOonline export is recognised (its feature switch). */
  apoonline: boolean;
  /** They can open the chapter setting for the time zone. */
  canChangeZone: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [fileError, setFileError] = useState<string>();
  const [sheet, setSheet] = useState<(Sheet & { ids: string[] }) | null>(null);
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
  const [imported, setImported] = useState(0);
  const [updated, setUpdated] = useState(0);
  const [invitationsOn, setInvitationsOn] = useState<string | null>(null);
  // One id for this import, so a double submit or a retry imports once.
  const [importId] = useState(() => crypto.randomUUID());

  // Each step has its own address, so the browser's back button works. The
  // file isn't kept, so an address past step 1 only works while the page is.
  const go = useCallback((next: number) => {
    window.history.pushState(
      { step: next },
      "",
      next === 1 ? "/members/import" : `/members/import?step=${next}`,
    );
    setStep(next);
    requestAnimationFrame(() => document.getElementById("page-title")?.focus());
  }, []);
  useEffect(() => {
    // A reload on a later step lands on step 1: the file is gone.
    if (window.location.search) {
      window.history.replaceState(null, "", "/members/import");
    }
    // The step comes from the address, not the history entry's own data:
    // Next's router rewrites that data whenever it finishes a navigation, so
    // an entry can lose it and Back would land on step 1.
    const back = () =>
      setStep(
        Number(new URLSearchParams(window.location.search).get("step")) || 1,
      );
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  async function choose(chosen: File) {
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
  }

  function remove() {
    setFile(null);
    setSheet(null);
    setFileError(undefined);
    setChecked(null);
  }

  function setField(column: number, field: Field) {
    // A field belongs to one column: giving it to this one frees the other.
    setMapping((m) =>
      m.map((f, i) =>
        i === column ? field : field !== "skip" && f === field ? "skip" : f,
      ),
    );
    setMappingError(undefined);
    setChecked(null);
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
    setChecking(true);
    try {
      const result = await within15s(
        preview({
          rows: mappedRows(sheet, mapping, isExport),
          ...kindsInput(),
        }),
        { read: true },
      );
      if (!result.ok) throw new Error(result.error);
      // A plain file has no members already in HQ and nothing to warn of.
      const { rows, ...counts } = result.data;
      setChecked({
        existing: 0,
        ...counts,
        rows: rows.map((r) => ({ warnings: [], ...r })),
      });
      setTab("all");
      go(3);
    } catch {
      toast.error("Couldn't check the file. Try again.");
    } finally {
      setChecking(false);
    }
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
    setImporting(true);
    try {
      const rows = mappedRows(sheet, mapping, isExport).map((r, i) => ({
        id: sheet.ids[i],
        ...r,
      }));
      const result = await within15s(
        runImport({
          id: importId,
          rows,
          ...(isExport ? kindsInput() : { accountTypeId }),
        }),
      );
      if (!result.ok) throw new Error(result.error);
      // Nothing new: an earlier try that timed out had already imported
      // everyone who could be.
      const { imported: made, updated, invitationsOn } = result.data;
      setImported(made === 0 ? checked.ready : made);
      setUpdated(updated ?? 0);
      setInvitationsOn(invitationsOn);
      // Nothing of the file stays once it's imported.
      setSheet(null);
      go(4);
    } catch {
      toast.error("Couldn't import the file. Try again.");
    } finally {
      setImporting(false);
    }
  }

  const rows = useMemo(
    () =>
      sheet && checked
        ? mappedRows(sheet, mapping, isExport).map((r, i) => ({
            ...r,
            pnmClass: r.apoonline ? readExportRow(r.apoonline).pnmClass : "",
            result: checked.rows[i].result,
            warnings: checked.rows[i].warnings,
          }))
        : [],
    [sheet, checked, mapping, isExport],
  );
  const showPnm = isExport && mapping.includes("Potential New Member Class");
  const shown = rows.filter(
    (r) =>
      tab === "all" || (tab === "ready" ? !wont(r.result) : wont(r.result)),
  );

  const stepNote = (
    <StepIndicator step={step} steps={4} className="mt-4 mb-3" />
  );

  return (
    <Page title={TITLE[step - 1]} width="list" titleInContent>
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
              onCancel={() => router.push("/members/invitations")}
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
                    className="flex flex-col gap-2 border-border-muted px-4 py-3 not-first:border-t md:flex-row md:items-center md:justify-between md:gap-4"
                  >
                    <div className="min-w-0">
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
                      className="md:w-60 md:shrink-0"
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
                      className="flex flex-col gap-2 border-border-muted px-4 py-3 not-first:border-t md:flex-row md:items-center md:justify-between md:gap-4"
                    >
                      <div className="min-w-0">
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
                        className="md:w-60 md:shrink-0"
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
            <p className="text-fg-muted">
              Nothing is saved until you import, and HQ doesn&apos;t keep the
              file.
            </p>
            <p className="mt-3">
              <strong>{checked.ready}</strong> ready
              {checked.existing > 0 && (
                <span> · {checked.existing} already in HQ</span>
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
                      <StatusLabel variant={RESULT[r.result].variant}>
                        {RESULT[r.result].text}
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
                        <StatusLabel variant={RESULT[r.result].variant}>
                          {RESULT[r.result].text}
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
                submit={
                  checked.ready === 0 && checked.existing > 0
                    ? `Update ${people(checked.existing)}`
                    : `Import ${people(checked.ready)}`
                }
                busy={importing}
                busyLabel="Importing…"
                disabled={
                  checked.ready + checked.existing === 0 ||
                  (!isExport && !accountTypeId)
                }
                cancelLabel="Back"
                onCancel={() => window.history.back()}
              />
            </form>
          </div>
        )}

        {step === 4 && (
          <div className="mt-4 flex max-w-[640px] flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Users aria-hidden className="size-6 text-fg-muted" />
            <p className={TYPE.sectionTitle}>
              {imported === 0 && updated > 0
                ? `${people(updated)} updated`
                : `${people(imported)} imported`}
            </p>
            <p className="text-fg-muted">
              {invitationsWentOut(
                invitationsOn ? (checked?.invitationsFrom ?? null) : null,
              )}
            </p>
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
