"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { RefusalFlash, refusalOf, toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { useLeaving } from "@/lib/use-leaving";
import { cn, within15s } from "@/lib/utils";
import type { GroupRow } from "@/server/groups";
import { FormButtons } from "../../members/form-buttons";
import { assignPositions } from "../actions";
import { Affected } from "../parts";
import { carriesOnLine } from "../carries-on";
import { takenOff } from "./taken-off";

// Assign positions: a box per group and a picker per position, all saved
// with one "Save positions". Only the positions that changed are sent, so
// someone else's changes to the others stay. Taking someone off a term that
// has begun asks first, since it changes their record.

export function AssignForm({
  term,
  started,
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
  const router = useRouter();
  const initial = Object.fromEntries(
    groups.flatMap((g) => g.positions.map((p) => [p.id, p.holderIds])),
  );
  const [saved, setSaved] = useState<Record<string, string[]>>(initial);
  const [holders, setHolders] = useState<Record<string, string[]>>(initial);
  const [saving, setSaving] = useState(false);
  const { withCheck, question } = useAddressCheck();
  // Where they were going, while the page asks about unsaved choices.
  const [leaving, setLeaving] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((x) => b.includes(x));
  const changed = Object.entries(holders)
    .filter(([id, ids]) => !same(ids, saved[id] ?? []))
    .map(([positionId, memberIds]) => ({ positionId, memberIds }));
  const unsaved = changed.length > 0;

  // Closing the tab asks too, in the browser's own words.
  useEffect(() => {
    if (!unsaved || saving) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved, saving]);

  useLeaving((link, click) => {
    // Another site's link leaves the app, which the browser asks about.
    if (!unsaved || saving || link.origin !== window.location.origin) return;
    click.preventDefault();
    setLeaving(link.pathname + link.search + link.hash);
  });

  /** Goes there, asking first when it would drop unsaved choices. */
  const go = (href: string) => (unsaved ? setLeaving(href) : router.push(href));

  // A term that hasn't begun is nobody's record yet, so it asks only about
  // someone a finished hand-over has already given the position to.
  const off = takenOff(groups, saved, holders, elsewhere).filter(
    (o) => started || o.losesNow,
  );
  const losing = off.filter((o) => o.losesNow);
  const everyoneLoses = losing.length === off.length;
  const nameOf = (id: string) =>
    [...members, ...unlisted].find((m) => m.id === id)?.name;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!changed.length) {
      toast.success("Saved.");
      return;
    }
    if (off.length) {
      setRefused(null);
      setConfirming(true);
    } else void save();
  }

  async function save() {
    setSaving(true);
    setRefused(null);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't save the positions. Try again.";
    try {
      const result = await withCheck((checked) =>
        within15s(
          assignPositions({ termId: term.id, positions: changed }, checked),
        ),
      );
      if (!result) return;
      if (result.ok) {
        setSaved(holders);
        setConfirming(false);
        toast.success("Saved.");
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
              ? `They lose what the position gives them now, and ${
                  started
                    ? `their profile no longer shows they held it in ${term.name}.`
                    : `won't hold it in ${term.name}. This term's holders don't get it back.`
                }`
              : `Their profile no longer shows they held it in ${term.name}.${losing.length ? "" : " What they can do now doesn't change."}`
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
              key: `${o.positionId} ${o.memberId}`,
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
                </>
              ),
            }))}
          />
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>

      <Dialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
      >
        <DialogContent
          title="Leave without saving?"
          description="Your changes won't be saved."
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep editing</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  // The page can be kept for going back to, so it lets go
                  // of the choices too.
                  setHolders(saved);
                  setLeaving(null);
                  if (leaving) router.push(leaving);
                }}
              >
                Leave
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}
