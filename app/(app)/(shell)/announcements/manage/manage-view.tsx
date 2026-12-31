"use client";

import { Ellipsis, Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, failedText, within15s } from "@/lib/utils";
import type { AnnouncementView } from "@/server/announcements";
import { Page } from "../../../_shell/page-frame";
import { pin, postNow, reachOf, remove } from "../actions";
import { AnnouncementsList } from "../announcements-list";
import { ConfirmPosting, type Posting } from "./confirm-posting";

type Tab = "posted" | "scheduled";

/** How many can be pinned at once. */
const MAX_PINNED = 3;

export function ManageView({
  posted,
  scheduled,
  startTab,
  nowIso,
  timeZone,
}: {
  posted: AnnouncementView[];
  scheduled: AnnouncementView[];
  startTab: Tab;
  nowIso: string;
  timeZone: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(startTab);
  const [deleting, setDeleting] = useState<AnnouncementView | null>(null);
  /** What's about to post, with the version of it that was shown. */
  const [posting, setPosting] = useState<(Posting & { seen: string }) | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (
    id: string,
    action: () => Promise<{
      ok: boolean;
      fieldErrors?: Record<string, string[] | undefined>;
    }>,
    done: string,
    failed: string,
  ) => {
    setBusy(id);
    try {
      const result = await within15s(action());
      if (!result.ok) {
        // A pin refused by the limit says why.
        const why = result.fieldErrors?.pinned?.[0];
        if (why) {
          toast.error(why);
          setBusy(null);
          return;
        }
        throw new Error("refused");
      }
      toast.success(done);
      setDeleting(null);
    } catch (error) {
      toast.error(failedText(error, failed));
    }
    setBusy(null);
  };

  /** Reads it as it's saved now, which may not be what this page loaded. */
  const showBeforePosting = async (id: string) => {
    const reach = await within15s(reachOf({ id, written: null }), {
      read: true,
    });
    if (!reach.ok) throw new Error(reach.error);
    const { view, version } = reach.data.saved!;
    if (view.postedAt) {
      toast.error("It has already been posted.");
      setPosting(null);
      router.refresh();
      return;
    }
    setPosting({
      way: "post",
      // It posts now, not at the time it was waiting for.
      view: { ...view, postAt: null },
      reach: reach.data,
      urgent: view.banner?.tone === "urgent" && view.banner.live,
      seen: version,
    });
  };

  /** Shows it as it will be, and who hears of it, before it posts. */
  const askToPost = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await showBeforePosting(id);
    } catch (error) {
      toast.error(failedText(error, "Couldn't post the announcement."));
    }
    setBusy(null);
  };

  /** Posts what was shown, or shows it again when it has changed since. */
  const postShown = async (id: string, seen: string) => {
    setBusy(id);
    try {
      const result = await within15s(postNow({ id, seen }));
      if (result.ok) {
        toast.success("Posted.");
        setPosting(null);
      } else if (result.error === "invalid-input" && result.fieldErrors.seen) {
        await showBeforePosting(id);
        toast.error(result.fieldErrors.seen[0]);
      } else throw new Error(result.error);
    } catch (error) {
      toast.error(failedText(error, "Couldn't post the announcement."));
    }
    setBusy(null);
  };

  const atLimit = posted.filter((v) => v.pinned).length >= MAX_PINNED;

  const menu = (v: AnnouncementView) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={busy === v.id}>
        <Button
          variant="invisible"
          size="icon"
          aria-label={`More for ${v.poster.name}'s announcement`}
          className="-mr-2"
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {v.postedAt && (
          <>
            <DropdownMenuItem asChild>
              <Link href={`/announcements/manage/${v.id}`}>
                <Pencil aria-hidden />
                Edit…
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!v.pinned && atLimit}
              onSelect={() =>
                void run(
                  v.id,
                  () => pin({ id: v.id, pinned: !v.pinned }),
                  v.pinned ? "Unpinned." : "Pinned.",
                  v.pinned
                    ? "Couldn't unpin the announcement."
                    : "Couldn't pin the announcement.",
                )
              }
            >
              {v.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
              {v.pinned ? "Unpin" : "Pin to top"}
            </DropdownMenuItem>
            {!v.pinned && atLimit && (
              <p className={cn("px-2 pb-1 text-fg-muted", TYPE.small)}>
                Up to {MAX_PINNED} can be pinned. Unpin one first.
              </p>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          onSelect={() => setDeleting(v)}
          className="text-danger-fg [&_svg]:text-danger-fg"
        >
          <Trash2 aria-hidden />
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const scheduledButtons = (v: AnnouncementView) => (
    <>
      <Button
        size="small"
        onClick={() => router.push(`/announcements/manage/${v.id}`)}
      >
        Edit
      </Button>
      <Button
        size="small"
        busy={busy === v.id}
        onClick={() => void askToPost(v.id)}
      >
        Post now
      </Button>
    </>
  );

  const newButton = (
    <Link
      href="/announcements/manage/new"
      className={buttonClass(
        "primary",
        "control",
        cn(wrapsLabel, "max-md:min-h-11"),
      )}
    >
      <Plus aria-hidden />
      New announcement
    </Link>
  );

  return (
    <Page
      title="Manage announcements"
      width="feed"
      actions={newButton}
      phoneActionsRow
      tabs={
        <UnderlineTabs
          label="Announcements"
          tabs={[
            { value: "posted", label: "Posted" },
            { value: "scheduled", label: "Scheduled", count: scheduled.length },
          ]}
          value={tab}
          onChange={setTab}
          className="mb-4 border-b border-border-default"
        />
      }
    >
      {tab === "posted" ? (
        <AnnouncementsList
          key="posted"
          views={posted}
          nowIso={nowIso}
          timeZone={timeZone}
          empty="No announcements yet."
          windows
          menu={menu}
        />
      ) : (
        <AnnouncementsList
          key="scheduled"
          views={scheduled}
          nowIso={nowIso}
          timeZone={timeZone}
          empty="Nothing scheduled."
          windows
          menu={menu}
          below={scheduledButtons}
        />
      )}
      <ConfirmPosting
        posting={posting}
        nowIso={nowIso}
        timeZone={timeZone}
        busy={posting !== null && busy === posting.view.id}
        back="Cancel"
        onConfirm={() => void postShown(posting!.view.id, posting!.seen)}
        onClose={() => setPosting(null)}
      />
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        {deleting && (
          <DialogContent
            title={
              deleting.postedAt
                ? "Delete this announcement?"
                : "Delete this scheduled announcement?"
            }
            description={
              deleting.postedAt
                ? "It's removed for all members."
                : "It won't post, and nobody is notified."
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={busy === deleting.id}
                  onClick={() =>
                    void run(
                      deleting.id,
                      () => remove({ id: deleting.id }),
                      "Deleted.",
                      "Couldn't delete the announcement.",
                    )
                  }
                >
                  Delete announcement
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </Page>
  );
}
