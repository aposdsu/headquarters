"use client";

import {
  Briefcase,
  Plus,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { heldDates } from "@/lib/held-dates";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import type {
  TimelineEntry,
  TimelineTerm,
} from "@/server/members/timeline-order";
import { addNote, deleteNote } from "./timeline-actions";

// The profile's Timeline box: a heading per term with that term's entries
// under it. Officers who manage the roster also see notes and add them.

/** How many entries show before "Show earlier entries". */
const SHOWN = 12;

export function TimelineFrame({
  aside,
  children,
}: {
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Timeline"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>Timeline</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function TimelineBox({
  memberId,
  firstName,
  terms,
  canAddNotes,
  today,
}: {
  memberId: string;
  firstName: string;
  terms: TimelineTerm[];
  canAddNotes: boolean;
  today: string;
}) {
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const total = terms.reduce((n, t) => n + t.entries.length, 0);
  // The first entries across the terms, leaving out a term with none of them.
  const shown: TimelineTerm[] = [];
  let room = all ? total : SHOWN;
  for (const { term, entries } of terms) {
    if (room <= 0) break;
    shown.push({ term, entries: entries.slice(0, room) });
    room -= entries.length;
  }

  return (
    <TimelineFrame
      aside={
        canAddNotes && (
          <Button size="small" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add note
          </Button>
        )
      }
    >
      {shown.map(({ term, entries }) => (
        <div key={term ?? ""} className="border-border-muted [&+div]:border-t">
          {term && (
            <h3
              className={cn(
                "bg-canvas-subtle px-4 py-1.5 font-semibold text-fg-muted",
                TYPE.small,
              )}
            >
              {term}
            </h3>
          )}
          <ul className="divide-y divide-border-muted">
            {entries.map((entry, i) => (
              <Entry
                key={entry.kind === "note" ? entry.id : i}
                entry={entry}
                onDelete={setDeleting}
              />
            ))}
          </ul>
        </div>
      ))}
      {!all && total > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex min-h-11 w-full items-center border-t border-border-muted px-4 py-2 text-left text-link focus-inside hover:bg-control-hover"
        >
          Show earlier entries
        </button>
      )}
      {adding && (
        <AddNoteDialog
          memberId={memberId}
          firstName={firstName}
          today={today}
          onClose={() => setAdding(false)}
        />
      )}
      {deleting && (
        <DeleteNoteDialog
          noteId={deleting}
          firstName={firstName}
          onClose={() => setDeleting(null)}
        />
      )}
    </TimelineFrame>
  );
}

/** "Jan 20, 2027", or "Mar 3" without the year, from a "yyyy-mm-dd" day. */
function day(date: string, year = true) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: year ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

const ICON = {
  "account-type": Users,
  position: Briefcase,
  joined: UserPlus,
  note: StickyNote,
};

