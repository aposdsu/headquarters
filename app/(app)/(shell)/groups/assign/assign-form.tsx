"use client";

import { CircleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useAddressCheck } from "@/components/address-check";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { RefusalFlash, refusalOf, toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { changedPositionKey } from "@/lib/position-changes";
import { cn, within15s } from "@/lib/utils";
import type { GroupRow } from "@/server/groups";
import { FormButtons } from "../../members/form-buttons";
import { assignPositions } from "../actions";
import { Affected } from "../parts";
import { carriesOnLine } from "../carries-on";
import { losesAndShows, theirProfile } from "../still-shows";
import { heldNow, whatToCheck } from "./held-now";
import { takenOff } from "./taken-off";

// Assign positions: a box per group and a picker per position, all saved
// with one "Save positions". Only the positions that changed are sent, so
// someone else's changes to the others stay. When someone else changed one of
// those too, nothing is saved: the choices stay, with who holds it now, and
// saving again replaces them knowingly. Taking someone off a term that has
// begun asks first, since it changes their record.

const CLASH = "positions-changed";

const pickerId = (positionId: string) => `holders-${positionId}`;

const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export const AssignForm = startsAfresh(OpenAssignForm);

function OpenAssignForm({
  term,
  started,
  running,
  showsEnded,
  elsewhere,
  carriesOn,
  unlisted,
  terms,
  groups,
  members,
}: {
  term: { id: string; name: string };
  /** The term has begun, so holding a position in it is on someone's record. */
  started: boolean;
  /** Today is in the term, so HQ keeps when someone taken off held a position. */
  running: boolean;
  /** The chapter shows who was taken off a position, with those dates. */
  showsEnded: boolean;
  /** Who has each position today, for those this term's holders don't decide. */
  elsewhere: Record<string, string[]>;
  /** For a term HQ will start: who carries on in a position nobody is named for. */
  carriesOn: Record<string, string[]>;
  /** Holders the picker doesn't offer: no HQ account, or gone from the chapter. */
  unlisted: PickableMember[];
  terms: { id: string; name: string }[];
  groups: GroupRow[];
  members: PickableMember[];
}) {
  const initial = Object.fromEntries(
    groups.flatMap((g) => g.positions.map((p) => [p.id, p.holderIds])),
  );
  const [saved, setSaved] = useState<Record<string, string[]>>(initial);
  const [holders, setHolders] = useState<Record<string, string[]>>(initial);
  const [saving, setSaving] = useState(false);
  const router = useRouter();
  const { withCheck, question } = useAddressCheck();
  const [confirming, setConfirming] = useState(false);
  /** Who comes off a position they were only given by mistake, by both ids. */
  const [mistakes, setMistakes] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<string | null>(null);
  // Set when someone else changed positions chosen here: why nothing was
  // saved, and which.
  const [clash, setClash] = useState<{ why: string; ids: string[] } | null>(
    null,
  );
  const clashed = useRef(false);
  useEffect(() => {
    if (!clashed.current) return;
    clashed.current = false;
    document.getElementById(CLASH)?.focus();
  }, [clash]);

  // The page reads the positions again after each save. One left alone here
  // shows the latest; one being changed keeps what it was chosen from, so the
  // next save is still checked against it.
  const [seen, setSeen] = useState(initial);
  if (JSON.stringify(seen) !== JSON.stringify(initial)) {
    setSeen(initial);
    const latest = (from: Record<string, string[]>) =>
      Object.fromEntries(
        Object.entries(initial).map(([id, ids]) => [
          id,
          same(holders[id] ?? [], saved[id] ?? []) ? ids : (from[id] ?? ids),
        ]),
      );
    setSaved(latest(saved));
    setHolders(latest(holders));
  }

  const changed = Object.entries(holders)
    .filter(([id, ids]) => !same(ids, saved[id] ?? []))
    .map(([positionId, memberIds]) => ({
      positionId,
      memberIds,
      loaded: saved[positionId] ?? [],
    }));
  const {
    go,
    saved: nowSaved,
    question: leave,
  } = useAskBeforeLeaving({
    changed: changed.length > 0,
    showsSaved: true,
    saving,
    // The page can be kept for going back to, so it lets go of the choices too.
    onLeave: () => setHolders(saved),
  });

  // A term that hasn't begun is nobody's record yet, so it asks only about
  // someone a finished hand-over has already given the position to.
  const off = takenOff(groups, saved, holders, elsewhere).filter(
    (o) => started || o.losesNow,
  );
  const offKey = (o: { positionId: string; memberId: string }) =>
    `${o.positionId} ${o.memberId}`;
  const losing = off.filter((o) => o.losesNow);
  const everyoneLoses = losing.length === off.length;
  const nameOf = (id: string) =>
    [...members, ...unlisted].find((m) => m.id === id)?.name;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!changed.length) {
      setClash(null);
      toast.success("Saved.");
      return;
    }
    if (off.length) {
      setRefused(null);
      setMistakes(new Set());
      setConfirming(true);
    } else void save();
  }

  /** Takes in who holds the positions someone else changed; false for any other refusal. */
  function showClash(result: {
    ok: boolean;
    fieldErrors?: Record<string, string[]>;
  }) {
    const errors = result.fieldErrors ?? {};
    const theirs = Object.fromEntries(
      changed.flatMap(({ positionId }) => {
        const now = errors[changedPositionKey(positionId)];
        return now ? [[positionId, now]] : [];
      }),
    );
    if (!Object.keys(theirs).length) return false;
    setSaved((s) => ({ ...s, ...theirs }));
    setClash({ why: refusalOf(result) ?? "", ids: Object.keys(theirs) });
    clashed.current = true;
    // For the names of anyone new to the page.
    router.refresh();
    return true;
  }

  async function save() {
    setSaving(true);
    setRefused(null);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't save the positions. Try again.";
    try {
      const result = await withCheck((checked) =>
        within15s(
          assignPositions(
            {
              termId: term.id,
              positions: changed.map((p) => ({
                ...p,
                addedByMistake: p.loaded.filter((memberId) =>
                  mistakes.has(offKey({ ...p, memberId })),
                ),
              })),
            },
            checked,
          ),
        ),
      );
      if (!result) return;
      if (result.ok) {
        nowSaved();
        setSaved(holders);
        setClash(null);
        setConfirming(false);
        toast.success("Saved.");
      } else if (showClash(result)) {
        // Who comes off isn't what the question said any more.
        setConfirming(false);
      } else if (confirming && refusalOf(result)) {
        setRefused(refusalOf(result));
      } else toastRefusal(result, failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6 pb-24 lg:pb-0"
    >
      {question}
      {clash && (
        <Flash id={CLASH} tabIndex={-1} variant="danger">
          <strong className="block font-semibold">{clash.why}</strong>
          {whatToCheck(
            groups.flatMap((g) =>
              g.positions
                .filter((p) => clash.ids.includes(p.id))
                .map((p) => ({ positionId: p.id, name: p.called })),
            ),
          ).map((part) =>
            typeof part === "string" ? (
              part
            ) : (
              <a
                key={part.positionId}
                href={`#${pickerId(part.positionId)}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(pickerId(part.positionId))?.focus();
                }}
                className="text-link underline"
              >
                {part.name}
              </a>
            ),
          )}
        </Flash>
      )}
      <div>
        <label htmlFor="assign-term" className="block font-semibold">
          Term
        </label>
        <div className="mt-2">
          <Select
            id="assign-term"
            value={term.id}
            onChange={(id) => id !== term.id && go(`/groups/assign?term=${id}`)}
            options={terms.map((t) => ({ value: t.id, label: t.name }))}
            className="md:w-[200px]"
          />
        </div>
      </div>

      {groups.length === 0 && (
        // Placeholder copy, not yet worded by the designer.
        <p className="text-fg-muted">No group has positions yet.</p>
      )}

      {groups.map((g) => (
        <section
          key={g.id}
          aria-labelledby={`group-${g.id}`}
          className="rounded-md border border-border-default bg-canvas"
        >
          <h2
            id={`group-${g.id}`}
            className={cn(
              TYPE.sectionTitle,
              "flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3",
            )}
          >
            {g.name}
          </h2>
          <ul>
            {g.positions.map((p) => (
              <li
                key={p.id}
                className="border-t border-border-muted px-4 py-3 first:border-0"
              >
                <p className={cn(TYPE.itemTitle, "mb-2")}>{p.name}</p>
                <MemberPicker
                  id={pickerId(p.id)}
                  // Whoever holds it shows, though they can't be picked for
                  // another position.
                  members={[
                    ...members,
                    ...unlisted.filter((m) => saved[p.id]?.includes(m.id)),
                  ]}
                  chosen={holders[p.id] ?? []}
                  onChange={(ids) => setHolders((h) => ({ ...h, [p.id]: ids }))}
                  label={`Holders for ${p.called}`}
                  title={`${p.called} holders for ${term.name}`}
                  noMatchHint="Someone new joins through Membership first."
                />
                {clash?.ids.includes(p.id) && (
                  <p
                    className={cn(
                      "mt-2 flex items-start gap-1 text-attention-fg",
                      TYPE.small,
                    )}
                  >
                    <CircleAlert
                      aria-hidden
                      className="mt-[calc((1lh-0.75rem)/2)] size-3 shrink-0"
                    />
                    <span>
                      {heldNow(
                        (saved[p.id] ?? []).flatMap((id) => nameOf(id) ?? []),
                      )}
                    </span>
                  </p>
                )}
                {!holders[p.id]?.length && carriesOn[p.id] && (
                  <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                    {carriesOnLine(carriesOn[p.id]!)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <FormButtons
        submit="Save positions"
        busy={saving && !confirming}
        busyLabel="Saving…"
        onCancel={() => go("/groups")}
      />

      <Dialog
        open={confirming}
        onOpenChange={(open) => !saving && setConfirming(open)}
      >
        <DialogContent
          title="Save positions?"
          description={
            everyoneLoses
              ? started
                ? losesAndShows(
                    "They lose what the position gives them now",
                    term.name,
                    running && showsEnded,
                  )
                : `They lose what the position gives them now, and won't hold it in ${term.name}. This term's holders don't get it back.`
              : `${theirProfile(term.name, running && showsEnded)}${losing.length ? "" : " What they can do now doesn't change."}`
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save positions"}
              </Button>
            </>
          }
        >
          <Affected
            rows={off.map((o) => ({
              key: offKey(o),
              label: (
                <>
                  {nameOf(o.memberId)} comes off {o.position}
                  {!everyoneLoses && losing.includes(o) && (
                    // Placeholder copy, not yet worded by the designer.
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      Loses what {o.position} gives them now
                    </span>
                  )}
                  {o.stopsBeingOfficer && (
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      Stops being an officer
                    </span>
                  )}
                  {running && (
                    // Placeholder copy, not yet worded by the designer.
                    <CheckboxRow
                      className={TYPE.small}
                      disabled={saving}
                      checked={mistakes.has(offKey(o))}
                      onCheckedChange={(on) =>
                        setMistakes((all) => {
                          const next = new Set(all);
                          if (on) next.add(offKey(o));
                          else next.delete(offKey(o));
                          return next;
                        })
                      }
                    >
                      {nameOf(o.memberId)} was added to {o.position} by mistake
                    </CheckboxRow>
                  )}
                </>
              ),
            }))}
          />
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>

      {leave}
    </form>
  );
}
