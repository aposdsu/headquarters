"use client";

import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CodeToCopy } from "@/components/codes";
import { startsAfresh } from "@/components/starts-afresh";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { findCalendar } from "../actions";
import { CalendarForm } from "../calendar-form";
import type { CalendarFormData } from "../form-data";

// Finding a calendar someone else shares, by its ID or a link, then naming it
// for HQ.

type Found = {
  googleId: string;
  name: string;
  eventCount: number;
  public: boolean;
};

const UNREACHED = "Couldn't reach Google. Try again.";

export const FindCalendar = startsAfresh(OpenFindCalendar);

function OpenFindCalendar({
  shareWith,
  data,
  timeZone,
}: {
  /** Null while HQ's calendar account isn't set up. */
  shareWith: string | null;
  data: CalendarFormData;
  timeZone: string;
}) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const unseen = error?.startsWith("The app can't see");
  const unreached = error === UNREACHED;
  const fieldError = unseen || unreached ? undefined : error;

  async function find(event: FormEvent) {
    event.preventDefault();
    if (finding) return;
    setFinding(true);
    setError(undefined);
    try {
      const result = await within15s(findCalendar({ idOrLink: typed }), {
        read: true,
      });
      setOpenId(result.openId);
      if (result.ok) setFound(result.data);
      else if (result.error === "invalid-input") {
        setError(result.fieldErrors.idOrLink?.[0]);
      } else setError(UNREACHED);
    } catch {
      setError(UNREACHED);
    } finally {
      setFinding(false);
    }
  }

  return (
    <div>
      <h3 className="mb-4 text-base leading-6 font-semibold">
        Add subscribed calendar
      </h3>
      {found ? (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-md border border-border-default bg-canvas px-4 py-3">
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-canvas-subtle"
            >
              <CalendarDays className="size-4" />
            </span>
            <span className="min-w-20 flex-1">
              <span className={cn(TYPE.itemTitle, "block")}>{found.name}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {found.public ? "Public" : "Shared with the app"} ·{" "}
                {found.eventCount === 1
                  ? "1 event"
                  : `${found.eventCount} events`}{" "}
                in the next 6 months
              </span>
            </span>
            <Button variant="invisible" onClick={() => setFound(null)}>
              Change
            </Button>
          </div>
          <CalendarForm
            key={found.googleId}
            calendar={null}
            data={data}
            others={[]}
            timeZone={timeZone}
            subscribed={{
              googleName: found.name,
              add: { googleId: found.googleId, public: found.public },
            }}
          />
        </>
      ) : (
        <form onSubmit={find} noValidate className="flex flex-col gap-4">
          {(unseen || unreached) && (
            <Flash variant={unseen ? "attention" : "danger"}>{error}</Flash>
          )}
          <div>
            <Field
              id="calendar-link"
              label="Calendar ID or link"
              below="The calendar's owner finds its ID or public link in Google Calendar, in the calendar's settings, under Integrate calendar. An iCal address or embed code works too."
              error={fieldError}
            >
              {(props) => (
                <input
                  {...props}
                  value={typed}
                  maxLength={4000}
                  onChange={(e) => {
                    setTyped(e.target.value);
                    setError(undefined);
                  }}
                  placeholder="name@group.calendar.google.com"
                  autoComplete="off"
                  // A private iCal address has a secret in it.
                  data-never-kept
                  className={fieldClass(fieldError)}
                />
              )}
            </Field>
            {error && openId && (
              <p className={cn("mt-1", TYPE.small)}>
                <Link
                  // A subscribed one's page is reached from here too.
                  href={`/settings/chapter/calendars/${openId}`}
                  className="text-link"
                >
                  Open it
                </Link>
              </p>
            )}
          </div>
          <section className="rounded-md border border-border-default bg-canvas-subtle p-4">
            <h4 className={TYPE.itemTitle}>It has to be shared with the app</h4>
            {shareWith ? (
              <>
                <p className={cn("mt-1 mb-2 text-fg-muted", TYPE.small)}>
                  Ask its owner to make it public, or to share it with the
                  app&apos;s calendar account with See all event details:
                </p>
                <CodeToCopy
                  code={shareWith}
                  label="Copy the app's calendar address"
                />
              </>
            ) : (
              <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                Ask its owner to make it public. Sharing it with the app&apos;s
                calendar account isn&apos;t available yet, because that account
                isn&apos;t set up.
              </p>
            )}
          </section>
          <div>
            <Button type="submit" busy={finding} className="w-full md:w-auto">
              {finding ? "Finding…" : "Find calendar"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
