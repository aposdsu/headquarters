"use client";

import { Ellipsis, Plus } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DurationField } from "@/components/duration-field";
import { PickOne, type PickableMember } from "@/components/member-picker";
import { RequirementLabel } from "@/components/requirement-label";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { useTotalsChoice } from "./totals-choice";
import { SearchField } from "@/components/ui/search-field";
import { parseDuration } from "@/lib/duration";
import { saidKeptFirst } from "@/lib/kept-first";
import type { RequirementColor } from "@/lib/requirement-colors";
import { cn, within15s, couldnt } from "@/lib/utils";
import type { Kind } from "@/server/requirements";
import { addCreditByHand, removeCredit } from "../actions";
import { capFigure } from "../figures";
import { Box, MutedRow } from "../../groups/parts";

// One requirement's Credit tab, "Add credit" and "Delete credit…". Every rule
// (who may, hand entry, the cap) is the server's; the cap warning here only
// says ahead of time what the server will count.

export type CreditRequirement = {
  id: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
  cap: number | null;
  parts: { id: string; name: string }[];
};

export type ShownCredit = {
  id: string;
  memberId: string;
  memberName: string;
  memberInitials: string;
  memberPhotoUrl: string | null;
  amount: number;
  counted: number;
  fromEvent: boolean;
  /** Null for hand credit, or an event the viewer can't see. */
  event: { id: string; title: string } | null;
  partName: string | null;
  addedBy: string | null;
  note: string | null;
  /** "Mar 15", in the chapter's time zone. */
  date: string;
};

const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
const COUNT_ERROR = "Enter a whole number, like 6.";

/** How much of `amount` counts with `handSoFar` already added, after the cap. */
function countsOf(amount: number, handSoFar: number, cap: number | null) {
  return cap === null ? amount : Math.min(amount, Math.max(0, cap - handSoFar));
}

function readAmount(kind: Kind, typed: string): number | null {
  const t = typed.trim();
  if (kind === "hours") return parseDuration(t) || null;
  return /^\d+$/.test(t) && Number(t) > 0 ? Number(t) : null;
}

/**
 * The green "Add credit" button and its dialog. With `only`, it's for the one
 * member in `members`, as on their own page.
 */
