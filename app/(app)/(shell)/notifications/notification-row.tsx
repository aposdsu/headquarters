"use client";

import { TZDate } from "@date-fns/tz";
import { format, isSameDay } from "date-fns";
import {
  Ban,
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarRange,
  CalendarX,
  Car,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  Clock,
  Ellipsis,
  FileText,
  Flag,
  Folder,
  Inbox,
  ListChecks,
  MapPin,
  Megaphone,
  Newspaper,
  RotateCcw,
  Shield,
  ShoppingBag,
  Trash2,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { PanelLink } from "@/components/ui/details-panel";
import { openIn, panelTarget } from "./panel-target";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusLabel } from "@/components/ui/status-label";
import { cn } from "@/lib/utils";
import { showWholeRing } from "@/lib/whole-ring";
import {
  ACTION_DONE_TEXT,
  ACTION_LABELS,
  type NotificationAction,
  type NotificationIcon,
  type NotificationItem,
} from "@/server/notifications/model";

// One notification in the list.

const ICONS: Record<NotificationIcon, LucideIcon> = {
  ban: Ban,
  bell: Bell,
  "calendar-check": CalendarCheck,
  "calendar-clock": CalendarClock,
  "calendar-plus": CalendarPlus,
  "calendar-range": CalendarRange,
  "calendar-x": CalendarX,
  car: Car,
  "check-check": CheckCheck,
  "circle-alert": CircleAlert,
  "circle-check": CircleCheck,
  "clipboard-list": ClipboardList,
  clock: Clock,
  "file-text": FileText,
  flag: Flag,
  folder: Folder,
  inbox: Inbox,
  "list-checks": ListChecks,
  "map-pin": MapPin,
  megaphone: Megaphone,
  newspaper: Newspaper,
  "rotate-ccw": RotateCcw,
  shield: Shield,
  "shopping-bag": ShoppingBag,
  "trash-2": Trash2,
  wallet: Wallet,
};

const SMALL =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";

/** The icon's color: an announcement's banner tone, or its priority, or plain. */
function iconColor(item: NotificationItem): string {
  const a = item.announcement;
  if (a?.tone === "urgent") return "text-danger-fg";
  if (a?.tone === "warning") return "text-attention-fg";
  if (a?.tone === "notice") return "text-link";
  if (a?.priority === "important") return "text-attention-fg";
  return "text-fg-muted";
}

/** "2h ago" for today, the day ("Sun, Mar 14") for earlier. */
export function whenText(createdAt: string, now: Date, timeZone: string) {
  const at = new TZDate(createdAt, timeZone);
  const here = new TZDate(now, timeZone);
  if (!isSameDay(at, here)) return format(at, "EEE, MMM d");
  const minutes = Math.floor(
    Math.max(0, here.getTime() - at.getTime()) / 60_000,
  );
  if (minutes < 1) return "Just now";
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

export function NotificationRow({
  item,
  now,
  timeZone,
  primaryAction,
  busy,
  arrived,
  onAction,
  open,
}: {
  item: NotificationItem;
  /** Its record is open in the details panel. */
  open: boolean;
  now: Date;
  timeZone: string;
  /** The one "Accept spot" that is green: the newest held spot. */
  primaryAction: boolean;
  /** One of this row's buttons is being used. */
  busy: boolean;
  /** Came in while the page was open: slides in. */
  arrived: boolean;
  onAction: (item: NotificationItem, action: NotificationAction) => void;
}) {
  const Icon = ICONS[item.icon as NotificationIcon] ?? Bell;
  const a = item.announcement;
  const important = a?.priority === "important" && a.tone === null;
  const text = item.parts.map((part, i) =>
    part.bold ? (
      <strong key={i} className="font-semibold">
        {part.text}
      </strong>
    ) : part.text.startsWith("\n") ? (
      // A part that starts with a line break is a second line, in muted text.
      <span key={i} className="block text-fg-muted">
        {part.text.slice(1)}
      </span>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
  // The row shows the ring. The app's own focus style is outside Tailwind's
  // layers, so it takes the "!" to turn it off here.
  const linkClass = "after:absolute after:inset-0 focus-visible:outline-none!";
  const sentence = !item.href ? (
    <span>{text}</span>
  ) : panelTarget(item.href) ? (
    <PanelLink
      row={item.id}
      href={item.href}
      panelHref={openIn(item.id)}
      open={open}
      className={linkClass}
      onKeyUp={(e) => showWholeRing(e, "li")}
    >
      {text}
    </PanelLink>
  ) : (
    <Link
      href={item.href}
      className={linkClass}
      onKeyUp={(e) => showWholeRing(e, "li")}
    >
      {text}
    </Link>
  );
  return (
    <li
      className={cn(
        "relative flex flex-wrap gap-2 border-t border-border-muted px-4 py-3 first:border-t-0",
        open
          ? "bg-control-hover"
          : item.isNew
            ? "bg-accent-muted"
            : "bg-canvas",
        item.href && "hover:bg-control-hover",
        // Only for the link: the buttons have rings of their own.
        "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-(--focus-ring)",
        arrived &&
          "animate-in fade-in-0 slide-in-from-top-2 [--tw-duration:var(--motion-open-duration)] [--tw-ease:var(--motion-open-ease)] motion-reduce:animate-none",
      )}
    >
      <span className="flex w-6 shrink-0 items-start justify-center pt-[9px]">
        {item.isNew && (
          <span className="size-2 rounded-full bg-accent-emphasis">
            <span className="sr-only">New</span>
          </span>
        )}
      </span>
      <Icon
        aria-hidden
        className={cn("mt-1 size-4 shrink-0", iconColor(item))}
      />
      <div className="min-w-20 flex-1 text-[0.9375rem] leading-5.5 lg:text-sm lg:leading-5">
        <p>{sentence}</p>
        <p
          className={cn(
            SMALL,
            "mt-1 flex flex-wrap items-center gap-2 text-fg-muted",
          )}
        >
          {/* bg-canvas keeps the label's contrast on a new row's tint. */}
          {important && (
            <StatusLabel variant="attention" className="bg-canvas">
              Important
            </StatusLabel>
          )}
          {a?.execBoard && (
            <StatusLabel className="bg-canvas">Exec board</StatusLabel>
          )}
          <time dateTime={item.createdAt}>
            {whenText(item.createdAt, now, timeZone)}
          </time>
        </p>
        {item.actionDone ? (
          // As tall as the buttons it replaces, so nothing below moves.
          <p className={cn(SMALL, "mt-2 flex h-7 items-center text-fg-muted")}>
            {ACTION_DONE_TEXT[item.actionDone]}
          </p>
        ) : (
          item.actions.length > 0 && (
            <div className="relative z-10 mt-2 flex flex-wrap gap-2">
              {item.actions.map((action) => (
                <Button
                  key={action}
                  size="small"
                  variant={
                    action === "accept-spot" && primaryAction
                      ? "primary"
                      : "default"
                  }
                  disabled={busy}
                  onClick={() => onAction(item, action)}
                >
                  {ACTION_LABELS[action]}
                </Button>
              ))}
            </div>
          )
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="More for this notification"
          className="relative z-10 -my-1 flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted before:absolute before:size-11 before:content-[''] hover:bg-control-hover"
        >
          <Ellipsis aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link
              href={`/settings/notifications?kind=${encodeURIComponent(item.kind)}`}
            >
              Turn off notifications like this
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
