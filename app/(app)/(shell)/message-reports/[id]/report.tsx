"use client";

import {
  Ban,
  CalendarDays,
  Flag,
  MessageSquare,
  StickyNote,
  Trash2,
  User,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { refusalOf } from "@/components/refusal";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, wrapsLabel } from "@/components/ui/button";
import { useInPanel } from "@/components/ui/details-panel";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { NOTE_LENGTH } from "@/lib/messages/report-reasons";
import { cn, within15s } from "@/lib/utils";
import { Page } from "../../../_shell/page-frame";
import { Fact } from "../../group-email/parts";
import { Box } from "../../groups/parts";
import type { ShownMessage, ShownReport } from "../show";
import { TurnOnDialog } from "../turn-on-dialog";
import { ReportedFile, ReportedPhotos } from "./files";
import { close, removeMessage, reopen, turnOff, turnOn } from "./actions";

type Answer<T = unknown> =
  | { ok: true; data: { report: ShownReport; did: T } }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

type Asking =
  | { what: "close" | "remove" }
  | { what: "off" | "on"; who: ShownReport["about"][number] };

export function Report({ first }: { first: ShownReport }) {
  const [report, setReport] = useState(first);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const reportId = report.id;

  /** Null when it failed, which it says. */
  async function run<T>(action: Promise<Answer<T>>, failed: string) {
    setBusy(true);
    const answer = await within15s(action).catch(() => null);
    setBusy(false);
    if (!answer?.ok) {
      // Someone signed out is asked to sign in again instead.
      if (answer?.error !== "not-signed-in")
        toast.error((answer && refusalOf(answer)) ?? failed);
      return null;
    }
    setReport(answer.data.report);
    setAsking(null);
    return answer.data;
  }

  const { closed, about } = report;
  const cancel = (
    <DialogClose asChild>
      <Button disabled={busy}>Cancel</Button>
    </DialogClose>
  );
  // Beside Notifications: the body alone, in one column as on phones.
  const inPanel = useInPanel();
  const content = (
    <>
      <div
        className={
          inPanel
            ? "grid grid-cols-[minmax(0,1fr)] items-start gap-4"
            : "grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
        }
      >
        <div
          className={
            inPanel
              ? "flex flex-col gap-4"
              : "flex flex-col gap-4 lg:order-last"
          }
        >
          <Box title="About this report">
            <About report={report} />
          </Box>
          <Box title="Actions">
            <li className="flex flex-col gap-3 p-4">
              {about.map(
                ({ id, firstName, off }) =>
                  off && (
                    <Line key={id} icon={Ban}>
                      {`Sending is off for ${firstName} since ${off}. ${firstName} can still read messages and use the rest of the app.`}
                    </Line>
                  ),
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={closed ? "default" : "primary"}
                  busy={busy && !asking}
                  onClick={() => {
                    if (!closed) return setAsking({ what: "close" });
                    void run(
                      reopen({ reportId }),
                      "Couldn't reopen the report. Try again.",
                    );
                  }}
                >
                  {closed ? "Reopen" : "Close report"}
                </Button>
                {report.canRemove && (
                  <Button
                    variant="danger-outline"
                    className={wrapsLabel}
                    onClick={() => setAsking({ what: "remove" })}
                  >
                    <Trash2 aria-hidden />
                    Remove the message
                  </Button>
                )}
                {about.map((who) => (
                  <Button
                    key={who.id}
                    variant={who.off ? "default" : "danger-outline"}
                    className={wrapsLabel}
                    onClick={() =>
                      setAsking({ what: who.off ? "on" : "off", who })
                    }
                  >
                    {!who.off && <Ban aria-hidden />}
                    {`Turn ${who.off ? "on" : "off"} sending${report.group && (!who.off || about.length > 1) ? ` for ${who.firstName}` : ""}`}
                  </Button>
                ))}
              </div>
              {report.removed && <Line icon={Trash2}>{report.removed}</Line>}
              {about.some((who) => !who.off) && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  {`Turning off sending stops ${about.length === 1 ? about[0]!.firstName : "someone"} from writing, reacting or starting chats until someone turns it back on.`}
                </p>
              )}
            </li>
          </Box>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {closed && (
            <Flash variant="success">
              <p className="font-semibold">{`Closed by ${closed.by}.`}</p>
              {closed.note && (
                <p className="wrap-anywhere whitespace-pre-line">
                  {closed.note}
                </p>
              )}
            </Flash>
          )}
          {report.group ? (
            <Box title="Reported content">
              {report.details.map((detail) => (
                <li
                  key={detail.label}
                  className="border-border-muted px-4 py-3 wrap-anywhere not-first:border-t"
                >
                  <p className="flex flex-wrap items-center gap-x-2">
                    <b className="font-semibold">{detail.label}</b>
                    <span className={cn("text-fg-muted", TYPE.small)}>
                      {detail.set}
                    </span>
                  </p>
                  {detail.value && <p>{detail.value}</p>}
                  {detail.photo && (
                    <ReportedPhotos reportId={reportId} ids={[detail.photo]} />
                  )}
                </li>
              ))}
            </Box>
          ) : (
            <Box title="The message and the 10 before it">
              {report.days.map(({ day, messages }) => (
                <li key={day} className="pb-2">
                  <h3
                    className={cn(
                      "pt-3 pb-1 text-center font-semibold text-fg-muted",
                      TYPE.small,
                    )}
                  >
                    {day}
                  </h3>
                  <ul>
                    {messages.map((message) => (
                      <Said
                        key={message.id}
                        reportId={reportId}
                        message={message}
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </Box>
          )}
          <p className={cn("text-fg-muted", TYPE.small)}>
            {`Only the executive board and admins can open this, and the audit log records each time someone does. It's deleted on ${report.deletesOn}.`}
          </p>
        </div>
      </div>

      <Dialog
        open={asking !== null}
        onOpenChange={(open) => !open && !busy && setAsking(null)}
      >
        {asking?.what === "close" && (
          <DialogContent
            title="Close this report?"
            footer={
              <>
                {cancel}
                <Button
                  variant="primary"
                  type="submit"
                  form="close-report"
                  busy={busy}
                >
                  {busy ? "Closing…" : "Close report"}
                </Button>
              </>
            }
          >
            <form
              id="close-report"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  close({ reportId, note }),
                  "Couldn't close the report. Try again.",
                ).then((done) => done && setNote(""));
              }}
            >
              <Field
                id="closing-note"
                label="Action taken"
                optional
                hint="Only the people who can open reports see this."
              >
                {(props) => (
                  <textarea
                    {...props}
                    rows={3}
                    maxLength={NOTE_LENGTH}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className={cn(fieldClass(), "py-2")}
                  />
                )}
              </Field>
              <p className="mt-3">
                {`${report.reporter.firstName} is told that someone looked at the report, not what was done.`}
              </p>
            </form>
          </DialogContent>
        )}
        {asking?.what === "remove" && (
          <DialogContent
            title="Remove this message?"
            footer={
              <>
                {cancel}
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() =>
                    void run(
                      removeMessage({ reportId }),
                      "Couldn't remove the message. Try again.",
                    ).then((done) => {
                      if (!done) return;
                      if (done.did.removed) toast.success("Message removed.");
                      else
                        toast.info(
                          `${about.length === 1 ? about[0]!.firstName : "The sender"} had already deleted this message, so there was nothing to remove.`,
                        );
                    })
                  }
                >
                  {busy ? "Removing…" : "Remove message"}
                </Button>
              </>
            }
          >
            <p>
              {`Everyone in the chat sees “Message removed” in its place. This report keeps its copy. ${about[0]?.firstName ?? "Its writer"} sees that it was removed, and may guess that someone reported it.`}
            </p>
            <p className="mt-3">
              The audit log records that you removed it, not what it said.
            </p>
          </DialogContent>
        )}
        {asking?.what === "off" && (
          <DialogContent
            title={`Turn off sending for ${asking.who.name}?`}
            footer={
              <>
                {cancel}
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() =>
                    void run(
                      turnOff({ reportId, memberId: asking.who.id }),
                      "Couldn't turn off sending. Try again.",
                    )
                  }
                >
                  {busy ? "Turning off…" : "Turn off sending"}
                </Button>
              </>
            }
          >
            <p>
              {`${asking.who.firstName} can’t write messages, react or start chats until someone turns it back on. ${asking.who.firstName} sees that sending is off and is asked to talk to the executive board.`}
            </p>
            <p className="mt-3">
              {`${asking.who.firstName} can still read messages and use the rest of the app.`}
            </p>
          </DialogContent>
        )}
        {asking?.what === "on" && (
          <TurnOnDialog
            who={asking.who}
            busy={busy}
            onTurnOn={() =>
              void run(
                turnOn({ reportId, memberId: asking.who.id }),
                "Couldn't turn on sending. Try again.",
              )
            }
          />
        )}
      </Dialog>
    </>
  );
  return inPanel ? (
    content
  ) : (
    <Page title={report.title} width="list">
      {content}
    </Page>
  );
}

function Line({
  icon: Icon,
  children,
}: {
  icon: typeof Ban;
  children: ReactNode;
}) {
  return (
    <p className="flex gap-2">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-danger-fg" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

function About({ report }: { report: ShownReport }) {
  const { reporter, where, note } = report;
  const second = (words: string) => (
    <p className={cn("text-fg-muted", TYPE.small)}>{words}</p>
  );
  return (
    <>
      <Fact icon={Flag}>
        {report.reason}
        {second("What's wrong")}
      </Fact>
      <Fact icon={User}>
        {reporter.id ? (
          <Link href={`/members/${reporter.id}`} className="text-link">
            {reporter.name}
          </Link>
        ) : (
          reporter.name
        )}
        {second(`Reported by, ${report.when}`)}
      </Fact>
      {where && (
        <Fact icon={MessageSquare}>
          <span className="wrap-anywhere">{where.text}</span>
          {second(where.label)}
        </Fact>
      )}
      {note && (
        <Fact icon={StickyNote}>
          <span className="wrap-anywhere whitespace-pre-line">{note}</span>
          {second("Their note")}
        </Fact>
      )}
    </>
  );
}

function Said({
  reportId,
  message,
}: {
  reportId: string;
  message: ShownMessage;
}) {
  const { from, reported } = message;
  return (
    <li
      className={cn(
        "flex gap-2 px-4 py-2 wrap-anywhere",
        reported && "bg-danger-muted",
      )}
    >
      <MemberAvatar
        initials={from.initials}
        photoUrl={from.photoUrl}
        size={24}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2">
          <b className="font-semibold">{from.name}</b>
          <span className={cn("text-fg-muted", TYPE.small)}>
            {message.time}
          </span>
          {reported && (
            <StatusLabel variant="danger" className="gap-1 bg-canvas">
              Reported
            </StatusLabel>
          )}
        </p>
        {message.text && <p className="whitespace-pre-wrap">{message.text}</p>}
        {message.options.length > 0 && (
          <ul className="list-disc pl-5">
            {message.options.map((option, i) => (
              <li key={i}>{option}</li>
            ))}
          </ul>
        )}
        {message.photos.length > 0 && (
          <ReportedPhotos reportId={reportId} ids={message.photos} />
        )}
        {message.files.map((file) => (
          <ReportedFile key={file.id} reportId={reportId} file={file} />
        ))}
        {message.event && (
          <p className="flex items-center gap-2 text-fg-muted">
            <CalendarDays aria-hidden className="size-4 shrink-0" />
            Shared an event
          </p>
        )}
        {message.earlier.map((text, i) => (
          <p
            key={i}
            className={cn("whitespace-pre-wrap text-fg-muted", TYPE.small)}
          >
            {`Before the edit: ${text}`}
          </p>
        ))}
      </div>
    </li>
  );
}
