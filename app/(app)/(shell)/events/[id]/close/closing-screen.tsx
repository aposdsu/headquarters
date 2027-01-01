"use client";

import { Check, Clock, Ellipsis } from "lucide-react";
import Link from "next/link";
import { Dialog as RadixDialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FullSizeImage } from "@/components/full-size-image";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, wrapsLabel } from "@/components/ui/button";
import { ActionBar, useInPanel } from "@/components/ui/details-panel";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Counter } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import {
  amountWords,
  creditWords,
  extraLine,
  type CreditFor,
} from "@/lib/closing-words";
import { SavedRows } from "@/lib/saved-rows";
import { readAmount } from "@/lib/targets";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn, within15s } from "@/lib/utils";
import type {
  CloseState,
  ClosingCredit,
  ClosingRequirement,
  Decision,
} from "@/server/closing";
import { Page } from "../../../../_shell/page-frame";
import { approve, close, decide } from "./actions";
import {
  ATTENDANCE_BOX,
  AttendanceHead,
  ROWS_ONLY,
  TABLE_ONLY,
} from "./attendance-head";
import { ReopenEvent } from "./reopen-event";

// The Close event page: one list of everyone signed up or checked in, each
// approved, rejected or excused (saved as the closer goes), with their
// credit changed where it should differ, then Close event. A close waiting
// for a second approval shows here read-only, with Approve for whoever can
// give it.

export type Row = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** False once their account is deleted: the name stays, as plain text. */
  hasProfile: boolean;
  happened: string;
  checkedIn: boolean;
  checkInPhotoUrl: string | null;
  decision: Decision | null;
  amounts: Record<string, number> | null;
  drove: boolean;
  offeredToDrive: boolean;
  chairCredit: CreditFor[];
};

export type ClosingData = {
  eventId: string;
  title: string;
  state: CloseState;
  /** "Sat, Mar 20 · Credit: Service 3h, Fellowship 1". */
  dateLine: string;
  /** "Closed Sat, Mar 13 by Priya Raman", and who approved it. */
  closedLine: string | null;
  closedBy: { name: string; day: string } | null;
  /** Members with credit from the close, for reopening's warning. */
  credited: number;
  /** Whether closing now waits for a second approval. */
  needsApproval: boolean;
  canClose: boolean;
  canApprove: boolean;
  credits: ClosingCredit[];
  mainRequirementId: string | null;
  requirements: ClosingRequirement[];
  rows: Row[];
};

const DECISION_OPTIONS = [
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "excused", label: "Excused" },
] as const;

const DECISION_WORDS = {
  approved: "Approved",
  rejected: "Rejected",
  excused: "Excused",
} satisfies Record<Decision, string>;

/** Someone and the part of them that changes. */
type Change = {
  row: Row;
  decision?: Decision;
  /** Only the credits that change. */
  amounts?: Record<string, number>;
  drove?: boolean;
};

/** Checked in with no decision yet: who "Approve everyone" is for. */
const canApproveTogether = (row: Row) => row.checkedIn && !row.decision;

const ATTENDANCE_TITLE = "attendance-title";

