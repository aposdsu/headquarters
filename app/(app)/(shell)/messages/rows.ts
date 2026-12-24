import type { ChatItem, ChatView, MessageView } from "@/lib/messages/shapes";
import { asSent, type Unsent } from "./model";
import { sameDay } from "./words";

// A chat's messages as rows: which ones belong together, and what goes between.

const HOUR = 60 * 60_000;
/** Messages from one person this close together are one run. */
const RUN = 5 * 60_000;

/** A message to draw: one that was sent, or one that wasn't yet. */
export type Said = {
  id: string;
  from: string;
  at: number;
  text: string;
  /** What it holds, whether or not it was sent yet. */
  view: MessageView;
  /** The service has it, so something can be done with it. */
  message: MessageView | null;
  unsent: Unsent | null;
};

export type Row =
  | { kind: "day"; key: string; at: number }
  | { kind: "new"; key: string }
  | {
      kind: "line";
      key: string;
      item: Extract<ChatItem, { kind: "line" }>;
    }
  | {
      kind: "said";
      key: string;
      said: Said;
      /** The first and last of a run, which round its corners. */
      first: boolean;
      last: boolean;
    };

/**
 * The number up to which a chat needs no more marking as read: what was marked
 * already, or all of it when nothing there is new.
 */
export const readUpTo = (chat: ChatView | undefined, marked: number): number =>
  !chat || chat.you.unread > 0 || chat.you.markedUnread
    ? marked
    : Math.max(marked, chat.last?.n ?? 0);

export function rowsOf(
  items: readonly ChatItem[],
  unsent: readonly Unsent[],
  {
    me,
    newFrom,
    timeZone,
  }: {
    me: string;
    newFrom: string | null;
    timeZone: string;
  },
): Row[] {
  const all = [
    ...items.map((item) =>
      item.kind === "line"
        ? item
        : ({
            id: item.id,
            from: item.from,
            at: item.at,
            text: item.text,
            view: item,
            message: item,
            unsent: null,
          } satisfies Said),
    ),
    ...unsent.map((one): Said => ({
      id: one.id,
      from: me,
      at: one.at,
      text: one.text,
      view: asSent(one, me, items),
      message: null,
      unsent: one,
    })),
  ];
  const rows: Row[] = [];
  /** The run being drawn, until something comes between. */
  let run: Extract<Row, { kind: "said" }> | null = null;
  let before: number | null = null;
  for (const one of all) {
    if ("line" in one) {
      rows.push({ kind: "line", key: one.id, item: one });
      run = null;
      continue;
    }
    if (
      before === null ||
      one.at - before >= HOUR ||
      !sameDay(before, one.at, timeZone)
    ) {
      rows.push({ kind: "day", key: `day:${one.id}`, at: one.at });
      run = null;
    }
    if (one.id === newFrom) {
      rows.push({ kind: "new", key: "new" });
      run = null;
    }
    const joins: boolean =
      run !== null && run.said.from === one.from && one.at - run.said.at <= RUN;
    if (joins) run!.last = false;
    run = { kind: "said", key: one.id, said: one, first: !joins, last: true };
    rows.push(run);
    before = one.at;
  }
  return rows;
}
