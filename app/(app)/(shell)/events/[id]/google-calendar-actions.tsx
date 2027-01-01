"use client";

import { Calendar, CalendarPlus, Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, saved } from "@/lib/utils";
import { addToGoogleCalendar } from "../actions";

// The event page's ways into a member's own calendar, after signing up: HQ
// adding it to their Google Calendar when they've connected, or "Add to
// calendar" for them to save it themselves. The page shows a default button
// on phones and tablets and an invisible one in the right column on desktop.

type Look = { variant: "default" | "invisible"; className?: string };

/** Adds the event to the member's chosen Google calendar, for a member with adding off. */
export function AddToGoogleCalendarButton({
  id,
  variant,
  className,
}: { id: string } & Look) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const add = () =>
    start(async () => {
      if (!(await saved(addToGoogleCalendar({ id })))) {
        toast.error("Couldn't add it. Try again.");
        return;
      }
      toast.success("Added to Google Calendar.");
      router.refresh();
    });
  return (
    <Button
      variant={variant}
      busy={busy}
      onClick={add}
      className={cn("page-lg:w-full page-lg:justify-start", className)}
    >
      <Calendar aria-hidden />
      Add to Google Calendar
    </Button>
  );
}

/**
 * "Add to calendar": Google's new-event page filled in, or the event as a
 * file, for the member to save. HQ can't tell whether they did, so it stays
 * while they're signed up.
 */
export function AddToCalendarMenu({
  googleUrl,
  fileUrl,
  connectUrl,
  variant,
  className,
}: Look & {
  googleUrl: string;
  fileUrl: string;
  /** Google Calendar settings, while connecting is possible. */
  connectUrl: string | null;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={variant}
          className={cn("page-lg:w-full page-lg:justify-start", className)}
        >
          <CalendarPlus aria-hidden />
          Add to calendar
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem asChild>
          <a href={googleUrl} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden />
            Google Calendar
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          {/* The answer itself says to save the file. With `download` here,
              the browser would also save the sign-in page as one. */}
          <a href={fileUrl}>
            <Download aria-hidden />
            Apple, Outlook or another app
          </a>
        </DropdownMenuItem>
        {connectUrl && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={connectUrl}>
                <Calendar aria-hidden />
                Connect Google Calendar
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
