"use client";

import { CircleAlert, Clock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { ActionBar, useInPanel } from "@/components/ui/details-panel";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { approveSuggested, declineSuggested } from "../actions";
import { Status } from "./status-line";

// Where a suggested event stands, and what the member can do about it: an
// officer approves or declines it, whoever suggested it edits it. As on any
// event's page, it's the action box on desktop and the sticky bar on phones
// and tablets.

type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** What declining takes in, before the rest of the dialog's text. */
const DECLINES = {
  one: "",
  all: "This declines every date still waiting. ",
  editable:
    "This declines every date still waiting on calendars you can edit. ",
};

export function SuggestionActions({
  id,
  title,
  state,
  under,
  decide,
}: {
  id: string;
  title: string;
  state: "waiting" | "declined";
  /** Who and when, under the status on desktop. */
  under: string;
  /**
   * For an officer who can decide: whether its date has passed, so it can only
   * be declined; who hears of it, if anyone; and whether declining takes in
   * just this date, all the waiting ones, or those the officer can edit. Null
   * for everyone else, who gets "Edit event".
   */
  decide: {
    passed: boolean;
    tells: { name: string; firstName: string } | null;
    dates: "one" | "all" | "editable";
  } | null;
}) {
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  async function run<T>(
    which: "approve" | "decline",
    action: () => Promise<Result<T>>,
    done: (data: T) => string,
    fallback: string,
  ) {
    if (busy) return;
    setBusy(which);
    let result: Result<T> | null = null;
    try {
      result = await within15s(action());
    } catch {
      // A dropped or slow request: trying again is safe.
    }
    setBusy(null);
    if (result?.ok) {
      setDeclining(false);
      toast.success(done(result.data));
      return;
    }
    toast.error(
      (result && !result.ok && result.fieldErrors?.[""]?.[0]) || fallback,
    );
  }

  const waiting = state === "waiting";
  // Beside the closing queue, it's arranged as on phones, with the buttons in
  // the panel's footer.
  const inPanel = useInPanel();
  const status = (
    <Status
      icon={
        waiting ? (
          <Clock aria-hidden className="text-attention-fg" />
        ) : (
          <CircleAlert aria-hidden className="text-danger-fg" />
        )
      }
      under={
        <span className={inPanel ? "hidden" : "hidden lg:inline"}>{under}</span>
      }
    >
      {waiting ? "Waiting for approval" : "Declined"}
    </Status>
  );

  return (
    <>
      <ActionBar className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:contents">
        <div
          className={
            inPanel
              ? "contents"
              : "contents lg:order-1 lg:flex lg:flex-col lg:gap-3 lg:rounded-md lg:border lg:border-border-default lg:bg-canvas lg:p-4"
          }
        >
          {/* The flash above says it on phones and tablets, where the
              buttons need the room. */}
          <div
            className={
              !decide ? "contents" : inPanel ? "hidden" : "hidden lg:contents"
            }
          >
            {status}
          </div>
          {decide?.passed && (
            <p
              className={cn(
                "text-fg-muted",
                inPanel ? "flex-1" : "max-lg:flex-1",
                TYPE.small,
              )}
            >
              This event&apos;s date has passed.
            </p>
          )}
          {decide ? (
            <div
              className={
                inPanel ? "contents" : "contents lg:flex lg:flex-col lg:gap-2"
              }
            >
              {!decide.passed && (
                <Button
                  variant="primary"
                  size="bar"
                  busy={busy === "approve"}
                  onClick={() =>
                    run(
                      "approve",
                      () => approveSuggested({ eventId: id }),
                      ({ dates }) =>
                        dates > 1
                          ? `Approved. ${dates} dates are on the calendar.`
                          : "Approved. It's on the calendar.",
                      "Couldn't approve the event. Check your connection and try again.",
                    )
                  }
                  className={
                    inPanel
                      ? "order-2 flex-1"
                      : "order-2 flex-1 lg:order-1 lg:h-10 lg:w-full lg:flex-none lg:font-medium"
                  }
                >
                  {busy === "approve" ? "Approving…" : "Approve"}
                </Button>
              )}
              <Button
                size="bar"
                onClick={() => {
                  setReason("");
                  setDeclining(true);
                }}
                className={cn(
                  !inPanel && "lg:order-2 lg:h-10 lg:w-full lg:font-medium",
                  !decide.passed && "order-1",
                )}
              >
                Decline…
              </Button>
            </div>
          ) : (
            <Link
              href={`/events/${id}/edit`}
              className={buttonClass(
                "default",
                "bar",
                inPanel
                  ? "order-2"
                  : "order-2 lg:h-10 lg:w-full lg:font-medium",
              )}
            >
              Edit event
            </Link>
          )}
        </div>
      </ActionBar>
      {decide && (
        <Dialog open={declining} onOpenChange={setDeclining}>
          <DialogContent
            title={`Decline ${title}?`}
            description={`${DECLINES[decide.dates]}${
              decide.tells
                ? `${decide.tells.name} is notified and can change and resubmit it.`
                : "The event stays off the calendar."
            }`}
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={busy === "decline"}
                  onClick={() =>
                    run(
                      "decline",
                      () =>
                        declineSuggested({
                          eventId: id,
                          ...(reason.trim() && { reason }),
                        }),
                      () =>
                        decide.tells
                          ? `Declined. ${decide.tells.name} was told.`
                          : "Declined.",
                      "Couldn't decline the event. Check your connection and try again.",
                    )
                  }
                >
                  Decline
                </Button>
              </>
            }
          >
            <Field
              id="decline-reason"
              label="Reason"
              optional
              hint={
                decide.tells
                  ? `${decide.tells.firstName} sees it on the event and in the notification.`
                  : "It's kept with the event."
              }
            >
              {(props) => (
                <textarea
                  {...props}
                  value={reason}
                  maxLength={1000}
                  placeholder="For example, we already have a social that night."
                  onChange={(e) => setReason(e.target.value)}
                  className={cn(
                    fieldClass(),
                    "field-sizing-content h-auto max-h-[calc(8lh+18px)] min-h-[calc(3lh+18px)] py-2",
                  )}
                />
              )}
            </Field>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
