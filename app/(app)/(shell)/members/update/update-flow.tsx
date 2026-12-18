"use client";

import { Check, Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { useCsvDownload } from "@/components/download-csv-button";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  FileUploadField,
  type ChosenFile,
} from "@/components/ui/file-upload-field";
import { StatusLabel } from "@/components/ui/status-label";
import { StepIndicator } from "@/components/ui/step-indicator";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, within15s } from "@/lib/utils";
import { HQ_ID, headingKey } from "@/server/members/member-list";
import type {
  Detail,
  LeftOut,
  SkippedRow,
} from "@/server/members/member-update";
import { FormButtons } from "../form-buttons";
import { readFile } from "../import/read-csv";
import { download, preview, runUpdate } from "./actions";

// Update members from HQ's list, in three steps. The file is read in this
// browser and kept only in this page's memory: HQ receives its cells, never
// the file. Reloading the page starts over at step 1.
// Placeholder copy where the design has none: the file errors other than a
// missing HQ ID column, a cleared value's "None", and the Done step's words
// for more than one sign-in email.

type Change = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  details: Detail[];
};
type Checked = {
  changes: Change[];
  skipped: SkippedRow[];
  leftOut: LeftOut[];
  unchanged: number;
};
type Sheet = { columns: string[]; rows: string[][] };
type Done = { updated: number; invited: number; linked: Change[] };

const TITLE = ["Choose a file", "Check changes", "Done"] as const;
const ADDRESS = "/members/update";
const NO_HQ_ID =
  "This file has no HQ ID column. Download the member list and change that file.";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
const members = (n: number) => plural(n, "member", "members");

/** What changing a detail sets off, under its new value. */
function SetsOff({ detail }: { detail: Detail }) {
  const note = cn("mt-1 text-fg-muted", TYPE.small);
  if (detail.sets === "invitation") {
    return <p className={note}>Their invitation goes out.</p>;
  }
  if (detail.sets === "new-invitation") {
    return <p className={note}>A new invitation goes to this address.</p>;
  }
  if (detail.sets === "sign-in-link") {
    const first = detail.firstName;
    return (
      <div className="mt-1">
        <StatusLabel variant="attention">Signs in with this</StatusLabel>
        <p className={note}>
          {first} signs in with {detail.signsInWith}. HQ emails a link to the
          new address, and the email changes once {first} opens it.
        </p>
      </div>
    );
  }
  return null;
}

/** "HQ changes 7 details. 2 invitations go out, and 1 member gets a link…" */
function confirmText(details: number, invitations: number, links: number) {
  const parts = [
    invitations > 0 &&
      `${plural(invitations, "invitation goes", "invitations go")} out`,
    links > 0 &&
      `${plural(links, "member gets", "members get")} a link to confirm a new sign-in email`,
  ].filter(Boolean);
  const sets = parts.length ? ` ${parts.join(", and ")}.` : "";
  return `HQ changes ${plural(details, "detail", "details")}.${sets}`;
}

