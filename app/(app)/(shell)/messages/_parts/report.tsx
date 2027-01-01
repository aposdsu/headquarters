"use client";

import { Flag } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import {
  NOTE_LENGTH,
  REASONS,
  type Reason,
} from "@/lib/messages/report-reasons";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn, failedText } from "@/lib/utils";
import { BlockQuestion } from "../blocking/question";
import { useBlocked } from "../blocking/use-blocked";
import { useMessages, useModel } from "../context";
import type { MessagesModel } from "../model";
import type { ScreenPart, Tools } from "../part";
import { row } from "../people/list";
import { firstName } from "../words";

// Reporting someone else's message, or a group's name, photo and description,
// to the executive board and admins.

const NAME = "report";
const FORM = "report-form";

type Kept = {
  /** The messages this member has reported, by id. */
  sent: ReadonlySet<string>;
  sending: boolean;
};
const NONE: Kept = { sent: new Set(), sending: false };

const keptIn = (kept: Readonly<Record<string, unknown>>) =>
  (kept[NAME] as Kept | undefined) ?? NONE;
const keep = (model: MessagesModel, change: Partial<Kept>) =>
  model.keep(NAME, { ...keptIn(model.state.kept), ...change });

/** Learns once what they reported before, so those say "Reported". */
function LearnReported() {
  const { model, service } = useMessages();
  const known = useModel((state) => NAME in state.kept);
  useEffect(() => {
    if (!service || known) return;
    keep(model, {});
    service.reported().then(
      (ids) =>
        keep(model, {
          sent: new Set([...keptIn(model.state.kept).sent, ...ids]),
        }),
      // Reporting one again answers with the report there is.
      () => {},
    );
  }, [model, service, known]);
  return null;
}

/** What's reported: a message, or the group itself. */
type About = { chat: ChatView; message: MessageView | null };

function ask(showSheet: Tools["showSheet"], about: About) {
  showSheet({
    title: about.message ? "Report this message?" : "Report this group?",
    body: <ReportForm {...about} />,
    footer: <ReportButtons />,
  });
}

const quote = cn(
  "rounded-md border border-border-default bg-canvas-subtle px-3 py-2 wrap-anywhere",
  TYPE.body,
);

/** The edit time shown for the message and the 10 before it, as they are on screen. */
function seenOnScreen(
  model: MessagesModel,
  chat: ChatView,
  message: MessageView | null,
): Record<string, number | null> {
  if (!message) return {};
  const items = model.state.rooms[chat.chatId]?.items ?? [];
  const shown = items.filter(
    (item): item is MessageView =>
      item.kind === "message" && item.n <= message.n,
  );
  return Object.fromEntries(
    shown.slice(-11).map((item) => [item.id, item.editedAt]),
  );
}

