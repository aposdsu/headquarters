"use client";

import { Users } from "lucide-react";
import Link from "next/link";
import { ImportNeedsJavaScript } from "../import-needs-javascript";
import { useState } from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useAddressCheck } from "@/components/address-check";
import { Page } from "@/app/(app)/_shell/page-frame";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { Button, buttonClass, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  FileUploadField,
  type ChosenFile,
} from "@/components/ui/file-upload-field";
import { Flash } from "@/components/ui/flash";
import { StepIndicator } from "@/components/ui/step-indicator";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { dayLimitOf, RefusalFlash, refusalOf } from "@/components/refusal";
import { cn, within15s, failedText } from "@/lib/utils";
import type { Plan } from "@/server/members/update-plan";
import { FormButtons } from "../form-buttons";
import type { EmailState } from "@/server/email/state";
import type { HeldUntil } from "@/server/invitations";
import {
  heldDay,
  InvitationsGoOut,
  updateSent,
  useInvitationsFrom,
} from "../invitations-go-out";
import { useSteps } from "../use-steps";
import { readFile } from "../import/read-csv";
import { check, downloadList, runUpdate } from "./actions";
import { byRow, Changes, Skipped } from "./changes";

// Update members from HQ's list, in three steps. The file is read in this
// browser and kept only in this page's memory: HQ receives its cells, never
// the file. Reloading the page starts over at step 1.

/** The most members one file holds (the same limit the server enforces). */
const MAX_ROWS = 3000;

const TITLE = ["Choose a file", "Check changes", "Done"] as const;

// The second is what lists downloaded earlier call the column.
const ID_HEADINGS = ["app id", "hq id"];

const NO_ID =
  "This file has no App ID column. Download the member list and change that file.";

type Sent = { columns: string[]; rows: string[][] };
type Checked = Omit<Plan, "writes"> & {
  /** One id for this update, so a double submit or a retry updates once. */
  updateId: string;
  invitationsFrom: HeldUntil;
  /** How many sign-in emails it changes, and how many can be changed today. */
  signInEmails: { changes: number; left: number };
};
type Done = {
  updated: number;
  invitations: number;
  links: number;
  invitationsOn: string | null;
  /** Whether what it sent goes now. */
  email: EmailState;
};

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The file changes more sign-in emails than can be changed today. */
function TooManyToday({
  changes,
  left,
  nothingUpdated,
  onChooseAnother,
}: {
  changes: number;
  left: number;
  nothingUpdated: boolean;
  onChooseAnother: () => void;
}) {
  const what = `This file changes ${count(changes, "sign-in email")}, and ${
    left > 0
      ? `you can change ${left} more today.`
      : "today's limit for those is reached."
  }`;
  return (
    <Flash
      variant="attention"
      className="max-w-[640px]"
      action={<Button onClick={onChooseAnother}>Choose another file</Button>}
    >
      <p>
        {nothingUpdated ? (
          <>
            <strong>Nothing was updated.</strong> {what}
          </>
        ) : (
          <strong>{what}</strong>
        )}
      </p>
      <p>
        {left > 0
          ? `Leave up to ${left} of them in the file, then choose it again. Do the rest tomorrow.`
          : "Take them out of the file, then choose it again. Do those tomorrow."}
      </p>
    </Flash>
  );
}

