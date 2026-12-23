"use client";

import { useEffect, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { now } from "@/server/clock";
import { versions as loadVersions } from "../actions";
import { versionTime } from "../when";

type Version = Awaited<ReturnType<typeof loadVersions>>[number];

/** Each save of the post, the newest first, any of which can be put back. */
export function VersionHistory({
  postId,
  timeZone,
  busy,
  opener,
  onRestore,
  onClose,
}: {
  postId: string;
  timeZone: string;
  busy: boolean;
  /** What the focus goes back to. */
  opener: RefObject<HTMLElement | null>;
  onRestore: (version: { id: string; at: string }) => void;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let wanted = true;
    within15s(loadVersions(postId), { read: true }).then(
      (all) => wanted && setVersions(all),
      () => wanted && setVersions("failed"),
    );
    return () => {
      wanted = false;
    };
  }, [postId, attempt]);

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title="Version history"
        footer={null}
        onCloseAutoFocus={() => opener.current?.focus()}
      >
        {versions === "failed" ? (
          <Flash
            variant="danger"
            action={
              <Button
                onClick={() => {
                  setVersions(null);
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </Button>
            }
          >
            {/* Placeholder copy, not yet worded by the designer. */}
            Couldn&apos;t load the versions.
          </Flash>
        ) : (
          <ul
            aria-busy={versions === null}
            className="overflow-hidden rounded-md border border-border-default"
          >
            {versions === null && <SkeletonRows />}
            {versions?.map((v, i) => (
              <li
                key={v.id}
                className="flex min-h-11 flex-wrap items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
              >
                <span
                  className={cn("min-w-20 flex-1 tabular-nums", TYPE.itemTitle)}
                >
                  {versionTime(v.at, timeZone, now().toISOString())} · {v.by}
                </span>
                {i === 0 ? (
                  <StatusLabel variant="accent">Current</StatusLabel>
                ) : (
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => onRestore(v)}
                  >
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          Versions are kept for 90 days after the post is published.
        </p>
      </DialogContent>
    </Dialog>
  );
}