export function UpdateFlow({ canDownload }: { canDownload: boolean }) {
  const router = useRouter();
  const { busy: downloading, save: saveList } = useCsvDownload(download);
  const [step, setStep] = useState(1);
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [fileError, setFileError] = useState<string>();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<"changes" | "skipped">("changes");
  const [confirming, setConfirming] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // One id for this update, so a double submit or a retry queues one set of
  // invitations.
  const [updateId] = useState(() => crypto.randomUUID());

  const details = checked?.changes.flatMap((c) => c.details) ?? [];
  const invitations = details.filter(
    (d) => d.sets === "invitation" || d.sets === "new-invitation",
  ).length;
  const links = details.filter((d) => d.sets === "sign-in-link").length;
  const changing = checked?.changes.length ?? 0;
  const skippedRows = byRow(checked?.skipped ?? []);

  // Each step has its own address, so the browser's back button works. The
  // file isn't kept, so an address past step 1 only works while the page is.
  const go = useCallback((next: number) => {
    window.history.pushState(
      { step: next },
      "",
      next === 1 ? ADDRESS : `${ADDRESS}?step=${next}`,
    );
    setStep(next);
    requestAnimationFrame(() => document.getElementById("page-title")?.focus());
  }, []);
  useEffect(() => {
    // A reload on a later step lands on step 1: the file is gone.
    if (window.location.search) window.history.replaceState(null, "", ADDRESS);
    const back = (e: PopStateEvent) => setStep(e.state?.step ?? 1);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  async function choose(chosen: File) {
    setFileError(undefined);
    setChecked(null);
    const read = await readFile(chosen);
    if ("error" in read) {
      setFileError(read.error);
      return;
    }
    const columns = read.sheet.columns.map((c) => c.name);
    if (!columns.map(headingKey).includes(headingKey(HQ_ID))) {
      setFile({ name: chosen.name, detail: "" });
      setSheet(null);
      setFileError(NO_HQ_ID);
      return;
    }
    setFile({
      name: chosen.name,
      detail: `CSV · ${plural(read.sheet.records.length, "row", "rows")}`,
    });
    setSheet({ columns, rows: read.sheet.records });
  }

  function remove() {
    setFile(null);
    setSheet(null);
    setFileError(undefined);
    setChecked(null);
  }

  function startOver() {
    remove();
    go(1);
  }

  async function check() {
    if (checking) return;
    if (!sheet) {
      if (!fileError) setFileError("Choose a CSV file.");
      return;
    }
    setChecking(true);
    try {
      const result = await within15s(preview(sheet));
      if (!result.ok) {
        if (result.error === "invalid-input" && result.fieldErrors.file) {
          setFileError(result.fieldErrors.file[0]);
          return;
        }
        throw new Error(result.error);
      }
      setChecked(result.data);
      setTab("changes");
      go(2);
    } catch {
      toast.error("Couldn't check the file. Try again.");
    } finally {
      setChecking(false);
    }
  }

  async function update() {
    if (!sheet || !checked || updating) return;
    setUpdating(true);
    try {
      const result = await within15s(runUpdate({ id: updateId, ...sheet }));
      if (!result.ok) throw new Error(result.error);
      // An earlier try that timed out may have saved it all already: what was
      // checked is what changed.
      const updated = result.data.updated || checked.changes.length;
      setDone({
        updated,
        invited: invitations,
        linked: checked.changes.filter((c) =>
          c.details.some((d) => d.sets === "sign-in-link"),
        ),
      });
      setConfirming(false);
      // Nothing of the file stays once it's used.
      setSheet(null);
      setChecked(null);
      go(3);
    } catch {
      toast.error("Couldn't update the members. Try again.");
    } finally {
      setUpdating(false);
    }
  }

  return (
    <Page title={TITLE[step - 1]} width="list" titleInContent>
      <div className={cn("max-w-[640px]", step === 2 && "max-w-none")}>
        <StepIndicator step={step} steps={3} className="mt-4 mb-3" />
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
              void check();
            }}
          >
            <p>
              Start from HQ&apos;s member list: download it, change what needs
              fixing, then choose it here.
            </p>
            {canDownload && (
              <Button
                className="mt-3 mb-6"
                busy={downloading}
                onClick={() => void saveList()}
              >
                {!downloading && <Download aria-hidden />}
                Download member list
              </Button>
            )}
            <div className={cn(!canDownload && "mt-6")}>
              <FileUploadField
                id="member-list"
                label="Member list"
                showLabel
                hint="HQ finds each member by the file's HQ ID column, so leave that column as it is."
                accept=".csv,text/csv"
                file={file}
                error={fileError}
                onChoose={(f) => void choose(f)}
                onRemove={remove}
              />
            </div>
            <FormButtons
              submit="Check changes"
              busy={checking}
              busyLabel="Checking…"
              cancelLabel="Cancel"
              quiet
              onCancel={() => router.push("/members/manage")}
            />
          </form>
        )}

        {step === 2 && checked && (
          <div className="mt-4">
            <div className="max-w-[640px]">
              <p>
                Nothing is saved until you update, and HQ doesn&apos;t keep the
                file.
              </p>
              <p className="mt-3 tabular-nums">
                <strong>{changing}</strong>{" "}
                {changing === 1 ? "member changes" : "members change"}
                {skippedRows.length > 0 && (
                  <span className="font-semibold text-danger-fg">
                    {" "}
                    · {plural(skippedRows.length, "row", "rows")} skipped
                  </span>
                )}
              </p>
              <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                {checked.unchanged === 1
                  ? "1 row matches what HQ has."
                  : `${checked.unchanged} rows match what HQ has.`}
              </p>
            </div>
            <UnderlineTabs
              label="Rows"
              tabs={[
                { value: "changes", label: "Changes", count: changing },
                {
                  value: "skipped",
                  label: "Skipped",
                  count: skippedRows.length,
                },
              ]}
              value={tab}
              onChange={setTab}
              className="mt-2 border-b border-border-default max-md:-mx-4 max-md:px-4"
            />
            {tab === "changes" &&
              (changing === 0 ? (
                <div className="mt-4 flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
                  <Check aria-hidden className="size-6 text-fg-muted" />
                  <p className={TYPE.sectionTitle}>Nothing to change</p>
                  <p className="text-fg-muted">
                    Every row matches what HQ has.
                  </p>
                  <Button className="mt-2" onClick={startOver}>
                    Choose another file
                  </Button>
                </div>
              ) : (
                <ChangesList changes={checked.changes} />
              ))}
            {tab === "skipped" && (
              <SkippedList skipped={skippedRows} leftOut={checked.leftOut} />
            )}
            {changing > 0 && (
              <form
                className="max-w-[640px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  setConfirming(true);
                }}
              >
                <FormButtons
                  submit={`Update ${members(changing)}`}
                  busy={false}
                  busyLabel="Updating…"
                  cancelLabel="Back"
                  onCancel={() => window.history.back()}
                />
              </form>
            )}
          </div>
        )}

        {step === 3 && done && (
          <div className="mt-4 flex max-w-[640px] flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Check aria-hidden className="size-6 text-fg-muted" />
            <p className={TYPE.sectionTitle}>{members(done.updated)} updated</p>
            {(done.invited > 0 || done.linked.length > 0) && (
              <p className="text-fg-muted">
                {[
                  done.invited > 0 &&
                    "Invitations go out over the next few minutes.",
                  done.linked.length === 1 &&
                    `${done.linked[0].name}'s sign-in email changes once ${done.linked[0].details.find((d) => d.sets === "sign-in-link")!.firstName} opens the link.`,
                  done.linked.length > 1 &&
                    `${done.linked.length} members' sign-in emails change once each opens their link.`,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
            )}
            <Link
              href="/members/manage"
              className={cn(buttonClass("default"), "mt-2")}
            >
              Back to Membership
            </Link>
          </div>
        )}
      </div>

      {confirming && checked && (
        <Dialog open onOpenChange={(open) => !open && setConfirming(false)}>
          <DialogContent
            title={`Update ${members(changing)}?`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={updating}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={updating}
                  onClick={() => void update()}
                >
                  {updating ? "Updating…" : `Update ${members(changing)}`}
                </Button>
              </>
            }
          >
            <p>{confirmText(details.length, invitations, links)}</p>
          </DialogContent>
        </Dialog>
      )}
    </Page>
  );
}