type Result =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** The refusal's own words, or a generic failure. */
function failed(result: Result | null, fallback: string) {
  toast.error(
    (result && !result.ok && result.fieldErrors?.[""]?.[0]) || fallback,
  );
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function ClosingScreen({ data }: { data: ClosingData }) {
  const [rows, setRows] = useState(data.rows);
  const [book] = useState(() => new SavedRows(data.rows));
  const [changing, setChanging] = useState<Row | null>(null);
  const [asking, setAsking] = useState<"close" | "approve" | null>(null);
  const [busy, setBusy] = useState<"close" | "approve" | null>(null);
  // The header's copy of the main action and status is desktop's; phones
  // and tablets have the bar, so the header leaves their page entirely.
  const desktop = useMedia(DESKTOP);
  // Beside the closing queue, it's arranged as on phones.
  const inPanel = useInPanel();
  const editable = data.state === "open" && data.canClose;
  const attending = data.credits.filter((c) => c.kind === "attending");
  const driving = data.credits.filter((c) => c.kind === "driving");
  const undecided = rows.filter((r) => !r.decision).length;
  const count = (d: Decision) => rows.filter((r) => r.decision === d).length;

  /**
   * Saves changes to people, showing them at once and going back to what was
   * last saved if it fails. Only the part that changed is sent, so another
   * officer's change to a different part stays. With `keepNewer`, for a change
   * that isn't a new decision, one someone else has made since the page showed
   * these stays too, and shows here. Returns whether it saved, and for whom
   * another decision stood.
   */
  async function save(changes: Change[], keepNewer = false) {
    const sent = changes.map(({ row, decision, amounts, drove }) => ({
      ...row,
      // A tick or a credit change before any decision approves them, on the
      // page as on the server.
      decision: decision ?? row.decision ?? ("approved" as const),
      amounts: amounts ? { ...row.amounts, ...amounts } : row.amounts,
      drove: drove ?? row.drove,
    }));
    setRows((all) => book.show(all, sent));
    let result: Awaited<ReturnType<typeof decide>> | null = null;
    try {
      result = await within15s(
        decide({
          eventId: data.eventId,
          credits: data.credits.map(({ key, requirementId, amount }) => ({
            key,
            requirementId,
            amount,
          })),
          decisions: changes.map(({ row, ...part }) => ({
            memberId: row.memberId,
            ...part,
            ...(keepNewer && { seen: row.decision }),
          })),
        }),
      );
    } catch {
      // A dropped or slow request: trying again is safe.
    }
    if (result?.ok) {
      const now = new Map(
        result.data.decisions.map(({ memberId, ...d }) => [memberId, d]),
      );
      const none = { decision: null, amounts: null };
      const confirmed = data.rows.map((r) => ({
        ...r,
        ...(now.get(r.memberId) ?? { ...none, drove: r.offeredToDrive }),
      }));
      setRows(book.settle(sent, confirmed));
      const kept = new Map(
        result.data.kept.map((k) => [k.memberId, k.standing]),
      );
      return { ok: true as const, kept };
    }
    setRows(book.settle(sent));
    failed(
      result,
      changes.length === 1
        ? `Couldn't save the decision for ${changes[0].row.name}. Check your connection and try again.`
        : "Couldn't approve the people who checked in. Check your connection and try again.",
    );
    return { ok: false as const };
  }

  async function act(
    which: "close" | "approve",
    action: (input: { eventId: string }) => Promise<Result>,
    done: string,
    fallback: string,
  ) {
    if (busy) return;
    setBusy(which);
    let result: Result | null = null;
    try {
      result = await within15s(action({ eventId: data.eventId }));
    } catch {
      // A dropped or slow request: the page says where it stands on reload.
    }
    setBusy(null);
    setAsking(null);
    if (result?.ok) toast.success(done);
    else failed(result, fallback);
  }

  const approveEveryone = () => {
    // The button goes as it's pressed, so the focus moves to the list.
    document.getElementById(ATTENDANCE_TITLE)?.focus({ preventScroll: true });
    const approving = rows.filter(canApproveTogether);
    void save(
      approving.map((row) => ({ row, decision: "approved" })),
      true,
    );
  };

  const closeButton = (bar: boolean) => (
    <Button
      variant="primary"
      size={bar ? "bar" : "control"}
      onClick={() => setAsking("close")}
      busy={busy === "close"}
      className={bar ? (inPanel ? "flex-1" : "flex-1 md:flex-none") : undefined}
    >
      Close event
    </Button>
  );
  const approveButtons = (bar: boolean) => (
    <>
      {data.canClose && (
        <ReopenEvent
          eventId={data.eventId}
          closed={false}
          credited={data.credited}
          sendBack
          size={bar ? "bar" : "control"}
        />
      )}
      <Button
        variant="primary"
        size={bar ? "bar" : "control"}
        onClick={() => setAsking("approve")}
        busy={busy === "approve"}
        className={bar ? "flex-1" : undefined}
      >
        {busy === "approve" ? "Approving…" : "Approve"}
      </Button>
    </>
  );
  const waitingLine = (
    <span className="flex items-center gap-2 font-semibold">
      <Clock aria-hidden className="size-4 text-attention-fg" />
      Waiting for approval
    </span>
  );

  // Where the page's main action sits: right of the title on desktop, the
  // sticky bar on phones and tablets.
  let header: ReactNode = null;
  let bar: ReactNode = null;
  if (data.state === "open" && editable) {
    const left = undecided > 0 ? `${undecided} undecided.` : null;
    header = (
      <div className="flex flex-col items-end gap-1">
        {closeButton(false)}
        {left && (
          <span className={cn("text-fg-muted", TYPE.small)}>{left}</span>
        )}
      </div>
    );
    bar = closeButton(true);
  } else if (data.state === "waiting" && data.canApprove) {
    header = <div className="flex gap-2">{approveButtons(false)}</div>;
    bar = approveButtons(true);
  } else if (data.state === "waiting") {
    header = (
      <div className="flex max-w-[360px] flex-col items-end gap-1 text-right">
        {waitingLine}
        {data.closedBy && (
          <span className={cn("text-fg-muted", TYPE.small)}>
            {`Closed ${data.closedBy.day} by ${data.closedBy.name}. The organiser or anyone else who can close events approves it.`}
          </span>
        )}
      </div>
    );
    bar = waitingLine;
  } else if (data.state === "closed") {
    header = (
      <div className="flex flex-col items-end gap-1 text-right">
        <StatusLabel variant="done">Closed</StatusLabel>
        {data.closedLine && (
          <span className={cn("text-fg-muted", TYPE.small)}>
            {data.closedLine}
          </span>
        )}
      </div>
    );
    bar = (
      <span className="flex min-w-0 items-center gap-2">
        <StatusLabel variant="done">Closed</StatusLabel>
        {data.closedLine && (
          <span className={cn("truncate text-fg-muted", TYPE.small)}>
            {data.closedLine}
          </span>
        )}
      </span>
    );
  }
  // Reopening takes credit back, so it never takes the main place: a
  // danger button under the list, except for an approver, whose Reopen…
  // sits beside Approve since nothing has been given yet.
  const reopenBelow =
    data.canClose && data.state !== "open" && !data.canApprove;

  const body = (
    <>
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          This page needs JavaScript. Turn it on in your browser.
        </p>
      </noscript>
      <div className="flex flex-col gap-6">
        {data.state === "waiting" && data.canApprove && data.closedBy && (
          <Flash variant="info">
            <span className="block">
              <strong className="font-semibold">{data.closedBy.name}</strong>{" "}
              closed this event on {data.closedBy.day}.
            </span>
            <span className="block">
              Members get their hours and credit when you approve.
            </span>
          </Flash>
        )}
        <Attendance
          rows={rows}
          editable={editable}
          undecided={undecided}
          attending={attending}
          driving={driving}
          data={data}
          onDecide={(row, decision) => void save([{ row, decision }])}
          onDrove={(row, drove) => void save([{ row, drove }], true)}
          onChangeCredit={setChanging}
          onApproveEveryone={approveEveryone}
        />
        {reopenBelow && (
          <div>
            <ReopenEvent
              eventId={data.eventId}
              closed={data.state === "closed"}
              credited={data.credited}
            />
          </div>
        )}
      </div>
      {bar && (
        <>
          {!inPanel && <div aria-hidden className="h-17.25 lg:hidden" />}
          <ActionBar className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:hidden">
            {bar}
          </ActionBar>
        </>
      )}
      {changing && (
        <ChangeCredit
          row={changing}
          title={data.title}
          attending={attending}
          requirements={data.requirements}
          onClose={() => setChanging(null)}
          onSave={async (amounts) => {
            const shown = amountsByKey(changing, attending);
            const changed = Object.entries(amounts).filter(
              ([key, amount]) => amount !== shown[key],
            );
            const outcome = await save(
              [{ row: changing, amounts: Object.fromEntries(changed) }],
              true,
            );
            if (!outcome.ok) return;
            setChanging(null);
            if (!outcome.kept.size) {
              toast.success("Credit changed.");
              return;
            }
            const standing = outcome.kept.get(changing.memberId);
            toast.error(
              standing
                ? `${standing.by ?? "Someone"} marked ${changing.name} ${DECISION_WORDS[standing.decision]}, so their credit wasn't changed. Reload the page to see the latest.`
                : `Credit not changed. Decide on ${changing.name} first.`,
            );
          }}
        />
      )}
      <Dialog
        open={asking === "close"}
        onOpenChange={(open) => !open && setAsking(null)}
      >
        <DialogContent
          title="Close this event?"
          description={
            data.needsApproval
              ? "Members get their hours and credit once the organiser, or someone else who can close events, approves it."
              : "Everyone approved gets their hours and credit now."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={busy === "close"}
                onClick={() =>
                  void act(
                    "close",
                    close,
                    data.needsApproval
                      ? "Closed. It's waiting for approval."
                      : "Closed.",
                    "Couldn't close the event. Check your connection and try again.",
                  )
                }
              >
                Close event
              </Button>
            </>
          }
        >
          <Affected
            lines={[
              `${count("approved")} approved, ${count("rejected")} rejected, ${count("excused")} excused`,
              ...(undecided > 0 ? [`${undecided} undecided.`] : []),
            ]}
          />
        </DialogContent>
      </Dialog>
      <Dialog
        open={asking === "approve"}
        onOpenChange={(open) => !open && setAsking(null)}
      >
        <DialogContent
          title="Approve this close?"
          description={`${plural(count("approved"), "member gets their", "members get their")} hours and credit, and ${count("approved") === 1 ? "is" : "are"} told. ${count("rejected")} rejected and ${count("excused")} excused are told too.`}
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={busy === "approve"}
                onClick={() =>
                  void act(
                    "approve",
                    approve,
                    "Approved. Members have their credit.",
                    "Couldn't approve the event. Check your connection and try again.",
                  )
                }
              >
                Approve
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
  // In the details panel: its title is "Close event", so the line under it
  // names the event.
  if (inPanel) {
    return (
      <>
        <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
          {data.state !== "open" && (
            <span className="mb-1 block">
              {data.state === "waiting" ? (
                <StatusLabel variant="attention">
                  Waiting for approval
                </StatusLabel>
              ) : (
                <StatusLabel variant="done">Closed</StatusLabel>
              )}
            </span>
          )}
          <strong className="font-semibold text-fg-default">
            {data.title}
          </strong>
          {" · "}
          {data.dateLine}
        </p>
        {body}
      </>
    );
  }
  return (
    <Page
      title="Close event"
      width="full"
      backLabel={data.title}
      actions={
        desktop && header && <div className="hidden lg:block">{header}</div>
      }
      sub={
        <>
          {data.state !== "open" && (
            <span className="mb-1 block">
              {data.state === "waiting" ? (
                <StatusLabel variant="attention">
                  Waiting for approval
                </StatusLabel>
              ) : (
                <StatusLabel variant="done">Closed</StatusLabel>
              )}
            </span>
          )}
          {data.dateLine}
        </>
      }
    >
      {body}
    </Page>
  );
}

/** The photo someone checked in with: a small one that opens it full size. */
function CheckInPhoto({ row, className }: { row: Row; className?: string }) {
  if (!row.checkInPhotoUrl) return null;
  const label = `View ${row.name}'s check-in photo`;
  return (
    <RadixDialog.Root>
      <RadixDialog.Trigger
        aria-label={label}
        className={cn(
          "block size-10 shrink-0 overflow-hidden rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted",
          className,
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage link */}
        <img
          src={row.checkInPhotoUrl}
          alt=""
          className="size-full object-cover"
        />
      </RadixDialog.Trigger>
      <FullSizeImage url={row.checkInPhotoUrl} description={label} />
    </RadixDialog.Root>
  );
}

/** The confirmation's box of what it affects. */
function Affected({ lines }: { lines: string[] }) {
  return (
    <ul className="overflow-hidden rounded-md border border-border-default">
      {lines.map((line) => (
        <li
          key={line}
          className="border-t border-border-muted px-4 py-2 first:border-0"
        >
          {line}
        </li>
      ))}
    </ul>
  );
}

/** A person's attending amounts by credit, as the page shows them. */
const amountsByKey = (row: Row, attending: ClosingCredit[]) =>
  Object.fromEntries(
    attending.map((c) => [c.key, row.amounts?.[c.key] ?? c.amount]),
  );

/** A person's attending amounts: the closer's own where they changed them. */
function amountsFor(row: Row, attending: ClosingCredit[]): CreditFor[] {
  return attending.map((c) => ({
    requirementId: c.requirementId,
    amount: row.amounts?.[c.key] ?? c.amount,
  }));
}

function Attendance({
  rows,
  editable,
  undecided,
  attending,
  driving,
  data,
  onDecide,
  onDrove,
  onChangeCredit,
  onApproveEveryone,
}: {
  rows: Row[];
  editable: boolean;
  undecided: number;
  attending: ClosingCredit[];
  driving: ClosingCredit[];
  data: ClosingData;
  onDecide: (row: Row, decision: Decision) => void;
  onDrove: (row: Row, drove: boolean) => void;
  onChangeCredit: (row: Row) => void;
  onApproveEveryone: () => void;
}) {
  const inPanel = useInPanel();
  const anyToApprove = rows.some(canApproveTogether);
  const approveAll = (className: string, size: "control" | "small") =>
    editable &&
    anyToApprove && (
      <Button size={size} onClick={onApproveEveryone} className={className}>
        <Check aria-hidden />
        Approve everyone who checked in
      </Button>
    );

  /** What changed and what's extra, under the person's name. */
  const lines = (row: Row) => {
    const changed =
      row.amounts &&
      attending.some((c) => row.amounts?.[c.key] !== undefined) &&
      creditWords(
        attending
          .filter(
            (c) =>
              row.amounts?.[c.key] !== undefined &&
              row.amounts[c.key] !== c.amount,
          )
          .map((c) => ({
            requirementId: c.requirementId,
            amount: row.amounts![c.key]!,
          })),
        data.requirements,
      );
    const chair = extraLine(
      "Chair",
      row.chairCredit,
      data.mainRequirementId,
      data.requirements,
    );
    const drove = extraLine(
      "Drove",
      driving.map((c) => ({
        requirementId: c.requirementId,
        amount: row.amounts?.[c.key] ?? c.amount,
      })),
      data.mainRequirementId,
      data.requirements,
    );
    // The Drove tick shows for everyone who offered to drive or was ticked.
    const drives = drove && (row.offeredToDrive || row.drove);
    return (
      <>
        {changed && (
          <span className={cn("block text-attention-fg", TYPE.small)}>
            Credit changed: {changed}
          </span>
        )}
        {chair && (
          <span className={cn("block text-fg-muted", TYPE.small)}>{chair}</span>
        )}
        {drives &&
          (editable ? (
            // Placeholder: the design doesn't say how the closer unticks
            // someone who offered to drive but didn't.
            <CheckboxRow
              checked={row.drove}
              onCheckedChange={(on) => onDrove(row, on)}
              className={cn("w-fit text-fg-muted", TYPE.small)}
            >
              {drove}
            </CheckboxRow>
          ) : (
            row.drove && (
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {drove}
              </span>
            )
          ))}
      </>
    );
  };

  const decision = (row: Row) => (
    <SegmentedControl
      label={`Decision for ${row.name}`}
      value={row.decision ?? ""}
      options={DECISION_OPTIONS}
      onChange={(d) => onDecide(row, d)}
      disabled={!editable}
      fill
    />
  );
  const more = (row: Row) => {
    const changes = editable && attending.length > 0;
    // A deleted account has no profile to view.
    if (!changes && !row.hasProfile) return null;
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="invisible" size="icon" aria-label="More actions">
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {changes && (
            <DropdownMenuItem onSelect={() => onChangeCredit(row)}>
              Change credit…
            </DropdownMenuItem>
          )}
          {row.hasProfile && (
            <DropdownMenuItem asChild>
              <Link href={`/members/${row.memberId}`}>View profile</Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <section className={ATTENDANCE_BOX}>
      <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 id={ATTENDANCE_TITLE} tabIndex={-1} className={TYPE.sectionTitle}>
          Attendance
        </h2>
        <Counter>{rows.length}</Counter>
        {editable && undecided > 0 && (
          // On desktop the line under Close event says it.
          <span
            className={cn(
              inPanel ? "text-fg-muted" : "text-fg-muted lg:hidden",
              TYPE.small,
            )}
          >
            {undecided} to decide
          </span>
        )}
        <span className={inPanel ? "hidden" : "ml-auto hidden md:flex"}>
          {approveAll(
            cn(wrapsLabel, "hidden md:inline-flex lg:hidden"),
            "control",
          )}
          {approveAll("hidden lg:inline-flex", "small")}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-fg-muted">No sign-ups or check-ins.</p>
      ) : (
        <>
          {/* One row from a tablet up, while the name and the choices both fit
              in it. Larger text gets the phone's arrangement. */}
          <ul className={ROWS_ONLY}>
            {editable && anyToApprove && (
              <li
                className={cn(
                  "border-b border-border-muted px-4 py-3",
                  !inPanel && "md:hidden",
                )}
              >
                {approveAll(cn(wrapsLabel, "w-full"), "control")}
              </li>
            )}
            {rows.map((row) => (
              // A phone or tablet draws a row only once it's near the screen,
              // so a long list opens sooner. It's still read out and printed.
              // Find on page misses the ones not drawn yet in Safari 18 up to 26.
              <li
                key={row.memberId}
                className="flex flex-col gap-2 border-b border-border-muted px-4 py-3 [contain-intrinsic-size:auto_5.25rem] [content-visibility:auto] last:border-b-0 md:min-h-16 md:@min-[36rem]:flex-row md:@min-[36rem]:flex-wrap md:@min-[36rem]:items-center md:@min-[36rem]:gap-3 md:@min-[36rem]:[contain-intrinsic-size:auto_2.625rem] lg:@min-[36rem]:[contain-intrinsic-size:auto_2.4375rem] print:[content-visibility:visible]"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3 md:@min-[36rem]:min-w-44">
                  <MemberAvatar
                    initials={row.initials}
                    size={32}
                    photoUrl={row.photoUrl}
                  />
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block font-semibold">{row.name}</span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {row.happened}
                    </span>
                    <CheckInPhoto row={row} className="mt-1" />
                    {lines(row)}
                  </div>
                  <span className="md:@min-[36rem]:hidden">{more(row)}</span>
                </div>
                <div className="w-full md:@min-[36rem]:w-[18.75rem] md:@min-[36rem]:shrink-0">
                  {decision(row)}
                </div>
                <span className="hidden md:@min-[36rem]:block">
                  {more(row)}
                </span>
              </li>
            ))}
          </ul>
          <table className={TABLE_ONLY}>
            <AttendanceHead />
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.memberId}
                  className="border-t border-border-muted align-middle"
                >
                  <td className="px-4 py-2">
                    <div className="flex items-start gap-3">
                      <MemberAvatar
                        initials={row.initials}
                        size={32}
                        photoUrl={row.photoUrl}
                      />
                      <div className="min-w-28 wrap-anywhere">
                        <span className="block font-semibold">{row.name}</span>
                        {lines(row)}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-fg-muted">
                    <span className="flex items-center gap-2">
                      <span className="min-w-24 wrap-anywhere">
                        {row.happened}
                      </span>
                      <CheckInPhoto row={row} />
                    </span>
                  </td>
                  <td className="px-4 py-2 tabular-nums">
                    <div className="min-w-24 wrap-anywhere">
                      {creditWords(
                        amountsFor(row, attending),
                        data.requirements,
                      ) || "–"}
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    <div className="w-[18.75rem]">{decision(row)}</div>
                  </td>
                  <td className="px-2 py-2">{more(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/** The Change credit sheet: one field per requirement the event gives. */
function ChangeCredit({
  row,
  title,
  attending,
  requirements,
  onClose,
  onSave,
}: {
  row: Row;
  title: string;
  attending: ClosingCredit[];
  requirements: ClosingRequirement[];
  onClose: () => void;
  onSave: (amounts: Record<string, number>) => Promise<void>;
}) {
  const reqOf = (c: ClosingCredit) =>
    requirements.find((r) => r.id === c.requirementId);
  const typedOf = (c: ClosingCredit) => {
    const req = reqOf(c);
    const amount = row.amounts?.[c.key] ?? c.amount;
    // Hours are typed as hours ("2" or "1:30") beside the "hours" suffix.
    if (req?.kind !== "hours") return String(amount);
    const minutes = amount % 60;
    return minutes
      ? `${Math.floor(amount / 60)}:${String(minutes).padStart(2, "0")}`
      : String(amount / 60);
  };
  const [typed, setTyped] = useState(
    Object.fromEntries(attending.map((c) => [c.key, typedOf(c)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const amounts: Record<string, number> = {};
    const found: Record<string, string> = {};
    for (const c of attending) {
      const req = reqOf(c);
      if (!req) continue;
      const read = readAmount(
        req.kind === "counter" ? "count" : req.kind,
        typed[c.key] ?? "",
      );
      if (typeof read === "number") amounts[c.key] = read;
      else found[c.key] = read.error;
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    await onSave(amounts);
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Change credit"
        description={`For ${row.name} at ${title}.`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              type="submit"
              form="change-credit"
              busy={saving}
            >
              Save credit
            </Button>
          </>
        }
      >
        <form
          id="change-credit"
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4"
        >
          {attending.map((c) => {
            const req = reqOf(c);
            if (!req) return null;
            const read = readAmount(
              req.kind === "counter" ? "count" : req.kind,
              typed[c.key] ?? "",
            );
            const changed = typeof read === "number" && read !== c.amount;
            const unit =
              req.kind === "hours"
                ? "hours"
                : req.kind === "percentage"
                  ? "events"
                  : "";
            return (
              <Field
                key={c.key}
                id={`credit-${c.key}`}
                label={req.name}
                error={errors[c.key]}
                below={
                  changed
                    ? `The event gives ${req.name} ${amountWords(req.kind, c.amount)}.`
                    : undefined
                }
              >
                {(props) => (
                  <div className="relative w-full md:w-[200px]">
                    <input
                      {...props}
                      value={typed[c.key] ?? ""}
                      onChange={(e) =>
                        setTyped((t) => ({ ...t, [c.key]: e.target.value }))
                      }
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={20}
                      className={cn(fieldClass(errors[c.key]), unit && "pr-14")}
                    />
                    {unit && (
                      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-fg-muted">
                        {unit}
                      </span>
                    )}
                  </div>
                )}
              </Field>
            );
          })}
        </form>
      </DialogContent>
    </Dialog>
  );
}
