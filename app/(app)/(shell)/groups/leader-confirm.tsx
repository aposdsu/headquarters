"use client";

import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { namesLine } from "@/lib/names-line";
import type { StartStop } from "@/server/group-form";
import { Affected } from "./parts";

/** Asked over the group's form before a change of leader that moves people. */
export function LeaderConfirm({
  group,
  position,
  before,
  term,
  change,
  roles,
  saving,
  onCancel,
  onSave,
}: {
  group: string;
  /** The position that will lead; none when the leader is being cleared. */
  position: string | null;
  /** The position that leads now, if any. */
  before: string | null;
  term: string | null;
  change: StartStop;
  roles: string[];
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  const now = `This starts now${term ? `, in ${term}` : ""}. Past terms don't change.`;
  const busy = (e: Event) => saving && e.preventDefault();
  const row = (names: string[], way: "starts" | "stops") => {
    const note = roles.length
      ? `${way === "starts" ? "Gets" : "Loses"} ${namesLine(roles)}.`
      : undefined;
    if (names.length === 0) return [];
    const [one, many] =
      way === "starts"
        ? ["becomes part of", "become part of"]
        : ["stops being part of", "stop being part of"];
    return [
      names.length === 1
        ? { key: way, label: `${names[0]} ${one} ${group}`, note }
        : {
            key: way,
            label: `${names.length} people ${many} ${group}`,
            names,
            note,
          },
    ];
  };

  return (
    <DialogContent
      title={
        position
          ? `Make ${position} the leader of ${group}?`
          : `Leave ${group} without a leader?`
      }
      // Closing here loses the form behind it.
      changed
      description={
        position
          ? `Whoever leads a group is part of it and gets what it gets, such as its calendar, tasks, announcements, email and roles. ${now}`
          : `Whoever holds ${before} stops getting what the group gets, unless they hold a position in it. ${now}`
      }
      onInteractOutside={busy}
      onEscapeKeyDown={busy}
      footer={
        <>
          <Button disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" busy={saving} onClick={onSave}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <Affected
        rows={[...row(change.start, "starts"), ...row(change.stop, "stops")]}
      />
    </DialogContent>
  );
}
