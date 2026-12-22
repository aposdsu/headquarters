"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PickOne, type PickableMember } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DiscardChanges } from "@/components/ui/discard-changes";
import { Field, fieldClass, FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import {
  familyName,
  lineName,
  type TreeIndex,
  type TreePerson,
} from "@/lib/family-tree";
import { cn, within15s } from "@/lib/utils";
import { saveBigs, saveLittles } from "./actions";
import { TreeAvatar } from "./person";

// Edit bigs and Edit littles: one dialog, from either end of the link.

type Chosen = { memberId: string; official: boolean };

// Placeholder copy, not yet worded by the designer.
const failed = "Couldn't save. Reload the page and try again.";

/** "Phoenix family · Ben Carter's line". */
export const familyAndLine = (index: TreeIndex, id: string) =>
  `${familyName(index.familyOf(id))} · ${lineName(index.people.get(index.rootOf(id))!)}`;

export const pickable = (index: TreeIndex, p: TreePerson): PickableMember => ({
  id: p.id,
  name: p.name,
  initials: p.initials,
  detail: [p.pnmClass, lineName(index.people.get(index.rootOf(p.id))!)]
    .filter(Boolean)
    .join(" · "),
});

export function EditLinks({
  index,
  id,
  side,
  canManage,
  onClose,
}: {
  index: TreeIndex;
  id: string;
  side: "bigs" | "littles";
  canManage: boolean;
  onClose: () => void;
}) {
  const member = index.people.get(id)!;
  const bigs = side === "bigs";
  // What the member had when the dialog opened.
  const [before] = useState<{ chosen: Chosen[]; familyId: string }>(() => ({
    chosen: (bigs ? index.bigsOf(id) : index.littlesOf(id)).map((l) => ({
      memberId: bigs ? l.bigId : l.littleId,
      official: l.official,
    })),
    familyId: index.familyIdOfLine(index.rootOf(id)) ?? "",
  }));
  const [chosen, setChosen] = useState(before.chosen);
  const [familyId, setFamilyId] = useState(before.familyId);
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const startsLine = bigs && !chosen.some((c) => c.official);
  const startedLine = !index.primaryBig(id);
  const title = !bigs
    ? `${member.name}'s littles`
    : startedLine
      ? `${member.name}'s bigs and family`
      : `${member.name}'s bigs`;

  const changed =
    familyId !== before.familyId ||
    chosen.length !== before.chosen.length ||
    chosen.some(
      (c) =>
        !before.chosen.some(
          (b) => b.memberId === c.memberId && b.official === c.official,
        ),
    );

  function close() {
    if (busy) return;
    if (changed) setDiscarding(true);
    else onClose();
  }

  const items = index.data.people
    .filter(
      (p) => !p.gone && p.id !== id && !chosen.some((c) => c.memberId === p.id),
    )
    .map((p) => pickable(index, p));

  async function save() {
    setError(undefined);
    setBusy(true);
    const links = chosen.map((c) => ({ ...c }));
    try {
      const result = await within15s(
        bigs
          ? saveBigs({
              memberId: id,
              bigs: links,
              ...(startsLine && canManage
                ? { familyId: familyId || null }
                : {}),
            })
          : saveLittles({ memberId: id, littles: links }),
      );
      if (result.ok) {
        toast("Saved.");
        onClose();
      } else {
        setError(
          result.error === "invalid-input"
            ? Object.values(result.fieldErrors).flat()[0]
            : failed,
        );
      }
    } catch {
      // Slow or offline: keep the dialog and what was chosen.
      setError(failed);
    } finally {
      setBusy(false);
    }
  }

  /** The families the member's official bigs put them in. */
  const fromBigs = [
    ...new Set(
      chosen
        .filter((c) => c.official)
        .map(
          (c) =>
            `${familyName(index.familyOf(c.memberId))}, with ${lineName(index.people.get(index.rootOf(c.memberId))!)}`,
        ),
    ),
  ].join("; ");

  if (discarding) {
    return (
      <Dialog open onOpenChange={(open) => !open && setDiscarding(false)}>
        <DiscardChanges
          onKeep={() => setDiscarding(false)}
          onDiscard={onClose}
        />
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title={title}
        className="md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={save}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {chosen.length > 0 && (
            <ul className="flex flex-col gap-3">
              {chosen.map((c) => {
                const other = index.people.get(c.memberId)!;
                const [big, little] = bigs ? [other, member] : [member, other];
                return (
                  <li
                    key={c.memberId}
                    className="rounded-md border border-border-default"
                  >
                    <div className="flex min-h-14 items-center gap-3 px-3 py-2">
                      <TreeAvatar person={other} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block", TYPE.itemTitle)}>
                          {other.name}
                        </span>
                        <span className={cn("block text-fg-muted", TYPE.small)}>
                          {familyAndLine(index, other.id)}
                        </span>
                      </span>
                      <Button
                        variant="invisible"
                        size="icon"
                        aria-label={`Remove ${other.name}`}
                        onClick={() =>
                          setChosen(
                            chosen.filter((x) => x.memberId !== c.memberId),
                          )
                        }
                      >
                        <X aria-hidden className="text-fg-muted" />
                      </Button>
                    </div>
                    <fieldset className="border-t border-border-muted py-2 pr-3 pl-14">
                      <legend className="sr-only">
                        How {other.name} is linked
                      </legend>
                      {(
                        [
                          [
                            true,
                            "Official",
                            bigs
                              ? `Solid line. ${little.firstName} shows in ${big.firstName}'s family tree too.`
                              : `Solid line. ${little.firstName} shows in ${big.firstName}'s family tree too.`,
                          ],
                          [
                            false,
                            "Unofficial",
                            `Dotted line. ${little.firstName}'s family doesn't change.`,
                          ],
                        ] as const
                      ).map(([official, label, detail]) => (
                        <label
                          key={label}
                          className="flex min-h-11 cursor-pointer items-start gap-2 py-1"
                        >
                          <input
                            type="radio"
                            name={`link-${c.memberId}`}
                            checked={c.official === official}
                            onChange={() =>
                              setChosen(
                                chosen.map((x) =>
                                  x.memberId === c.memberId
                                    ? { ...x, official }
                                    : x,
                                ),
                              )
                            }
                            aria-label={label}
                            className="mt-1 size-4 shrink-0 accent-accent-emphasis"
                          />
                          <span>
                            {label}
                            <span
                              className={cn("block text-fg-muted", TYPE.small)}
                            >
                              {detail}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  </li>
                );
              })}
            </ul>
          )}
          {!bigs && chosen.length === 0 && (
            <p className="text-fg-muted">
              {member.firstName} has no littles yet.
            </p>
          )}
          <Field
            id="add-link"
            label={bigs ? "Add a big" : "Add a little"}
            hint={
              !bigs
                ? "A little can have more than one big."
                : startsLine && startedLine && chosen.length === 0
                  ? `${member.firstName} has no big on record, so their line starts with them.`
                  : undefined
            }
          >
            {(field) => (
              <PickOne
                id={field.id}
                describedBy={field["aria-describedby"]}
                items={items}
                value={null}
                onChange={(picked) => {
                  if (picked) {
                    setChosen([
                      ...chosen,
                      { memberId: picked, official: true },
                    ]);
                    setError(undefined);
                  }
                }}
                label={bigs ? "Add a big" : "Add a little"}
                title={bigs ? "Add a big" : "Add a little"}
                placeholder="Search members"
              />
            )}
          </Field>
          {error && <FieldError id="links-error">{error}</FieldError>}
          {bigs &&
            (startsLine && canManage ? (
              <Field
                id="family"
                label="Family"
                hint={`${member.firstName} and everyone below them move with the line.`}
              >
                {(field) => (
                  <select
                    {...field}
                    value={familyId}
                    onChange={(e) => setFamilyId(e.target.value)}
                    className={fieldClass()}
                  >
                    <option value="">No family</option>
                    {index.data.families.map((f) => (
                      <option key={f.id} value={f.id}>
                        {familyName(f)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : (
              <div>
                <p className="font-semibold">Family</p>
                <p className="mt-1">
                  {fromBigs || familyName(index.families.get(familyId) ?? null)}
                </p>
                <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                  A member&rsquo;s family comes from their official bigs. Remove
                  every big to start a new line.
                </p>
              </div>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
