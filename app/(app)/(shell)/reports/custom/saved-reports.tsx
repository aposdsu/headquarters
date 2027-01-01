"use client";

import { Ellipsis, Lock, Pencil, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { SUBJECT_LABELS } from "@/lib/report-builder";
import { shortDate } from "@/lib/term-dates";
import { cn, failedText, within15s } from "@/lib/utils";
import type { SavedReport } from "@/server/report-builder";
import { remove, rename, save } from "../_builder/actions";

// The saved reports: the viewer's own and every shared one, with rename,
// share and delete on those they may change.

export function SavedReports({ reports }: { reports: SavedReport[] }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState<{
    id: string;
    name: string;
    error?: string;
  } | null>(null);
  const [deleting, setDeleting] = useState<SavedReport | null>(null);
  const [busy, startBusy] = useTransition();

  /** Runs a change and reads the list again; false when it was refused. */
  async function change(
    action: () => Promise<{ ok: boolean }>,
    failed: string,
  ) {
    try {
      const result = await within15s(action());
      if (!result.ok) throw new Error("refused");
      router.refresh();
      return true;
    } catch (error) {
      toast.error(failedText(error, failed));
      return false;
    }
  }

  const share = (r: SavedReport, shared: boolean) =>
    change(
      () =>
        save({
          id: r.id,
          name: r.name,
          subject: r.subject,
          term: r.term,
          columns: r.columns,
          filters: r.filters,
          view: r.view,
          chart: r.chart,
          shared,
        }),
      shared
        ? "Couldn't share the report."
        : "Couldn't make the report private.",
    );

  function submitRename() {
    if (!renaming) return;
    if (!renaming.name.trim()) {
      setRenaming({ ...renaming, error: "Enter a name for the report." });
      return;
    }
    startBusy(async () => {
      if (
        await change(
          () => rename(renaming.id, renaming.name),
          "Couldn't rename the report.",
        )
      ) {
        toast.success("Renamed.");
        setRenaming(null);
      }
    });
  }

  return (
    <section
      aria-labelledby="saved-reports"
      className="overflow-hidden rounded-md border border-border-default"
    >
      <h2
        id="saved-reports"
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        Saved reports
      </h2>
      {reports.length === 0 ? (
        <p className="px-4 py-3 text-fg-muted">No saved reports yet.</p>
      ) : (
        <ul>
          {reports.map((r) => {
            const Icon = r.shared ? Users : Lock;
            const who = !r.shared
              ? "Only you"
              : `Shared by ${r.mine ? "you" : r.ownerName}`;
            return (
              <li
                key={r.id}
                className="flex flex-wrap items-center gap-3 border-t border-border-muted pr-2 pl-4 first:border-t-0"
              >
                <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
                <div className="min-w-20 flex-1 py-3">
                  <Link
                    href={`/reports/${r.id}`}
                    prefetch={false}
                    className={cn(
                      "block wrap-break-word hover:underline",
                      TYPE.itemTitle,
                    )}
                  >
                    {r.name}
                  </Link>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {SUBJECT_LABELS[r.subject]} · {who} ·{" "}
                    {shortDate(r.savedOn).replace(/, \d{4}$/, "")}
                  </span>
                </div>
                {r.canChange && (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="invisible"
                        size="icon"
                        aria-label={`More for ${r.name}`}
                      >
                        <Ellipsis aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setRenaming({ id: r.id, name: r.name })}
                      >
                        <Pencil aria-hidden />
                        Rename…
                      </DropdownMenuItem>
                      {r.mine && !r.shared && (
                        <DropdownMenuItem
                          onSelect={async () => {
                            if (await share(r, true)) {
                              toast.success(
                                "Shared. Everyone with View reports can see it.",
                              );
                            }
                          }}
                        >
                          <Users aria-hidden />
                          Share with report viewers
                        </DropdownMenuItem>
                      )}
                      {r.mine && r.shared && (
                        <DropdownMenuItem
                          onSelect={async () => {
                            if (await share(r, false)) {
                              toast.success(
                                "Only you can see it now.",
                                withUndo(() => void share(r, true)),
                              );
                            }
                          }}
                        >
                          <Lock aria-hidden />
                          Make private
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => setDeleting(r)}
                        className="text-danger-fg"
                      >
                        <Trash2 aria-hidden />
                        Delete…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
      >
        {renaming && (
          <DialogContent
            title="Rename report"
            footer={
              <>
                <Button onClick={() => setRenaming(null)}>Cancel</Button>
                <Button variant="primary" busy={busy} onClick={submitRename}>
                  {busy ? "Renaming…" : "Rename"}
                </Button>
              </>
            }
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitRename();
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="font-semibold">Name</span>
                <input
                  autoFocus
                  value={renaming.name}
                  maxLength={100}
                  aria-invalid={renaming.error ? true : undefined}
                  onChange={(e) =>
                    setRenaming({ id: renaming.id, name: e.target.value })
                  }
                  className={fieldClass(renaming.error)}
                />
                {renaming.error && (
                  <span className={cn("text-danger-fg", TYPE.small)}>
                    {renaming.error}
                  </span>
                )}
              </label>
            </form>
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        {deleting && (
          <DialogContent
            title={`Delete ${deleting.name}?`}
            description={
              !deleting.shared
                ? "This can't be undone."
                : deleting.mine
                  ? "Everyone with View reports loses it. This can't be undone."
                  : `${deleting.ownerName} saved it, and everyone with View reports loses it. This can't be undone.`
            }
            footerWeight="equal"
            footer={
              <>
                <Button onClick={() => setDeleting(null)}>Cancel</Button>
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() =>
                    startBusy(async () => {
                      if (
                        await change(
                          () => remove(deleting.id),
                          "Couldn't delete the report.",
                        )
                      ) {
                        toast.success("Report deleted.");
                        setDeleting(null);
                      }
                    })
                  }
                >
                  {busy ? "Deleting…" : "Delete report"}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </section>
  );
}
