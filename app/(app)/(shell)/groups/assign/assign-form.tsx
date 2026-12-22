"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { useLeaving } from "@/lib/use-leaving";
import { cn, within15s } from "@/lib/utils";
import type { GroupRow } from "@/server/groups";
import { FormButtons } from "../../members/form-buttons";
import { assignPositions } from "../actions";

// Assign positions: a box per group and a picker per position, all saved
// with one "Save positions". Only the positions that changed are sent, so
// someone else's changes to the others stay.

export function AssignForm({
  term,
  terms,
  groups,
  members,
}: {
  term: { id: string; name: string };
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

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!changed.length) {
      toast.success("Saved.");
      return;
    }
    setSaving(true);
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
        toast.success("Saved.");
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
                  members={members}
                  chosen={holders[p.id] ?? []}
                  onChange={(ids) => setHolders((h) => ({ ...h, [p.id]: ids }))}
                  label={`Holders for ${p.name}`}
                  title={`${p.name} holders for ${term.name}`}
                  noMatchHint="Someone new joins through Membership first."
                />
              </li>
            ))}
          </ul>
        </section>
      ))}

      <FormButtons
        submit="Save positions"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => go("/groups")}
      />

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
