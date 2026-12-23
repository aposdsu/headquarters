// What this tab knows of the events in its chats, and the one about to be sent.
// A card says when it comes on screen; the ones that come together are read
// together, and one that was read lately isn't read again.

import {
  EVENTS_AT_ONCE,
  type SharedEvent,
  type SharedEventsLine,
} from "@/lib/messages/shared-event";

export const ADDRESS = "/api/messages/events";
/** An answer older than this is read again when its card comes back on screen. */
const FRESH_MS = 5 * 60_000;
/** Cards this close together go in one request. */
const TOGETHER_MS = 30;

export type Known = {
  /** Null when there's nothing to show but the link. */
  event: (SharedEvent & { overlaps?: string }) | null;
  /** When it was read; null when it couldn't be, so the next look tries again. */
  readAt: number | null;
};

/** The event that goes with what's being written in a chat. */
export type Attached = {
  id: string;
  title: string | null;
  /** The address it was pasted as, which comes back when it's taken off. */
  address: string | null;
  /** Someone in the chat can't see it. */
  someCannot: boolean;
};

export type EventCards = ReturnType<typeof createEventCards>;

export function createEventCards({
  now = Date.now,
  read = (address: string) => fetch(address),
}: {
  now?: () => number;
  read?: (address: string) => Promise<Response>;
} = {}) {
  let known: Readonly<Record<string, Known>> = {};
  let attached: Readonly<Record<string, Attached>> = {};
  /** Addresses someone chose to send as plain links, by chat. */
  const plain = new Map<string, Set<string>>();
  /** The chat an event is being chosen for, and what to look for. */
  let choosing: { chatId: string; search: string } | null = null;
  const wanted = new Set<string>();
  const reading = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };

  function learn(news: Record<string, Known>) {
    known = { ...known, ...news };
    changed();
  }

  async function ask(ids: readonly string[]) {
    const settled = new Set<string>();
    try {
      const response = await read(`${ADDRESS}?ids=${ids.join(",")}`);
      if (!response.ok || !response.body) throw new Error("No answer.");
      for await (const line of linesOf(response.body)) {
        const said = JSON.parse(line) as SharedEventsLine;
        if ("events" in said) {
          const found = new Map(said.events.map((e) => [e.id, e]));
          for (const id of ids) {
            settled.add(id);
            reading.delete(id);
          }
          const readAt = now();
          learn(
            Object.fromEntries(
              ids.map((id) => [id, { event: found.get(id) ?? null, readAt }]),
            ),
          );
        } else {
          learn(
            Object.fromEntries(
              Object.entries(said.overlaps).flatMap(([id, overlaps]) => {
                const one = known[id];
                return one?.event
                  ? [[id, { ...one, event: { ...one.event, overlaps } }]]
                  : [];
              }),
            ),
          );
        }
      }
    } catch {
      // What was known stays. With nothing known, the link shows.
      const missed = ids.filter((id) => !settled.has(id));
      for (const id of missed) reading.delete(id);
      learn(
        Object.fromEntries(
          missed.map((id) => [
            id,
            { event: known[id]?.event ?? null, readAt: null },
          ]),
        ),
      );
    }
  }

  function askForWanted() {
    timer = null;
    const ids = [...wanted];
    wanted.clear();
    for (const id of ids) reading.add(id);
    for (let i = 0; i < ids.length; i += EVENTS_AT_ONCE)
      void ask(ids.slice(i, i + EVENTS_AT_ONCE));
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: (id: string): Known | undefined => known[id],
    /** Its card came on screen. */
    look(id: string) {
      const readAt = known[id]?.readAt ?? null;
      if (reading.has(id) || (readAt !== null && now() - readAt < FRESH_MS))
        return;
      wanted.add(id);
      timer ??= setTimeout(askForWanted, TOGETHER_MS);
    },
    /** Reads it again, whenever it was last read. */
    lookAgain(id: string) {
      if (known[id]) known = { ...known, [id]: { ...known[id], readAt: null } };
      this.look(id);
    },
    /** What the member just did shows at once, without asking again. */
    put(event: SharedEvent) {
      learn({
        [event.id]: { event, readAt: known[event.id]?.readAt ?? now() },
      });
    },

    attachedTo: (chatId: string): Attached | null => attached[chatId] ?? null,
    attach(chatId: string, one: Attached | null) {
      const { [chatId]: _, ...others } = attached;
      attached = one ? { ...others, [chatId]: one } : others;
      changed();
    },
    isPlain: (chatId: string, address: string) =>
      plain.get(chatId)?.has(address) ?? false,
    keepPlain(chatId: string, address: string) {
      plain.set(chatId, new Set([...(plain.get(chatId) ?? []), address]));
    },
    /** What was written went, so an address pasted next is a new one. */
    wrote(chatId: string) {
      plain.delete(chatId);
    },

    get choosing() {
      return choosing;
    },
    choose(next: { chatId: string; search: string } | null) {
      choosing = next;
      changed();
    },

    /** Forgets everything, when Messages leaves the page. */
    clear() {
      if (timer) clearTimeout(timer);
      timer = null;
      known = {};
      attached = {};
      plain.clear();
      wanted.clear();
      choosing = null;
      changed();
    },
  };
}

/** A body's lines, each as soon as it's there. */
async function* linesOf(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    rest += decoder.decode(value, { stream: !done });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) yield line;
    if (done) break;
  }
  if (rest) yield rest;
}

/** This tab's. */
export const eventCards = createEventCards();