/** Every change, a row per detail: a table on tablet and desktop, a box of members on phones. */
function ChangesList({ changes }: { changes: Change[] }) {
  return (
    <>
      <ul
        aria-label="Changes"
        className="mt-4 overflow-hidden rounded-md border border-border-default md:hidden"
      >
        {changes.map((c) => (
          <li
            key={c.memberId}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <p className={cn("break-words", TYPE.itemTitle)}>{c.name}</p>
            {c.details.map((d) => (
              <div key={d.column} className="mt-2">
                <p className={cn("break-all", TYPE.small)}>
                  {d.label}: {d.now ?? "None"}
                </p>
                <p className={cn("break-all text-fg-muted", TYPE.small)}>
                  {d.was ? `Was ${d.was}` : "Was none"}
                </p>
                <SetsOff detail={d} />
              </div>
            ))}
          </li>
        ))}
      </ul>
      <div
        role="region"
        aria-label="Changes"
        tabIndex={0}
        className="mt-4 hidden overflow-x-auto rounded-md border border-border-default md:block"
      >
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className={cn("bg-canvas-subtle text-fg-muted", TYPE.small)}>
              <th
                scope="col"
                className="sticky left-0 bg-canvas-subtle px-4 py-2 font-semibold"
              >
                Member
              </th>
              <th scope="col" className="px-4 py-2 font-semibold">
                Detail
              </th>
              <th scope="col" className="px-4 py-2 font-semibold">
                Was
              </th>
              <th scope="col" className="px-4 py-2 font-semibold">
                Now
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <Fragment key={c.memberId}>
                {c.details.map((d, i) => (
                  <tr
                    key={d.column}
                    className={cn(
                      "align-top",
                      i === 0 && "border-t border-border-muted",
                    )}
                  >
                    <td className="sticky left-0 bg-canvas px-4 py-2 whitespace-nowrap">
                      {i === 0 && (
                        <span className="flex items-center gap-2">
                          <MemberAvatar
                            initials={c.initials}
                            photoUrl={c.photoUrl}
                            size={24}
                          />
                          <span className="font-semibold">{c.name}</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">{d.label}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-fg-muted">
                      {d.was ?? "None"}
                    </td>
                    <td className="min-w-60 px-4 py-2">
                      <span className="whitespace-nowrap">
                        {d.now ?? "None"}
                      </span>
                      <SetsOff detail={d} />
                    </td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Skipped = { row: number; name: string; problems: SkippedRow[] };

/** Each skipped row once, with every problem HQ found in it. */
function byRow(skipped: SkippedRow[]) {
  const rows: Skipped[] = [];
  for (const problem of skipped) {
    const last = rows.at(-1);
    if (last?.row === problem.row) last.problems.push(problem);
    else
      rows.push({ row: problem.row, name: problem.name, problems: [problem] });
  }
  return rows;
}

/** The rows HQ won't use, then the columns it won't change. */
function SkippedList({
  skipped,
  leftOut,
}: {
  skipped: Skipped[];
  leftOut: LeftOut[];
}) {
  return (
    <div className="mt-4 flex max-w-[640px] flex-col gap-4">
      <ul
        aria-label="Rows skipped"
        className="overflow-hidden rounded-md border border-border-default"
      >
        {skipped.length === 0 && (
          <li className="px-4 py-3 text-fg-muted">Nothing was skipped.</li>
        )}
        {skipped.map((r) => (
          <li
            key={r.row}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <div className="flex items-start justify-between gap-2">
              <p className={cn("min-w-0 break-words", TYPE.itemTitle)}>
                {r.name}
              </p>
              <div className="flex flex-col items-end gap-1">
                {r.problems.map((p, i) => (
                  <StatusLabel key={i} variant="danger">
                    {p.label}
                  </StatusLabel>
                ))}
              </div>
            </div>
            {r.problems.map((p, i) => (
              <p
                key={i}
                className={cn("mt-1 break-words text-fg-muted", TYPE.small)}
              >
                {p.reason}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {leftOut.length > 0 && (
        <section
          aria-labelledby="left-out-box"
          className="overflow-hidden rounded-md border border-border-default"
        >
          <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
            <h2 id="left-out-box" className={TYPE.sectionTitle}>
              Columns left out
            </h2>
            <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
              {leftOut.length}
            </span>
          </div>
          <ul>
            {leftOut.map((c) => (
              <li
                key={c.column}
                className="border-border-muted px-4 py-3 not-first:border-t"
              >
                <p className={TYPE.itemTitle}>{c.column}</p>
                <p className={cn("text-fg-muted", TYPE.small)}>{c.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