export function UpdateFlow({
  canDownload,
  canChangeZone,
}: {
  canDownload: boolean;
  /** They can open the chapter setting for the time zone. */
  canChangeZone: boolean;
}) {
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [fileError, setFileError] = useState<string>();
  const [sheet, setSheet] = useState<Sent | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  useInvitationsFrom(checked?.invitationsFrom != null, (invitationsFrom) =>
    setChecked((c) => c && { ...c, invitationsFrom }),
  );
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<"changes" | "skipped">("changes");
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  /** Update was pressed, and more had been changed today since the check. */
  const [nothingUpdated, setNothingUpdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [step, go] = useSteps("/members/update", (n) =>
    n === 3 ? !!done : n === 2 && !!sheet && !!checked,
  );

  function remove() {
    setFile(null);
    setSheet(null);
    setFileError(undefined);
    setChecked(null);
    setDone(null);
  }

  // Its own steps aren't leaving: they share one address.
  const leaving = useAskBeforeLeaving({
    changed: sheet !== null,
    saving,
    onLeave: remove,
  });

  async function choose(chosen: File) {
    remove();
    const read = await readFile(chosen, MAX_ROWS);
    if ("error" in read) {
      setFileError(read.error);
      return;
    }
    setFile({
      name: chosen.name,
      detail: `CSV · ${count(read.sheet.records.length, "person", "people")}`,
    });
    const columns = read.sheet.columns.map((c) => c.name);
    if (!columns.some((c) => ID_HEADINGS.includes(c.trim().toLowerCase()))) {
      setFileError(NO_ID);
      return;
    }
    setSheet({ columns, rows: read.sheet.records });
  }

  async function toChanges() {
    if (!sheet || checking) return;
    setChecking(true);
    try {
      const result = await within15s(check(sheet), { read: true });
      if (!result.ok) {
        if (result.error !== "invalid-input") throw new Error(result.error);
        setFileError(Object.values(result.fieldErrors).flat()[0]);
        return;
      }
      setChecked({ ...result.data, updateId: crypto.randomUUID() });
      setNothingUpdated(false);
      setTab("changes");
      go(2);
    } catch (error) {
      toast.error(failedText(error, "Couldn't check the file."));
    } finally {
      setChecking(false);
    }
  }

  const members = checked?.members ?? [];
  const held = checked?.invitationsFrom ?? null;
  const skippedRows = byRow(checked?.skipped ?? []).length;
  const details = members.flatMap((m) => m.details);
  const invitations = details.filter((d) => d.effect).length;
  const linked = members.filter((m) => m.details.some((d) => d.signsInWith));
  const update = `Update ${count(members.length, "member")}`;
  const signIns = checked?.signInEmails;
  const tooMany = signIns && signIns.changes > signIns.left ? signIns : null;
  function chooseAnother() {
    remove();
    window.history.back();
  }
  const setsOff = [
    invitations > 0 &&
      `${count(invitations, "invitation")} ${invitations === 1 ? "goes" : "go"} out${held ? ` on ${heldDay(held)}` : ""}`,
    linked.length > 0 &&
      `${count(linked.length, "member gets", "members get")} a link to confirm a new sign-in email`,
  ].filter(Boolean);

  const { withCheck, question } = useAddressCheck();

  async function save() {
    if (!sheet || !checked || saving) return;
    setSaving(true);
    setRefused(null);
    try {
      const result = await withCheck((addressesChecked) =>
        within15s(
          runUpdate({ id: checked.updateId, ...sheet }, addressesChecked),
        ),
      );
      if (!result) return;
      if (dayLimitOf(result)) {
        // How many are left now, for the flash that takes the dialog's place.
        const again = await within15s(check(sheet), { read: true });
        if (!again.ok) throw new Error(again.error);
        setChecked({ ...again.data, updateId: checked.updateId });
        setNothingUpdated(true);
        setConfirming(false);
        return;
      }
      if (!result.ok) {
        const why = refusalOf(result);
        if (!why) throw new Error(result.error);
        setRefused(why);
        return;
      }
      // Nothing left to change: an earlier try that timed out had saved it.
      setDone(
        result.data.updated > 0
          ? result.data
          : {
              updated: members.length,
              invitations,
              links: linked.length,
              invitationsOn: result.data.invitationsOn,
              email: result.data.email,
            },
      );
      setConfirming(false);
      // Nothing of the file stays once it's used.
      setFile(null);
      setSheet(null);
      go(3);
    } catch (error) {
      toast.error(failedText(error, "Couldn't update the members."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page title={TITLE[step - 1]!} width="list" titleInContent>
      {question}
      {leaving.question}
      <div className={cn("max-w-[640px]", step === 2 && "max-w-none")}>
        <div className="max-w-[640px]">
          <ImportNeedsJavaScript />
          <StepIndicator step={step} steps={3} className="mt-4 mb-3" />
        </div>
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
                setFileError((error) => error ?? "Choose a CSV file.");
                return;
              }
              void toChanges();
            }}
          >
            <p>
              Start from the member list: download it, change what needs fixing,
              then choose it here.
            </p>
            {canDownload && (
              <div className="mt-3">
                <DownloadCsvButton
                  label="Download member list"
                  className={wrapsLabel}
                  download={() => downloadList({})}
                />
              </div>
            )}
            <div className="mt-4">
              <FileUploadField
                id="update-file"
                label="Choose a file"
                hint="Don't change the App ID column. It matches each row to a member."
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
              disabled={!!file && !sheet}
              cancelLabel="Cancel"
              quiet
              onCancel={() => leaving.go("/members/manage")}
            />
          </form>
        )}

        {step === 2 && checked && (
          <div className="mt-4">
            {tooMany ? (
              <TooManyToday
                {...tooMany}
                nothingUpdated={nothingUpdated}
                onChooseAnother={chooseAnother}
              />
            ) : (
              <p className="text-fg-muted">
                Nothing is saved until you update, and the app doesn&apos;t keep
                the file.
              </p>
            )}
            <p className="mt-3">
              <strong>{members.length}</strong>{" "}
              {members.length === 1 ? "member changes" : "members change"}
              {skippedRows > 0 && (
                <span className="font-semibold text-danger-fg">
                  {" "}
                  · {count(skippedRows, "row")} skipped
                </span>
              )}
            </p>
            <p className={cn("text-fg-muted", TYPE.small)}>
              {count(checked.unchanged, "row matches", "rows match")} what the
              app has.
            </p>
            {invitations > 0 && held && (
              <InvitationsGoOut
                held={held}
                canChangeZone={canChangeZone}
                before="update"
              />
            )}
            <UnderlineTabs
              label="Rows"
              tabs={[
                { value: "changes", label: "Changes", count: members.length },
                {
                  value: "skipped",
                  label: "Skipped",
                  count: skippedRows,
                },
              ]}
              value={tab}
              onChange={setTab}
              className="mt-2 border-b border-border-default max-md:-mx-4 max-md:px-4"
            />
            {tab === "skipped" ? (
              <Skipped skipped={checked.skipped} leftOut={checked.leftOut} />
            ) : members.length > 0 ? (
              <Changes members={members} held={held} />
            ) : (
              <div className="mt-4 flex max-w-[640px] flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
                <p className={TYPE.sectionTitle}>Nothing to change</p>
                <p className="text-fg-muted">
                  Every row matches what the app has.
                </p>
                <Button onClick={chooseAnother}>Choose another file</Button>
              </div>
            )}
            {members.length > 0 && (
              <form
                className="max-w-[640px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  setRefused(null);
                  setConfirming(true);
                }}
              >
                <FormButtons
                  submit={update}
                  disabled={tooMany !== null}
                  busy={false}
                  busyLabel="Updating…"
                  cancelLabel="Back"
                  onCancel={() => window.history.back()}
                />
              </form>
            )}
            <Dialog
              open={confirming}
              onOpenChange={(next) => !saving && setConfirming(next)}
            >
              <DialogContent
                title={`${update}?`}
                description={`The app changes ${count(details.length, "detail")}.${setsOff.length ? ` ${setsOff.join(", and ")}.` : ""}`}
                footer={
                  <>
                    <DialogClose asChild>
                      <Button disabled={saving}>Cancel</Button>
                    </DialogClose>
                    <Button variant="primary" busy={saving} onClick={save}>
                      {saving ? "Updating…" : update}
                    </Button>
                  </>
                }
              >
                {refused && <RefusalFlash>{refused}</RefusalFlash>}
              </DialogContent>
            </Dialog>
          </div>
        )}

        {step === 3 && done && (
          <div className="mt-4 flex max-w-[640px] flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
            <Users aria-hidden className="size-6 text-fg-muted" />
            <p className={TYPE.sectionTitle}>
              {count(done.updated, "member")} updated
            </p>
            {(done.invitations > 0 || done.links > 0) && (
              <p className="text-fg-muted">
                {updateSent({
                  invitations: done.invitations,
                  linked: linked.map((m) => m.name),
                  held: done.invitationsOn ? held : null,
                  email: done.email,
                })}
              </p>
            )}
            <Link href="/members/manage" className={buttonClass("default")}>
              Back to Membership
            </Link>
          </div>
        )}
      </div>
    </Page>
  );
}