function ReportForm({ chat, message }: About) {
  const { model, service, nameOf, says, showSheet } = useMessages();
  // One for this dialog, so trying again never makes a second report.
  const [id] = useState(() => crypto.randomUUID());
  // What the screen shows as the dialog opens: a message edited after that is
  // reported as it was here.
  const [seenEdits] = useState(() => seenOnScreen(model, chat, message));
  const [reason, setReason] = useState<Reason | "">("");
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const name = message && nameOf(message.from, chat.chatId);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (keptIn(model.state.kept).sending) return;
    if (!reason) {
      setMissing(true);
      return;
    }
    keep(model, { sending: true });
    let failure: unknown;
    const sent = await service
      ?.report({
        id,
        chatId: chat.chatId,
        messageId: message?.id ?? null,
        reason,
        note,
        seenEdits,
      })
      .catch((error: unknown) => {
        failure = error;
        return false;
      });
    keep(model, { sending: false });
    if (!sent) {
      toast.error(failedText(failure, "Couldn't send the report."));
      return;
    }
    if (message)
      keep(model, {
        sent: new Set([...keptIn(model.state.kept).sent, message.id]),
      });
    showSheet({
      title: "Report sent",
      body: (
        <p>
          The executive board and admins were told. One of them will look at it
          and may contact you.
        </p>
      ),
      footer: (
        <>
          {message && <BlockToo chat={chat} memberId={message.from} />}
          <Done />
        </>
      ),
    });
  }

  return (
    <form id={FORM} onSubmit={send} className="grid gap-4">
      <div className={quote}>
        <p className="font-semibold">{name ?? chat.name ?? "This group"}</p>
        <p className="whitespace-pre-wrap">
          {message
            ? message.gone
              ? `This message was ${message.gone}. It can still be sent with your report.`
              : message.text || says(message)
            : chat.description}
        </p>
      </div>
      <div className="grid gap-3">
        <RadioGroup<Reason | "">
          label="What's wrong?"
          value={reason}
          onChange={(next) => {
            setReason(next);
            setMissing(false);
          }}
          options={Object.entries(REASONS).map(([value, label]) => ({
            value: value as Reason,
            label,
          }))}
        />
        {missing && (
          <div role="alert">
            <FieldError id="report-reason-error">
              Choose what&apos;s wrong.
            </FieldError>
          </div>
        )}
        <div role="status" className={cn(reason === "unsafe" && quote)}>
          {reason === "unsafe" && (
            <>
              <p className="font-semibold">Help right now</p>
              <p>
                In danger: call 911. To talk to someone at any hour, about
                yourself or a friend, call or text 988.
              </p>
            </>
          )}
        </div>
      </div>
      <Field id="report-note" label="Anything they should know" optional>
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
      <p className={cn("text-fg-muted", TYPE.small)}>
        {name
          ? `The executive board and admins get this message, the 10 before it (yours included), any photos and files in them, and your name. ${firstName(name)} isn't told, even if they're on the board.`
          : "The executive board and admins get the group's name, photo and description, and your name. The group isn't told."}{" "}
        If someone is in danger, call 911.
      </p>
    </form>
  );
}

function ReportButtons() {
  const { nav } = useMessages();
  const sending = useModel((state) => keptIn(state.kept).sending);
  return (
    <>
      <Button variant="invisible" onClick={() => nav.closeSheet()}>
        Cancel
      </Button>
      <Button variant="primary" type="submit" form={FORM} busy={sending}>
        {sending ? "Sending…" : "Send report"}
      </Button>
    </>
  );
}

function Done() {
  const { nav } = useMessages();
  return (
    <Button variant="primary" onClick={() => nav.closeSheet()}>
      Done
    </Button>
  );
}

/** Offered once a message is reported, to anyone who hasn't blocked its sender. */
function BlockToo({ chat, memberId }: { chat: ChatView; memberId: string }) {
  const { nameOf, showSheet } = useMessages();
  if (useBlocked().includes(memberId)) return null;
  const { chatId } = chat;
  return (
    <Button
      onClick={() =>
        showSheet({
          Whole: () => <BlockQuestion chatId={chatId} memberId={memberId} />,
        })
      }
    >
      {`Block ${firstName(nameOf(memberId, chatId))} too`}
    </Button>
  );
}

/** On a group's page, for its name, photo and description. */
function ReportGroup({ chat }: { chat: ChatView }) {
  const { showSheet } = useMessages();
  return (
    <button
      type="button"
      onClick={() => ask(showSheet, { chat, message: null })}
      className={cn(row, "text-danger-fg")}
    >
      <Flag aria-hidden className="size-5 shrink-0" />
      Report
    </button>
  );
}

const reporting: NonNullable<ScreenPart["options"]> = ({
  chat,
  message,
  mine,
  model,
  showSheet,
}) => {
  if (mine) return [];
  const reported = keptIn(model.state.kept).sent.has(message.id);
  return [
    {
      order: 90,
      label: reported ? "Reported" : "Report",
      icon: Flag,
      danger: true,
      choose: () =>
        reported
          ? showSheet({
              title: "You reported this message",
              body: (
                <p>
                  The executive board and admins have it. One of them will look
                  at it and may contact you.
                </p>
              ),
              footer: <Done />,
            })
          : ask(showSheet, { chat, message }),
    },
  ];
};

export default {
  UnderHeader: LearnReported,
  options: reporting,
  // Its words are kept for 14 days, so deleting one doesn't get it out of a report.
  goneOptions: reporting,
  pageTabs: [
    {
      order: 30,
      name: "Settings",
      has: ({ kind, name, description, photo }) =>
        kind !== "direct" && Boolean(name || description || photo),
      Show: ReportGroup,
    },
  ],
} satisfies ScreenPart;