function Entry({
  entry,
  onDelete,
}: {
  entry: TimelineEntry;
  onDelete: (noteId: string) => void;
}) {
  const Icon = ICON[entry.kind];
  // The label and button are drawn once: beside the note on tablet and
  // desktop, and on its second line on phones, so the note gets the full width.
  return (
    <li className="grid grid-cols-[1rem_auto_1fr] gap-x-3 px-4 py-3 md:grid-cols-[1rem_1fr_auto]">
      <Icon aria-hidden className="mt-0.5 size-4 text-fg-muted" />
      <div className="col-span-2 min-w-0 md:col-span-1">
        {entry.kind === "note" ? (
          <NoteBody body={entry.body} />
        ) : (
          <p className="break-words">
            {entry.kind === "joined" ? "Joined the chapter" : entry.name}
          </p>
        )}
      </div>
      <p
        className={cn(
          "col-start-2 row-start-2 self-center text-fg-muted",
          TYPE.small,
        )}
      >
        {entry.kind === "account-type" && `From ${day(entry.date)}`}
        {entry.kind === "position" &&
          [entry.group, entry.held && heldDates(entry.held)]
            .filter(Boolean)
            .join(" · ")}
        {entry.kind === "joined" &&
          [day(entry.date), entry.pnmClass && `${entry.pnmClass} PNM class`]
            .filter(Boolean)
            .join(" · ")}
        {entry.kind === "note" &&
          [day(entry.date, false), entry.author].filter(Boolean).join(" · ")}
      </p>
      {entry.kind === "note" && (
        <div className="col-start-3 row-start-2 flex items-center gap-2 md:row-span-2 md:row-start-1 md:self-start">
          <StatusLabel>Private</StatusLabel>
          {entry.mine && (
            <Button
              variant="invisible"
              size="icon"
              aria-label="Delete note"
              onClick={() => onDelete(entry.id)}
              className="text-fg-muted"
            >
              <Trash2 aria-hidden />
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** A note, cut off after 12 lines until "Show all". */
function NoteBody({ body }: { body: string }) {
  const text = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const p = text.current;
    if (p) setCut(p.scrollHeight > p.clientHeight);
  }, [body]);
  return (
    <>
      <p
        ref={text}
        className={cn(
          "break-words whitespace-pre-line",
          !all && "line-clamp-12",
        )}
      >
        {body}
      </p>
      {cut && !all && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="text-link"
        >
          Show all
        </button>
      )}
    </>
  );
}

function AddNoteDialog({
  memberId,
  firstName,
  today,
  onClose,
}: {
  memberId: string;
  firstName: string;
  today: string;
  onClose: () => void;
}) {
  // One id per opening, so a double submit or a retry saves one note.
  const [id] = useState(() => crypto.randomUUID());
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ date?: string; note?: string }>({});
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = {
      date: date ? undefined : "Choose a date.",
      note: note.trim() ? undefined : "Write a note.",
    };
    setErrors(found);
    if (found.date || found.note) {
      if (found.note) document.getElementById("note")?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(addNote({ id, memberId, date, note }));
      if (result.ok) {
        if (!saidKeptFirst(result)) {
          toast.success("Note added.");
        }
        onClose();
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setErrors({
        date: result.fieldErrors.date?.[0],
        note: result.fieldErrors.note?.[0],
      });
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't add the note. Try again.");
    }
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        title={`Add a note to ${firstName}'s timeline`}
        description="Only officers who manage the roster see notes."
        onInteractOutside={(e) => saving && e.preventDefault()}
        onEscapeKeyDown={(e) => saving && e.preventDefault()}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="note-form"
              variant="primary"
              busy={saving}
            >
              {saving ? "Adding…" : "Add note"}
            </Button>
          </>
        }
      >
        <form
          id="note-form"
          onSubmit={save}
          noValidate
          className="flex flex-col gap-4"
        >
          {/* The browser's own, so a date from years ago can be typed. */}
          <Field id="date" label="Date" error={errors.date}>
            {(props) => (
              <input
                {...props}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={fieldClass(errors.date)}
              />
            )}
          </Field>
          <Field id="note" label="Note" error={errors.note}>
            {(props) => (
              <textarea
                {...props}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={4}
                maxLength={2000}
                className={cn(fieldClass(errors.note), "h-auto py-1.5")}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteNoteDialog({
  noteId,
  firstName,
  onClose,
}: {
  noteId: string;
  firstName: string;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);

  async function remove() {
    setSaving(true);
    try {
      const result = await within15s(deleteNote({ noteId }));
      // Already gone counts as deleted.
      if (!result.ok && result.error !== "not-found") {
        throw new Error(result.error);
      }
      toast.success("Note deleted.");
      onClose();
      return;
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't delete the note. Try again.");
    }
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        title="Delete this note?"
        description={`It comes off ${firstName}'s timeline for everyone. The audit log keeps a record that you deleted it.`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              variant="danger"
              busy={saving}
              onClick={() => void remove()}
            >
              {saving ? "Deleting…" : "Delete note"}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
