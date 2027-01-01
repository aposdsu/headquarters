"use client";

import { ChevronRight, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { cn, failedText, within15s } from "@/lib/utils";
import { saveTerm } from "../settings/actions";
import {
  addPositionHolders,
  correctTerm,
  removeEndedPositionHolding,
  removePositionHolder,
} from "./actions";
import { AddMember, type Candidate, type Next } from "./add-member";
import { DetailBox } from "./box";
import { listed } from "./words";

export type Person = { id: string; name: string; initials: string };
/** Someone taken off it while the term ran: "Oct 2 to Nov 14, 2026". */
export type Ended = Person & { dates: string; until: string };

type TermPart = {
  termId: string;
  name: string;
  /** "Jan 26 to May 14", or "From Aug 24" for the next term. */
  dates: string;
  holders: Person[];
  ended: Ended[];
};

export type PastTerm = TermPart & {
  startsOn: string;
  /** What the position was then. */
  was: { name: string; groupName: string; officers: boolean };
  /** "Name · Group, officers", as far as it differs from now. */
  says: string;
  /** Above the newest term of a stretch that had another name or group. */
  heading: boolean;
  /** The terms around it that had the same name and group. */
  run: { termIds: string[]; first: string; last: string };
};

export type HandOver = {
  taskId: string;
  waiting: string;
  state: "default" | "attention" | "done";
  label: string;
};

/** A term that isn't over: the one running, or one still to start. */
export type OpenTerm = TermPart & {
  running: boolean;
  /** The next term, which a hand-over goes to. */
  next: boolean;
  /** "If not assigned, Maya Chen continues." */
  carries: string | null;
  handOver: HandOver | null;
};

export type HoldersData = {
  positionName: string;
  /** Newest first. */
  open: OpenTerm[];
  /** There's a next term, so none needs adding. */
  hasNext: boolean;
  past: (PastTerm | { gap: string; startsOn: string })[];
  /** Past terms with nobody on record, newest first. */
  addable: { termId: string; name: string; startsOn: string; dates: string }[];
};

/** What removing someone from an executive board position this term asks. */
export type Removal = {
  board: boolean;
  handedOver: boolean;
  /** Chapter settings shows who was taken off during a term. */
  showEnded: boolean;
  /** The roles this position gives. */
  loses: string[];
  /** Holders who stay officers through another position. */
  stillOfficers: string[];
};

const SHOWN = 10;

export function Holders({
  positionId,
  data,
  disabled,
  editable,
  members,
  removal,
  canAddTerms,
  assigning,
  focusTerm,
  nextEmpty,
}: {
  positionId: string;
  data: HoldersData;
  disabled: boolean;
  editable: boolean;
  members: Candidate[];
  removal: Removal;
  /** May add a term: change chapter settings. */
  canAddTerms: boolean;
  /** The next term is being assigned. */
  assigning: boolean;
  /** The term whose "Add member" takes the cursor. */
  focusTerm: string | null;
  nextEmpty: Next | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(SHOWN);
  const [openTerm, setOpenTerm] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{
    person: Person;
    term: TermPart;
  } | null>(null);
  const [mistake, setMistake] = useState(false);
  const [forgetting, setForgetting] = useState<{
    person: Ended;
    term: TermPart;
  } | null>(null);
  const [editing, setEditing] = useState<PastTerm | null>(null);
  const [newTerm, setNewTerm] = useState<"past" | "next" | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const { withCheck, question } = useAddressCheck();

  const heldThis = (term: TermPart) => term.holders.map((h) => h.id);

  /** Says why it couldn't be done, and shows the page as it is now. */
  function failed(
    result: { fieldErrors?: Record<string, string[]>; ok: boolean },
    couldnt: string,
  ) {
    const why = refusalOf(result);
    toast.error(why ?? `${couldnt} Try again.`);
    router.refresh();
  }

  async function add(term: TermPart, member: Candidate) {
    setBusy(true);
    const couldnt = `Couldn't add ${member.name}.`;
    try {
      const result = await withCheck((checked) =>
        within15s(
          addPositionHolders(
            { positionId, termId: term.termId, memberIds: [member.id] },
            checked,
          ),
        ),
      );
      if (!result) return;
      if (!result.ok) return failed(result, couldnt);
      toast.success(
        `Added ${member.name}.`,
        withUndo(
          () =>
            void remove(term, member, {
              addedByMistake: true,
              silent: true,
            }),
        ),
      );
    } catch {
      toast.error(`${couldnt} Try again.`);
    } finally {
      setBusy(false);
    }
  }

  /** Puts someone removed back as if they'd never left. */
  async function putBack(
    term: TermPart,
    person: Person,
    heldFrom: string | null,
    past: boolean,
  ) {
    const couldnt = `Couldn't add ${person.name}.`;
    try {
      const result = await within15s(
        addPositionHolders({
          positionId,
          termId: term.termId,
          memberIds: [person.id],
          ...(past && heldFrom && { heldFrom }),
        }),
      );
      if (!result.ok) failed(result, couldnt);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    }
  }

  async function remove(
    term: TermPart,
    person: Person,
    { addedByMistake = false, silent = false } = {},
  ) {
    setBusy(true);
    setRefused(null);
    const couldnt = `Couldn't remove ${person.name}.`;
    try {
      const result = await within15s(
        removePositionHolder({
          positionId,
          termId: term.termId,
          memberId: person.id,
          addedByMistake,
        }),
      );
      if (!result.ok) {
        if (removing) setRefused(refusalOf(result) ?? `${couldnt} Try again.`);
        else failed(result, couldnt);
        return;
      }
      const asked = removing !== null;
      setRemoving(null);
      if (silent) return;
      const past = data.past.some(
        (p) => "termId" in p && p.termId === term.termId,
      );
      toast.success(
        `Removed ${person.name}.`,
        asked
          ? undefined
          : withUndo(
              () => void putBack(term, person, result.data.heldFrom, past),
            ),
      );
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setBusy(false);
    }
  }

  async function forget({ person, term }: { person: Ended; term: TermPart }) {
    setBusy(true);
    setRefused(null);
    const couldnt = "Couldn't delete the record.";
    try {
      const result = await within15s(
        removeEndedPositionHolding({
          positionId,
          termId: term.termId,
          memberId: person.id,
          until: person.until,
        }),
      );
      if (result.ok) setForgetting(null);
      else setRefused(refusalOf(result) ?? `${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setBusy(false);
    }
  }

  /** Removing someone who has the permissions now asks first. */
  function ask(term: TermPart, person: Person) {
    const open = data.open.find((t) => t.termId === term.termId);
    const has = open && (open.running || (open.next && removal.handedOver));
    if (removal.board && has) {
      setRefused(null);
      setMistake(false);
      setRemoving({ person, term });
    } else void remove(term, person);
  }

  const rows = (term: TermPart) => (
    <ul>
      {term.holders.map((h) => (
        <li key={h.id} className="flex min-h-11 items-center gap-3 px-4 py-1">
          <MemberAvatar initials={h.initials} size={32} />
          <span className="min-w-0 flex-1 wrap-anywhere">{h.name}</span>
          {editable && (
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Remove ${h.name}`}
              disabled={busy}
              onClick={() => ask(term, h)}
              className="-mr-2"
            >
              <X aria-hidden className="text-fg-muted" />
            </Button>
          )}
        </li>
      ))}
      {term.ended.map((h, i) => (
        // The same person can have been on it twice.
        <li
          key={`${h.id} ${i}`}
          className="flex min-h-11 items-center gap-3 px-4 py-1 text-fg-muted"
        >
          <MemberAvatar initials={h.initials} size={32} />
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="block">{h.name}</span>
            <span className={cn("block", TYPE.small)}>{h.dates}</span>
          </span>
          {editable && (
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Delete the record of ${h.name}`}
              onClick={() => {
                setRefused(null);
                setForgetting({ person: h, term });
              }}
              className="-mr-2"
            >
              <X aria-hidden className="text-fg-muted" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );

  const addField = (term: TermPart, past: boolean) =>
    editable &&
    !disabled && (
      <AddMember
        key={term.termId}
        term={term.name}
        past={past}
        members={members}
        held={heldThis(term)}
        onAdd={(m) => void add(term, m)}
        busy={busy}
        focus={focusTerm === term.termId}
        next={
          assigning && data.open.some((t) => t.next && t.termId === term.termId)
            ? nextEmpty
            : null
        }
      />
    );

  const head = (term: TermPart, label: ReactNode) => (
    <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-1">
      <h4 className="font-semibold">{term.name}</h4>
      {label}
      <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
        {term.dates}
      </span>
    </div>
  );

  // Ten terms at a time; the lines and headings come with them.
  let count = 0;
  const past = data.past.filter((p) => {
    if ("gap" in p) return count < shown;
    return count++ < shown;
  });
  const terms = data.past.filter((p) => !("gap" in p)).length;
  // One chosen from "Add past term" has no record yet, so it sits where its
  // date puts it.
  const adding = data.addable.find((t) => t.termId === openTerm);
  const draft: PastTerm | null = adding
    ? {
        ...adding,
        holders: [],
        ended: [],
        was: { name: "", groupName: "", officers: false },
        says: "",
        heading: false,
        run: { termIds: [], first: "", last: "" },
      }
    : null;
  const list = draft
    ? [...past, draft].sort((a, b) => b.startsOn.localeCompare(a.startsOn))
    : past;

  return (
    <>
      {question}
      <DetailBox
        title="Holders"
        aside={
          !data.hasNext &&
          !disabled &&
          canAddTerms && (
            <Button
              variant="invisible"
              size="small"
              onClick={() => setNewTerm("next")}
            >
              Add next term
            </Button>
          )
        }
      >
        <div className="divide-y divide-border-default">
          {data.open.map((term) => (
            <div key={term.termId}>
              {head(
                term,
                term.running && (
                  <StatusLabel variant="success">Current</StatusLabel>
                ),
              )}
              {rows(term)}
              {term.carries && (
                <p className={cn("px-4 py-1 text-fg-muted", TYPE.small)}>
                  {term.carries}
                </p>
              )}
              {addField(term, false)}
              {term.handOver && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border-muted px-4 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block">Hand-over</span>
                    {term.handOver.waiting && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {term.handOver.waiting}
                      </span>
                    )}
                  </span>
                  <StatusLabel variant={term.handOver.state}>
                    {term.handOver.label}
                  </StatusLabel>
                  <Link
                    href={`/tasks/${term.handOver.taskId}`}
                    className={buttonClass("default", "small")}
                  >
                    Open
                  </Link>
                </div>
              )}
            </div>
          ))}
          {list.map((p) =>
            "gap" in p ? (
              <p key={p.gap} className="px-4 py-2 text-fg-muted">
                {p.gap}
              </p>
            ) : (
              <div key={p.termId}>
                {p.heading && openTerm !== p.termId && (
                  <p className={cn("px-4 pt-2 text-fg-muted", TYPE.small)}>
                    {p.says}
                  </p>
                )}
                {openTerm === p.termId ? (
                  <div className="bg-canvas-subtle pb-2">
                    {head(p, null)}
                    {rows(p)}
                    {addField(p, true)}
                    <div className="flex flex-wrap items-center gap-2 px-4 pt-1">
                      {p.was.name && (
                        <>
                          <span
                            className={cn(
                              "min-w-0 flex-1 text-fg-muted",
                              TYPE.small,
                            )}
                          >
                            {p.says}
                          </span>
                          {editable && (
                            <Button
                              size="small"
                              aria-label={`Edit the name and group in ${p.name}`}
                              onClick={() => setEditing(p)}
                            >
                              Edit
                            </Button>
                          )}
                        </>
                      )}
                      <Button
                        size="small"
                        className="ml-auto"
                        onClick={() => setOpenTerm(null)}
                      >
                        Done
                      </Button>
                    </div>
                  </div>
                ) : editable ? (
                  <button
                    type="button"
                    onClick={() => setOpenTerm(p.termId)}
                    className="flex min-h-11 w-full items-baseline gap-3 px-4 py-2 text-left focus-inside hover:bg-control-hover lg:min-h-10"
                  >
                    <PastRow term={p} />
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 self-center text-fg-muted"
                    />
                  </button>
                ) : (
                  <p className="flex min-h-11 items-baseline gap-3 px-4 py-2">
                    <PastRow term={p} />
                  </p>
                )}
              </div>
            ),
          )}
          {terms > shown && (
            <button
              type="button"
              aria-label={`Show more terms, ${shown} of ${terms} shown`}
              onClick={() => setShown(shown + SHOWN)}
              className="flex min-h-11 w-full items-center px-4 text-link focus-inside hover:bg-control-hover"
            >
              Show more
            </button>
          )}
          {editable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-2 px-4 text-link focus-inside hover:bg-control-hover"
                >
                  <Plus aria-hidden className="size-4" />
                  Add past term
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-62 overflow-y-auto"
              >
                {data.addable.map((t) => (
                  <DropdownMenuItem
                    key={t.termId}
                    onSelect={() => setOpenTerm(t.termId)}
                  >
                    <DropdownMenuItemText>{t.name}</DropdownMenuItemText>
                  </DropdownMenuItem>
                ))}
                {canAddTerms && (
                  <>
                    {data.addable.length > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => setNewTerm("past")}>
                      <DropdownMenuItemText>Other term…</DropdownMenuItemText>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </DetailBox>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => !open && !busy && setRemoving(null)}
      >
        {removing && (
          <RemoveDialog
            removal={removal}
            person={removing.person}
            positionName={data.positionName}
            current={data.open.some(
              (t) => t.running && t.termId === removing.term.termId,
            )}
            mistake={mistake}
            setMistake={setMistake}
            busy={busy}
            refused={refused}
            onRemove={() =>
              void remove(removing.term, removing.person, {
                addedByMistake: mistake,
              })
            }
          />
        )}
      </Dialog>

      <Dialog
        open={forgetting !== null}
        onOpenChange={(open) => !open && !busy && setForgetting(null)}
      >
        {forgetting && (
          <DialogContent
            title={`Delete the record of ${forgetting.person.name}?`}
            description={`${data.positionName}, ${forgetting.person.dates}.`}
            footerWeight="equal"
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() => void forget(forgetting)}
                >
                  Delete
                </Button>
              </>
            }
          >
            <RefusalFlash>{refused}</RefusalFlash>
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        {editing && (
          <EditTerm
            positionId={positionId}
            term={editing}
            onSaved={() => setEditing(null)}
          />
        )}
      </Dialog>

      <Dialog
        open={newTerm !== null}
        onOpenChange={(open) => !open && setNewTerm(null)}
      >
        {newTerm && (
          <NewTerm
            kind={newTerm}
            onMade={(id) => {
              if (newTerm === "past") setOpenTerm(id);
              setNewTerm(null);
              router.refresh();
            }}
          />
        )}
      </Dialog>
    </>
  );
}

function PastRow({ term }: { term: PastTerm }) {
  const names = [...term.holders, ...term.ended].map((h) => h.name);
  return (
    <>
      <span className="w-24 shrink-0 text-fg-muted">{term.name}</span>{" "}
      <span className="min-w-0 flex-1 wrap-anywhere">{listed(names)}</span>
    </>
  );
}

function RemoveDialog({
  removal,
  person,
  positionName,
  current,
  mistake,
  setMistake,
  busy,
  refused,
  onRemove,
}: {
  removal: Removal;
  person: Person;
  positionName: string;
  current: boolean;
  mistake: boolean;
  setMistake: (mistake: boolean) => void;
  busy: boolean;
  refused: string | null;
  onRemove: () => void;
}) {
  const handed = current && removal.handedOver;
  const text = [
    handed
      ? "Already handed over."
      : [
          removal.stillOfficers.includes(person.id)
            ? ""
            : "No longer an officer.",
          removal.loses.length
            ? `Loses permissions: ${removal.loses.join(", ")}.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
    removal.showEnded ? "" : "No record is kept.",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <DialogContent
      title={`Remove ${person.name} from ${positionName}?`}
      description={text}
      footerWeight="equal"
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button variant="danger" busy={busy} onClick={onRemove}>
            Remove
          </Button>
        </>
      }
    >
      {removal.showEnded && (
        <CheckboxRow
          checked={mistake}
          onCheckedChange={setMistake}
          disabled={busy}
          detail="No record is kept."
        >
          Added in error
        </CheckboxRow>
      )}
      <RefusalFlash className="mt-3">{refused}</RefusalFlash>
    </DialogContent>
  );
}

function EditTerm({
  positionId,
  term,
  onSaved,
}: {
  positionId: string;
  term: PastTerm;
  onSaved: () => void;
}) {
  const [name, setName] = useState(term.was.name);
  const [groupName, setGroupName] = useState(term.was.groupName);
  const [officers, setOfficers] = useState(term.was.officers);
  const [all, setAll] = useState(term.run.termIds.length > 1);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = {
      name: name.trim() ? undefined : "Enter a name.",
      groupName: groupName.trim() ? undefined : "Enter a name.",
    };
    setErrors(found);
    if (found.name || found.groupName) return;
    setSaving(true);
    const couldnt = "Couldn't save the term.";
    try {
      const result = await within15s(
        correctTerm({
          positionId,
          termIds: all ? term.run.termIds : [term.termId],
          name,
          groupName,
          officers,
        }),
      );
      if (result.ok) onSaved();
      else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setErrors({
          name: f.name?.[0],
          groupName: f.groupName?.[0],
          "": f.termIds?.[0] ?? f[""]?.[0],
        });
      } else setErrors({ "": `${couldnt} Try again.` });
    } catch (error) {
      setErrors({ "": failedText(error, couldnt) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogContent
      title={term.name}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            type="submit"
            form="term-form"
            variant="primary"
            busy={saving}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id="term-form"
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
      >
        <Field id="was-name" label="Name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              className={fieldClass(errors.name)}
            />
          )}
        </Field>
        <Field id="was-group" label="Group" error={errors.groupName}>
          {(props) => (
            <input
              {...props}
              value={groupName}
              maxLength={80}
              onChange={(e) => setGroupName(e.target.value)}
              className={fieldClass(errors.groupName)}
            />
          )}
        </Field>
        <CheckboxRow checked={officers} onCheckedChange={setOfficers}>
          Holders were officers
        </CheckboxRow>
        {term.run.termIds.length > 1 && (
          <Field id="was-apply" label="Apply to">
            {(props) => (
              <select
                {...props}
                value={all ? "all" : "one"}
                onChange={(e) => setAll(e.target.value === "all")}
                className={fieldClass()}
              >
                <option value="all">
                  {term.run.first} to {term.run.last}
                </option>
                <option value="one">{term.name} only</option>
              </select>
            )}
          </Field>
        )}
        <RefusalFlash>{errors[""] ?? null}</RefusalFlash>
      </form>
    </DialogContent>
  );
}

/** "Add next term", or a past term that isn't set up yet. */
function NewTerm({
  kind,
  onMade,
}: {
  kind: "past" | "next";
  onMade: (id: string) => void;
}) {
  const [fields, setFields] = useState({ name: "", startsOn: "", endsOn: "" });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = {
      name: fields.name.trim() ? undefined : "Enter the term's name.",
      startsOn: fields.startsOn ? undefined : "Enter the first day.",
      endsOn: !fields.endsOn
        ? "Enter the last day."
        : fields.endsOn < fields.startsOn
          ? "Enter a last day after the first day."
          : undefined,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSaving(true);
    const couldnt = "Couldn't add the term.";
    try {
      const result = await within15s(saveTerm(fields));
      if (result.ok) onMade((result.data as { id: string }).id);
      else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setErrors({
          name: f.name?.[0],
          startsOn: f.startsOn?.[0],
          endsOn: f.endsOn?.[0],
          "": f[""]?.[0],
        });
      } else setErrors({ "": `${couldnt} Try again.` });
    } catch (error) {
      setErrors({ "": failedText(error, couldnt) });
    } finally {
      setSaving(false);
    }
  }

  const field = (
    key: keyof typeof fields,
    label: string,
    type: "text" | "date",
  ) => (
    <Field id={`new-term-${key}`} label={label} error={errors[key]}>
      {(props) => (
        <input
          {...props}
          type={type}
          value={fields[key]}
          autoComplete="off"
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
          className={fieldClass(errors[key])}
        />
      )}
    </Field>
  );

  return (
    <DialogContent
      title={kind === "past" ? "Add past term" : "Add next term"}
      description={
        kind === "past" ? "Adds the term for the whole chapter." : undefined
      }
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button type="submit" form="new-term" variant="primary" busy={saving}>
            Add
          </Button>
        </>
      }
    >
      <form
        id="new-term"
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
      >
        {field("name", "Name", "text")}
        {field("startsOn", "First day", "date")}
        {field("endsOn", "Last day", "date")}
        <RefusalFlash>{errors[""] ?? null}</RefusalFlash>
      </form>
    </DialogContent>
  );
}
