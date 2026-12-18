import { ChevronLeft, ChevronRight, Megaphone } from "lucide-react";
import Link from "next/link";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { bannerLead, type BannerTone } from "@/lib/announcements";
import { cn } from "@/lib/utils";

// An announcement's banner as it sits at the top of a page: its tone's
// colors, the poster's name as the lead, "Read it", the x and, with several
// live, paging. Shared by the shell's banner area, the form's live preview
// and the component examples.

/** The tone's variant: Urgent danger, Warning attention, Notice the info flash's colors. */
const VARIANT = {
  urgent: "danger",
  warning: "attention",
  notice: "info",
} as const;

export type BannerPosition = {
  /** 1-based, as "1 of 3" shows it. */
  at: number;
  of: number;
  onPrevious: () => void;
  onNext: () => void;
};

export function AnnouncementBannerStrip({
  tone,
  poster,
  execBoard,
  text,
  readItHref,
  position,
  onClose,
  className,
}: {
  tone: BannerTone;
  poster: string;
  execBoard: boolean;
  text: string;
  /** Where "Read it" goes: Announcements at this announcement. Left out, it's text only, as in the form's preview. */
  readItHref?: string;
  /** With several banners live, which one this is and how to move. */
  position?: BannerPosition;
  onClose: () => void;
  className?: string;
}) {
  const lead = bannerLead(poster, execBoard);
  return (
    <Banner
      variant={VARIANT[tone]}
      icon={Megaphone}
      onDismiss={onClose}
      paging={position && <Paging {...position} />}
      action={
        readItHref ? (
          <Link href={readItHref} className="font-medium text-link">
            Read it
          </Link>
        ) : (
          <span className="font-medium text-link">Read it</span>
        )
      }
      className={className}
    >
      <strong>{lead.bold}</strong>
      {lead.rest} {text}
    </Banner>
  );
}

/** Previous, "1 of 3" and Next; the ends are disabled. */
function Paging({ at, of, onPrevious, onNext }: BannerPosition) {
  const step = "size-10 lg:size-8";
  return (
    <>
      <Button
        variant="invisible"
        size="icon"
        aria-label="Previous banner"
        disabled={at <= 1}
        onClick={onPrevious}
        className={cn(step, "-my-2 md:-my-1")}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
        {at} of {of}
      </span>
      <Button
        variant="invisible"
        size="icon"
        aria-label="Next banner"
        disabled={at >= of}
        onClick={onNext}
        className={cn(step, "-my-2 md:-my-1")}
      >
        <ChevronRight aria-hidden />
      </Button>
    </>
  );
}
