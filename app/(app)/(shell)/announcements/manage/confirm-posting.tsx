"use client";

import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type {
  AnnouncementReach,
  AnnouncementView,
} from "@/server/announcements";
import { plural } from "../../groups/parts";
import { AnnouncementRow, whenAndWho } from "../announcement-row";
import {
  BannerPreview,
  pictureWords,
  PopupPreview,
  Preview,
} from "./window-fields";

// Asks before an announcement goes to anyone: who it's for, how they hear of
// it and when, over the announcement as they'll see it.

/** What pressing the green button does. */
type Way = "post" | "schedule" | "save";

// Placeholder copy, not yet worded by the designer.
const WAYS: Record<
  Way,
  { action: string; busy: string; below: string; belowNobody: string }
> = {
  post: {
    action: "Post",
    busy: "Posting…",
    below: "Its notifications go out at once and can't be taken back.",
    belowNobody: "Nobody is notified.",
  },
  schedule: {
    action: "Schedule",
    busy: "Scheduling…",
    below:
      "Its notifications go out when it posts, to whoever it's for by then.",
    belowNobody: "Nobody would be notified as things are now.",
  },
  save: {
    action: "Save and notify",
    busy: "Saving…",
    below:
      "Only the people you added are notified, and it can't be taken back. Everyone else sees the change.",
    belowNobody: "Nobody is notified.",
  },
};

function question(way: Way, reach: AnnouncementReach) {
  // Placeholder copy, not yet worded by the designer.
  if (way === "save") {
    return `Save and notify ${plural(reach.notified, "member")}?`;
  }
  const who =
    reach.everyone && reach.members > 1
      ? `all ${reach.members.toLocaleString()} members`
      : reach.members
        ? plural(reach.members, "member")
        : "nobody";
  return way === "post" ? `Post this to ${who}?` : `Schedule this for ${who}?`;
}

export type Posting = {
  way: Way;
  /** The announcement as it will be, whoever it's from. */
  view: AnnouncementView;
  reach: AnnouncementReach;
  /** Its banner is live and Urgent, so it's pushed whatever they chose. */
  urgent: boolean;
  /** "Fri, Mar 19, 9:00 AM", for a scheduled one. */
  when?: string;
};

export function ConfirmPosting({
  posting,
  nowIso,
  timeZone,
  busy,
  back,
  onConfirm,
  onClose,
}: {
  /** What it asks about, or null while it's closed. */
  posting: Posting | null;
  nowIso: string;
  timeZone: string;
  busy: boolean;
  /** The button that closes it. */
  back: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={posting !== null}
      onOpenChange={(open) => !open && !busy && onClose()}
    >
      {posting && (
        <DialogContent
          title={question(posting.way, posting.reach)}
          description={
            WAYS[posting.way][posting.reach.notified ? "below" : "belowNobody"]
          }
          hideX={busy}
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          className="md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
          footer={
            <>
              <Button disabled={busy} onClick={onClose}>
                {back}
              </Button>
              <Button variant="primary" busy={busy} onClick={onConfirm}>
                {busy ? WAYS[posting.way].busy : WAYS[posting.way].action}
              </Button>
            </>
          }
        >
          <AsMembersSee posting={posting} nowIso={nowIso} timeZone={timeZone} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function AsMembersSee({
  posting: { way, view, reach, urgent, when },
  nowIso,
  timeZone,
}: {
  posting: Posting;
  nowIso: string;
  timeZone: string;
}) {
  const { banner, popup } = view;
  const postedAt = view.postedAt ?? view.postAt ?? nowIso;
  // One going out now or later says "Just now" when they get it.
  const row = { ...view, id: "preview", postedAt: view.postedAt ?? nowIso };
  const now = new Date(nowIso);
  return (
    // Nothing in the preview takes focus, so this does, to scroll it by key.
    <div
      tabIndex={0}
      role="group"
      // Placeholder copy, not yet worded by the designer.
      aria-label="Who it goes to, and what they see"
      className="flex flex-col gap-4"
    >
      <dl className="grid gap-x-4 gap-y-1 rounded-md border border-border-default p-4 md:grid-cols-[120px_minmax(0,1fr)]">
        <Fact term="Who it's for">
          {reach.audienceLine} · {plural(reach.members, "member")}
        </Fact>
        <Fact term="When">
          {when ?? (way === "save" ? "When you save" : "Now")}
        </Fact>
        {/* Never how many get each: for one person, that says what they chose. */}
        <Fact term="Notified">
          {reach.notified
            ? `${plural(reach.notified, "member")}, ${
                urgent
                  ? "in HQ and by push whatever they chose, and by email if they turned it on"
                  : "in HQ, and by push or email if they turned it on"
              }`
            : "Nobody"}
        </Fact>
      </dl>
      <Preview
        title="In Announcements"
        words={[
          view.poster.name,
          whenAndWho(row, now, timeZone),
          view.priority === "important" && "Important",
          view.execBoard && "Exec board",
          view.text,
          ...pictureWords(view),
        ]}
        className="p-4 max-md:p-2"
      >
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <AnnouncementRow view={row} now={now} timeZone={timeZone} />
        </ul>
      </Preview>
      {banner?.live && (
        <BannerPreview
          title="The banner"
          tone={banner.tone}
          poster={view.poster.name}
          execBoard={view.execBoard}
          text={banner.text}
        />
      )}
      {popup?.live && (
        <PopupPreview
          title="The pop-up"
          popup={{
            title: popup.title,
            text: popup.text,
            poster: view.poster,
            postedOn: format(new TZDate(postedAt, timeZone), "EEE, MMM d"),
            audienceLine: view.audienceLine,
            execBoard: view.execBoard,
            image: view.image,
            cards: popup.cards,
          }}
        />
      )}
    </div>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted max-md:mt-2 max-md:first:mt-0">{term}</dt>
      <dd className="break-words">{children}</dd>
    </>
  );
}
