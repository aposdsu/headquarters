import { ChevronLeft, ChevronRight, Megaphone, X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { PopupView } from "@/server/announcements";

// What an announcement's pop-up shows: the window's header and the pop-up
// itself, shared by the window members open HQ into, the form's live
// preview and the component examples.

/** The window's header: a megaphone, "News from the chapter" and the x. */
export function PopupHeader({
  title,
  close,
}: {
  /** The window's title, which names the dialog. */
  title: React.ReactNode;
  /** The x, given by the dialog it sits in. */
  close: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 p-4">
      <Megaphone aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <div className={cn("min-w-0 flex-1", TYPE.sectionTitle)}>{title}</div>
      {close}
    </div>
  );
}

/**
 * The window's footer: with several pop-ups, Previous, "1 of 3" and Next on
 * the left (the ends disabled) and Close on the right; on phones the paging
 * sits on top and Close fills the width under it.
 */
export function PopupFooter({
  paging,
  close,
}: {
  /** Which pop-up this is, when there are several. */
  paging?: {
    at: number;
    of: number;
    onPrevious: () => void;
    onNext: () => void;
  };
  /** The Close button, given by the dialog it sits in. */
  close: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 border-t border-border-default p-4 md:flex-row md:items-center",
        paging ? "md:justify-between" : "md:justify-end",
      )}
    >
      {paging && (
        <div className="flex items-center gap-2">
          <Button
            variant="invisible"
            disabled={paging.at <= 1}
            onClick={paging.onPrevious}
          >
            <ChevronLeft aria-hidden />
            Previous
          </Button>
          <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
            {paging.at} of {paging.of}
          </span>
          <Button
            variant="invisible"
            disabled={paging.at >= paging.of}
            onClick={paging.onNext}
          >
            Next
            <ChevronRight aria-hidden />
          </Button>
        </div>
      )}
      {close}
    </div>
  );
}

/** The x as the preview draws it; the dialog uses its own close button. */
export function PopupCloseMark() {
  return (
    <span className="-m-0.5 flex size-9 shrink-0 items-center justify-center rounded-md text-fg-muted md:-m-1 md:size-10 lg:size-8">
      <X aria-hidden className="size-4" />
    </span>
  );
}

/** One pop-up: its title, who posted it and when, its text, link cards and image. */
export function PopupBody({
  popup,
  titleRef,
}: {
  popup: Pick<
    PopupView,
    | "title"
    | "text"
    | "postedOn"
    | "audienceLine"
    | "execBoard"
    | "image"
    | "cards"
  > & { poster: Omit<PopupView["poster"], "id"> };
  /** Focus starts here when the window opens. */
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div>
      <h3
        ref={titleRef}
        tabIndex={-1}
        className="text-xl leading-7 font-semibold break-words outline-none lg:text-2xl lg:leading-8"
      >
        {popup.title}
      </h3>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <MemberAvatar
            initials={popup.poster.initials}
            photoUrl={popup.poster.photoUrl}
            size={24}
          />
          <p className={cn("min-w-0", TYPE.small)}>
            <span className="font-semibold">{popup.poster.name}</span>
            <span className="text-fg-muted">
              {" "}
              · {popup.postedOn} · {popup.audienceLine}
            </span>
          </p>
        </div>
        {popup.execBoard && <StatusLabel>Exec board</StatusLabel>}
      </div>
      <p className={cn("mt-4 break-words whitespace-pre-wrap", TYPE.body)}>
        {popup.text}
      </p>
      {popup.cards.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {popup.cards.map((c) => (
            <LinkPreviewCard key={c.url} preview={c.preview} />
          ))}
        </div>
      )}
      {popup.image && (
        // eslint-disable-next-line @next/next/no-img-element -- served by HQ's own checked route
        <img
          src={popup.image.url}
          alt={popup.image.description}
          className="mt-3 max-h-80 w-full rounded-md bg-canvas-subtle object-contain"
        />
      )}
    </div>
  );
}
