import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { Mocks } from "@/server/mocks/index";
import {
  addToOthers,
  answerAsGuest,
  changeCalendar,
  deleteFromOthers,
} from "./actions";

// What the mock of the chapter's own calendars holds, with what people do to it
// in Google: a guest answers, someone deletes a calendar, an owner adds an event.

const ANSWERS = {
  accepted: "Yes",
  declined: "No",
  tentative: "Maybe",
  needsAction: "No answer",
} as const;

const WHY = {
  invited: "invited to",
  changed: "told of a change to",
  cancelled: "told that it's off:",
  shared: "shown the calendar",
} as const;

export async function ChapterCalendars({
  mock,
  at,
}: {
  mock: Mocks["chapterCalendars"];
  at: (time: Date) => string;
}) {
  const [calendars, emails, others] = await Promise.all([
    mock.calendars(),
    mock.emails(),
    mock.others(),
  ]);
  return (
    <>
      <h3 className="font-semibold">Calendars HQ made</h3>
      {calendars.length === 0 && <p>None yet.</p>}
      <ul className="flex flex-col gap-4">
        {calendars.map((calendar) => (
          <li
            key={calendar.id}
            aria-label={calendar.name}
            className="flex flex-col gap-2"
          >
            <p>
              <strong>{calendar.name}</strong>, of {calendar.owner},{" "}
              {calendar.isPublic ? "anyone can read it" : "private"}
              {calendar.sharedWith.length > 0 &&
                `, shared with ${calendar.sharedWith.join(", ")}`}
              {calendar.state === "hidden" && ", HQ can't see it"}
              {calendar.state === "deleted" && ", deleted"}
            </p>
            {calendar.state !== "deleted" && (
              <div className="flex flex-wrap gap-3">
                <Act
                  action={changeCalendar}
                  fields={{ calendar: calendar.id, change: "delete" }}
                  aria-label={`Delete ${calendar.name} in Google`}
                >
                  Delete it in Google
                </Act>
                <Act
                  action={changeCalendar}
                  fields={{
                    calendar: calendar.id,
                    change: calendar.state === "hidden" ? "show" : "hide",
                  }}
                  aria-label={`${calendar.state === "hidden" ? "Show" : "Hide"} ${calendar.name}`}
                >
                  {calendar.state === "hidden"
                    ? "Let HQ see it again"
                    : "Hide it from HQ"}
                </Act>
              </div>
            )}
            <ul className="flex flex-col gap-2 pl-4">
              {calendar.events.map((event) => (
                <li key={event.id} aria-label={event.title}>
                  <p>
                    {event.title}, {at(new Date(event.start))} UTC
                    {event.deleted && ", deleted or moved away"}
                  </p>
                  {!event.deleted &&
                    event.guests.map((guest) => (
                      <div
                        key={guest.email}
                        role="group"
                        aria-label={guest.email}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span>
                          {guest.email}: {ANSWERS[guest.answer]}
                        </span>
                        {(["accepted", "declined", "tentative"] as const).map(
                          (answer) => (
                            <Act
                              key={answer}
                              action={answerAsGuest}
                              fields={{
                                calendar: calendar.id,
                                event: event.id,
                                email: guest.email,
                                answer,
                              }}
                              aria-label={`Answer ${ANSWERS[answer]} as ${guest.email}`}
                            >
                              {ANSWERS[answer]}
                            </Act>
                          ),
                        )}
                      </div>
                    ))}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">Who Google emailed</h3>
      <p>
        An address that starts with &quot;no-google&quot; is of someone who
        doesn&apos;t use Google Calendar.
      </p>
      {emails.length === 0 && <p>Nobody yet.</p>}
      <ul aria-label="Who Google emailed" className="flex flex-col gap-1">
        {emails.map((email) => (
          <li key={email.id}>
            {email.to}, {WHY[email.why]} {email.title || email.calendar}{" "}
            <span className="text-fg-muted">{at(email.at)} UTC</span>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">Calendars others share with HQ</h3>
      <ul className="flex flex-col gap-4">
        {others.map((calendar) => (
          <li
            key={calendar.id}
            aria-label={calendar.name}
            className="flex flex-col gap-2"
          >
            <p>
              <strong>{calendar.name}</strong>,{" "}
              {calendar.isPublic ? "anyone can read it" : "private"}. Its
              address: <code>{calendar.id}</code>
            </p>
            <form
              action={addToOthers}
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="calendar" value={calendar.id} />
              <label className="flex flex-col gap-1">
                Title
                <input
                  name="title"
                  className="h-9 rounded-md border border-border-default px-2"
                />
              </label>
              <Button type="submit" size="small">
                Its owner adds an event tomorrow
              </Button>
            </form>
            <ul className="flex flex-col gap-2 pl-4">
              {calendar.added.map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-center gap-3"
                >
                  <span>
                    {event.title}, {at(new Date(event.start))} UTC
                    {event.deleted && ", deleted"}
                  </span>
                  {!event.deleted && (
                    <Act
                      action={deleteFromOthers}
                      fields={{ calendar: calendar.id, event: event.id }}
                      aria-label={`Delete ${event.title} from ${calendar.name}`}
                    >
                      Delete it there
                    </Act>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}

/** One button that sends these fields. */
function Act({
  action,
  fields,
  children,
  ...button
}: {
  action: ComponentProps<"form">["action"];
  fields: Record<string, string>;
  children: ReactNode;
  "aria-label": string;
}) {
  return (
    <form action={action}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="small" {...button}>
        {children}
      </Button>
    </form>
  );
}
