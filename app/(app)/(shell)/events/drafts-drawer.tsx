"use client";

import { FilePen, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { TYPE } from "@/components/ui/type";
import { timeAgo } from "@/lib/time-ago";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import { DiscardDraftDialog } from "./discard-draft";

/** One draft as its row shows it. */
export type DraftRow = {
  id: string;
  /** Empty when none was typed. */
  title: string;
  /** "Thu, Mar 18 · 2:00 PM" when a date was set. */
  when: string | null;
  savedAt: string;
  /** The calendar it's on; null on the main one or none. */
  calendar: { name: string; color: string } | null;
};

const FIRST = 10;

/**
 * The Drafts button beside New event, and the drawer it opens: the member's
 * own drafts, each to continue or discard. `rows` is null when they couldn't
 * be read.
 */
export function DraftsDrawer({ rows }: { rows: DraftRow[] | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState<string[]>([]);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const shown = rows?.filter((r) => !gone.includes(r.id)) ?? [];
  const count = rows ? shown.length : 0;
  const visible = all ? shown : shown.slice(0, FIRST);

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            aria-label={count ? `Drafts, ${count}` : "Drafts"}
            className="max-md:size-9 max-md:px-0"
          >
            <FilePen aria-hidden />
            <span className="max-md:sr-only">Drafts</span>
            {count > 0 && (
              <span className="text-fg-muted max-md:sr-only">{count}</span>
            )}
          </Button>
        </SheetTrigger>
        <SheetContent
          side="right"
          className="max-md:inset-y-auto max-md:right-0 max-md:bottom-0 max-md:left-0 max-md:max-h-[90dvh] max-md:w-full max-md:rounded-t-lg max-md:border-t max-md:border-l-0 max-md:data-[state=closed]:slide-out-to-bottom max-md:data-[state=open]:slide-in-from-bottom"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-default px-4 py-3">
            <SheetTitle className={TYPE.sectionTitle}>Drafts</SheetTitle>
            <SheetClose asChild>
              <Button variant="invisible" size="icon" aria-label="Close">
                <X aria-hidden />
              </Button>
            </SheetClose>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {rows === null ? (
              <Flash
                variant="danger"
                action={
                  <Button size="small" onClick={() => router.refresh()}>
                    Try again
                  </Button>
                }
              >
                Couldn&apos;t load your drafts. Check your connection and try
                again.
              </Flash>
            ) : shown.length === 0 ? (
              <div className="flex flex-col items-center gap-2 p-8 text-center">
                <p className="text-base leading-6 font-semibold">No drafts.</p>
                <p className="text-fg-muted">
                  A new event saves itself here as you fill it in.
                </p>
                <Link
                  href="/events/new"
                  onClick={() => setOpen(false)}
                  className={buttonClass("primary", "control")}
                >
                  <Plus aria-hidden />
                  New event
                </Link>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border-muted rounded-md border border-border-default">
                  {visible.map((row) => (
                    <DraftItem
                      key={row.id}
                      row={row}
                      onContinue={() => setOpen(false)}
                      onDiscard={() => setDiscarding(row.id)}
                    />
                  ))}
                </ul>
                {!all && shown.length > FIRST && (
                  <Button className="mt-3" onClick={() => setAll(true)}>
                    Show more
                  </Button>
                )}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <DiscardDraftDialog
        id={discarding}
        onClose={() => setDiscarding(null)}
        onDiscarded={(id) => {
          setGone((all) => [...all, id]);
          setDiscarding(null);
          toast.success("Draft discarded.");
          router.refresh();
        }}
      />
    </>
  );
}

function DraftItem({
  row,
  onContinue,
  onDiscard,
}: {
  row: DraftRow;
  onContinue: () => void;
  onDiscard: () => void;
}) {
  const router = useRouter();
  const saved = new Date(row.savedAt);
  const ago = timeAgo(saved, now());
  const name = row.title || "Untitled event";
  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="min-w-0">
        <p
          className={cn(
            "truncate font-semibold",
            !row.title && "text-fg-muted",
          )}
        >
          {name}
        </p>
        <p className={cn("text-fg-muted", TYPE.small)}>
          {[row.when, `Saved ${ago === "just now" ? "a moment ago" : ago}`]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {row.calendar && (
          <p
            className={cn(
              "flex items-center gap-1.5 text-fg-muted",
              TYPE.small,
            )}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: `var(--cal-${row.calendar.color})` }}
            />
            <span className="truncate">{row.calendar.name}</span>
          </p>
        )}
      </div>
      <div className="flex gap-2 [&>*]:flex-1">
        <Button
          onClick={() => {
            onContinue();
            router.push(`/events/new?draft=${row.id}`);
          }}
        >
          Continue
        </Button>
        <Button
          variant="invisible"
          className="text-danger-fg"
          aria-label={`Discard ${name} draft`}
          onClick={onDiscard}
        >
          <Trash2 aria-hidden />
          Discard…
        </Button>
      </div>
    </li>
  );
}