export function AddCredit({
  requirement: r,
  members,
  handSoFar,
  meId,
  only = false,
}: {
  requirement: CreditRequirement;
  members: PickableMember[];
  /** Hand credit each member already has here this term. */
  handSoFar: Record<string, number>;
  meId: string;
  only?: boolean;
}) {
  const fixed = only ? members[0] : undefined;
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [memberId, setMemberId] = useState<string | null>(null);
  const [partId, setPartId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const fig = (n: number) => capFigure(r.kind, n);

  function start() {
    // A new id each time it opens, so a double submit adds one credit.
    setKey(crypto.randomUUID());
    setMemberId(fixed?.id ?? null);
    setPartId("");
    setAmount("");
    setNote("");
    setErrors({});
    setOpen(true);
  }

  const member = members.find((m) => m.id === memberId);
  const value = readAmount(r.kind, amount);
  const already = memberId ? (handSoFar[memberId] ?? 0) : 0;
  const counts = value === null ? null : countsOf(value, already, r.cap);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = {
      member: memberId ? undefined : "Choose a member.",
      part: r.parts.length > 0 && !partId ? "Choose a part." : undefined,
      amount:
        value === null
          ? r.kind === "hours"
            ? HOURS_ERROR
            : COUNT_ERROR
          : undefined,
      note: note.trim() ? undefined : "Add a note.",
    };
    setErrors(found);
    const first = (["member", "part", "amount", "note"] as const).find(
      (k) => found[k],
    );
    if (first) {
      document.getElementById(`credit-${first}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(
        addCreditByHand({
          id: key,
          requirementId: r.id,
          memberId,
          partId: partId || null,
          amount: amount.trim(),
          note: note.trim(),
        }),
      );
      if (result.ok) {
        const { entered, counted, memberName } = result.data;
        if (!saidKeptFirst(result)) {
          toast.success(
            counted < entered
              ? `Added ${fig(entered)} for ${memberName}. Only ${fig(counted)} counts, because of the ${fig(r.cap ?? 0)} cap.`
              : `Added ${fig(entered)} for ${memberName}.`,
          );
        }
        setOpen(false);
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({ amount: f.amount?.[0], note: f.note?.[0] });
        const why = f.requirementId?.[0] ?? f[""]?.[0];
        if (why) toast.error(`Couldn't add credit. ${why}`);
      } else if (result.error === "forbidden" && memberId === meId) {
        toast.error("Couldn't add credit. You can't add credit for yourself.");
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      toast.error(couldnt("add the credit", error));
    }
    setSaving(false);
  }

  return (
    <>
      {/* Green on tablet and desktop; on phones a default button that
          comes before Edit, since the Credit table is the page there. */}
      <Button
        variant="primary"
        onClick={start}
        className="max-md:order-first max-md:border-border-default max-md:bg-button-default max-md:text-button-default-fg max-md:hover:bg-control-hover max-md:[&_svg]:text-fg-muted"
      >
        <Plus aria-hidden />
        Add credit
      </Button>
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent
          title="Add credit"
          className="md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="add-credit"
                variant="primary"
                busy={saving}
              >
                {saving ? "Adding…" : "Add credit"}
              </Button>
            </>
          }
        >
          <form
            id="add-credit"
            onSubmit={save}
            noValidate
            className="flex flex-col gap-4"
          >
            {fixed ? (
              <div>
                <p className="font-semibold">Member</p>
                <p className="mt-2 flex items-center gap-2">
                  <MemberAvatar
                    initials={fixed.initials}
                    photoUrl={fixed.photoUrl ?? null}
                    size={24}
                  />
                  {fixed.name}
                </p>
              </div>
            ) : (
              <Field id="credit-member" label="Member" error={errors.member}>
                {(props) => (
                  <PickOne
                    id={props.id}
                    describedBy={props["aria-describedby"]}
                    items={members}
                    value={memberId}
                    onChange={(id) => {
                      setMemberId(id);
                      setErrors((e) => ({ ...e, member: undefined }));
                    }}
                    label="Search members"
                    title="Choose a member"
                    error={errors.member}
                    inDialog
                  />
                )}
              </Field>
            )}
            <div>
              <p className="font-semibold">Requirement</p>
              <RequirementLabel color={r.color} className="mt-2">
                {r.name}
              </RequirementLabel>
            </div>
            {r.parts.length > 0 && (
              <Field id="credit-part" label="Part" error={errors.part}>
                {(props) => (
                  <Select
                    {...props}
                    value={partId}
                    onChange={(id) => {
                      setPartId(id);
                      setErrors((e) => ({ ...e, part: undefined }));
                    }}
                    placeholder="Choose a part"
                    error={errors.part}
                    options={r.parts.map((p) => ({
                      value: p.id,
                      label: p.name,
                    }))}
                    className="md:w-[320px]"
                  />
                )}
              </Field>
            )}
            {r.kind === "hours" ? (
              <DurationField
                id="credit-amount"
                label="Amount"
                value={amount}
                onChange={setAmount}
                error={errors.amount}
              />
            ) : (
              <Field id="credit-amount" label="Amount" error={errors.amount}>
                {(props) => (
                  <input
                    {...props}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    maxLength={40}
                    inputMode="numeric"
                    autoComplete="off"
                    className={cn(fieldClass(errors.amount), "w-18")}
                  />
                )}
              </Field>
            )}
            <Field
              id="credit-note"
              label="Note"
              hint={`Say what it's for, like "Tutoring at Hoover High, Mar 12".`}
              error={errors.note}
            >
              {(props) => (
                <textarea
                  {...props}
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  // A field's set heights would leave it one line tall.
                  className={cn(
                    fieldClass(errors.note),
                    "h-auto py-1.5 md:h-auto lg:h-auto",
                  )}
                />
              )}
            </Field>
            {member && value !== null && counts !== null && counts < value && (
              <Flash variant="attention">
                <strong>Only {fig(counts)} of this counts.</strong>{" "}
                {member.name} has {fig(already)} of the {fig(r.cap ?? 0)} cap on
                outside credit.
              </Flash>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Who added a credit by hand, or only that it was once they're gone. */
const addedBy = (c: ShownCredit) =>
  c.addedBy ? `Added by ${c.addedBy}` : "Added by hand";

/** The rows of a requirement's credit, each hand one with its "…". */
function CreditTable({
  requirement: r,
  credits,
  canDelete,
  meId,
  onDelete,
  oneMember = false,
  folded = false,
}: {
  requirement: CreditRequirement;
  credits: ShownCredit[];
  /** Has "Add credit by hand", in the current term. */
  canDelete: boolean;
  meId: string;
  onDelete: (credit: ShownCredit) => void;
  /** Every row is one member's, so none names them. */
  oneMember?: boolean;
  /** Part and Note sit under From, for a table with less width. */
  folded?: boolean;
}) {
  const fig = (n: number) => capFigure(r.kind, n);
  // One member's box sits beside their required amount on desktop, so its
  // columns only fit from a wider window.
  const wideOnly = oneMember ? "max-xl:hidden" : "max-lg:hidden";
  const wideHidden = folded ? "hidden" : wideOnly;
  const narrowOnly = oneMember ? "xl:hidden" : "lg:hidden";
  const rowPad = oneMember ? "xl:py-2" : "lg:py-2";
  const from = (c: ShownCredit) => {
    if (!c.fromEvent) return addedBy(c);
    if (!c.event) return "From an event you can't see";
    return (
      <Link
        href={`/events/${c.event.id}`}
        prefetch={false}
        className="relative text-link before:absolute before:inset-x-0 before:-inset-y-3 hover:underline lg:before:hidden"
      >
        {c.event.title}
      </Link>
    );
  };
  const over = (c: ShownCredit) =>
    c.counted < c.amount &&
    `${fig(c.counted)} counts · over the ${fig(r.cap ?? 0)} cap`;
  const deletable = (c: ShownCredit) =>
    canDelete && !c.fromEvent && c.memberId !== meId;
  const more = (c: ShownCredit) =>
    deletable(c) && (
      <Button
        variant="invisible"
        size="icon"
        aria-label="Delete credit…"
        onClick={() => onDelete(c)}
      >
        <Ellipsis aria-hidden className="text-fg-muted" />
      </Button>
    );

  return (
    <table className="w-full text-left">
      <thead className={cn("bg-canvas-subtle", wideOnly)}>
        <tr className={cn("text-fg-muted", TYPE.small)}>
          {!oneMember && <th className="px-4 py-2 font-semibold">Member</th>}
          <th className="px-4 py-2 text-right font-semibold">Amount</th>
          {r.parts.length > 0 && (
            <th className={cn("px-4 py-2 font-semibold", folded && "hidden")}>
              Part
            </th>
          )}
          <th className="px-4 py-2 font-semibold">From</th>
          <th className={cn("px-4 py-2 font-semibold", folded && "hidden")}>
            Note
          </th>
          <th className="px-4 py-2 font-semibold">Date</th>
          <th className="w-8">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {credits.map((c) => (
          <tr
            key={c.id}
            className={cn(
              "border-t border-border-muted align-top first:border-0",
              oneMember ? "xl:first:border-t" : "lg:first:border-t",
            )}
          >
            <td
              className={cn(
                "py-3 pl-4",
                oneMember ? "xl:hidden" : "lg:px-4 lg:py-2",
              )}
            >
              <div className="flex gap-3 lg:items-center lg:gap-2">
                {!oneMember && (
                  <MemberAvatar
                    initials={c.memberInitials}
                    photoUrl={c.memberPhotoUrl}
                    size={32}
                    className="lg:size-6 lg:text-xs"
                  />
                )}
                <div className="min-w-0">
                  {!oneMember && (
                    <p className="max-lg:font-semibold">{c.memberName}</p>
                  )}
                  <div className={narrowOnly}>
                    <p className={cn("text-fg-muted", TYPE.small)}>
                      {from(c)} · {c.date}
                      {c.partName && ` · ${c.partName}`}
                    </p>
                    {c.note && <p>{c.note}</p>}
                    {over(c) && (
                      <p className={cn("text-attention-fg", TYPE.small)}>
                        {over(c)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </td>
            <td className={cn("px-4 py-3 text-right tabular-nums", rowPad)}>
              {fig(c.amount)}
              {over(c) && (
                <span
                  className={cn(
                    "block text-attention-fg",
                    wideOnly,
                    TYPE.small,
                  )}
                >
                  {over(c)}
                </span>
              )}
            </td>
            {r.parts.length > 0 && (
              <td className={cn("px-4 py-2", wideHidden)}>{c.partName}</td>
            )}
            <td className={cn("px-4 py-2", wideOnly)}>
              {from(c)}
              {folded && (c.partName || c.note) && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {[c.partName, c.note].filter(Boolean).join(" · ")}
                </span>
              )}
            </td>
            <td className={cn("px-4 py-2", wideHidden)}>{c.note}</td>
            <td className={cn("px-4 py-2 whitespace-nowrap", wideOnly)}>
              {c.date}
            </td>
            <td
              className={cn(
                "w-8 py-1 pr-2",
                oneMember ? "max-xl:py-2" : "max-lg:py-2",
              )}
            >
              {more(c)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The Credit tab: every credit this term, newest first. */
export function CreditTab({
  requirement: r,
  credits,
  blocked,
  canDelete,
  meId,
  trailing,
}: {
  requirement: CreditRequirement;
  credits: ShownCredit[];
  blocked: boolean;
  /** Has "Add credit by hand", in the current term. */
  canDelete: boolean;
  meId: string;
  /** At the end of the search row. */
  trailing?: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const { hidden: totalsHidden } = useTotalsChoice();
  const [deleting, setDeleting] = useState<ShownCredit | null>(null);
  const needle = search.trim().toLocaleLowerCase();
  const shown = needle
    ? credits.filter((c) => c.memberName.toLocaleLowerCase().includes(needle))
    : credits;
  return (
    <>
      <div role="tabpanel" aria-label="Credit">
        {blocked && (
          <Flash variant="info" className="mb-4">
            Credit comes only from events.
          </Flash>
        )}
        {credits.length === 0 ? (
          <p className="rounded-md border border-border-default px-4 py-6 text-center text-fg-muted">
            No credit for {r.name} yet this term.
          </p>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <SearchField
                label="Search members"
                className="md:w-[320px]"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {trailing}
            </div>
            {shown.length === 0 ? (
              <div className="rounded-md border border-border-default px-4 py-6 text-center">
                <p>No results.</p>
                <Button className="mt-3" onClick={() => setSearch("")}>
                  Clear filters
                </Button>
              </div>
            ) : (
              // One table for every width, so each credit has one "…"
              // button: phones show the member cell's own lines, the
              // amount and "…"; desktop shows every column.
              <div className="overflow-hidden rounded-md border border-border-default">
                <CreditTable
                  requirement={r}
                  credits={shown}
                  canDelete={canDelete}
                  meId={meId}
                  folded={!totalsHidden}
                  onDelete={setDeleting}
                />
              </div>
            )}
          </>
        )}
      </div>
      <DeleteCredit
        requirement={r}
        credit={deleting}
        credits={credits}
        onDone={() => setDeleting(null)}
      />
    </>
  );
}

/**
 * One member's credits on a requirement, as the box on their page, in the
 * order given.
 */
export function MemberCredits({
  requirement: r,
  credits,
  canDelete,
  meId,
}: {
  requirement: CreditRequirement;
  credits: ShownCredit[];
  canDelete: boolean;
  meId: string;
}) {
  const [deleting, setDeleting] = useState<ShownCredit | null>(null);
  return (
    <>
      <Box title="Credit" count={credits.length}>
        {credits.length === 0 ? (
          <MutedRow>No credit for {r.name} yet this term.</MutedRow>
        ) : (
          <li>
            <CreditTable
              requirement={r}
              credits={credits}
              canDelete={canDelete}
              meId={meId}
              onDelete={setDeleting}
              oneMember
            />
          </li>
        )}
      </Box>
      <DeleteCredit
        requirement={r}
        credit={deleting}
        credits={credits}
        onDone={() => setDeleting(null)}
      />
    </>
  );
}

/** "Delete this credit?", for a credit added by hand. */
function DeleteCredit({
  requirement: r,
  credit: c,
  credits,
  onDone,
}: {
  requirement: CreditRequirement;
  credit: ShownCredit | null;
  credits: ShownCredit[];
  onDone: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const fig = (n: number) => capFigure(r.kind, n);

  async function confirm() {
    if (!c || deleting) return;
    setDeleting(true);
    try {
      const result = await within15s(removeCredit({ id: c.id }));
      if (!result.ok) throw new Error(result.error);
      toast.success("Deleted.");
      onDone();
    } catch (error) {
      toast.error(couldnt("delete the credit", error));
    }
    setDeleting(false);
  }

  // What the member's progress loses: with a cap, deleting hand credit can
  // let other hand credit count, so it's the counted total before and after.
  const drop = (() => {
    if (!c) return 0;
    const own = credits.filter((x) => x.memberId === c.memberId);
    const counted = own.reduce((s, x) => s + x.counted, 0);
    const hand = own.filter((x) => !x.fromEvent);
    const handTotal = hand.reduce((s, x) => s + x.amount, 0);
    const events = counted - hand.reduce((s, x) => s + x.counted, 0);
    const after = events + countsOf(handTotal - c.amount, 0, r.cap);
    return counted - after;
  })();

  return (
    <Dialog open={c !== null} onOpenChange={(o) => !o && !deleting && onDone()}>
      {c && (
        <DialogContent
          title="Delete this credit?"
          description={`${c.memberName}'s ${r.name} progress drops by ${fig(drop)}. The audit log keeps a record of it.`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={deleting}>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={deleting} onClick={confirm}>
                Delete credit
              </Button>
            </>
          }
        >
          <div className="flex gap-3 rounded-md border border-border-default px-4 py-3">
            <MemberAvatar
              initials={c.memberInitials}
              photoUrl={c.memberPhotoUrl}
              size={32}
            />
            <div className="min-w-0 flex-1">
              <p className={TYPE.itemTitle}>{c.memberName}</p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                {addedBy(c)} · {c.date}
              </p>
              {c.note && <p className={TYPE.body}>{c.note}</p>}
            </div>
            <span className="tabular-nums">{fig(c.amount)}</span>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
