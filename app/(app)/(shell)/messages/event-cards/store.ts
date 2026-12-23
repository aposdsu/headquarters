// What this tab knows of the events in its chats. A card says when it comes on
// screen; the ones that come together are read together, and one that was read
// lately isn't read again.

import {
  EVENTS_AT_ONCE,
  type SharedEvent,
  type SharedEventsLine,
} from "@/lib/messages/shared-event";

export const ADDRESS = "/api/messages/events";
/** A request that takes longer than this has failed. */
export const inTime = () => AbortSignal.timeout(15_000);
/** An answer older than this is read again when its card comes back on screen. */
const FRESH_MS = 5 * 60_000;
/** Cards that come no further apart than this go in one request. */
const TOGETHER_MS = 100;

export type Known = {
  /** Null when there's nothing to show but the link. */
  event: (SharedEvent & { overlaps?: string }) | null;
  /** When it was read; null when it couldn't be, so the next look tries again. */
  readAt: number | null;
};

export function createEventCards({
  now = Date.now,
  read = (address: string) => fetch(address, { signal: inTime() }),
}: {
  now?: () => number;
  read?: (address: string) => Promise<Response>;
} = {}) {
  let known: Readonly<Record<string, Known>> = {};
  const wanted = new Set<string>();
  const reading = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Goes up when the store is cleared, so an answer to an older read is ignored. */
  let cleared = 0;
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
    const began = cleared;
    try {
      const response = await read(`${ADDRESS}?ids=${ids.join(",")}`);
      if (!response.ok || !response.body) throw new Error("No answer.");
      for await (const line of linesOf(response.body)) {
        if (began !== cleared) return;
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
      if (began !== cleared) return;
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
      if (timer) clearTimeout(timer);
      if (wanted.size === EVENTS_AT_ONCE) askForWanted();
      else timer = setTimeout(askForWanted, TOGETHER_MS);
    },
    /** Reads it again, whenever it was last read. */
    lookAgain(id: string) {
      if (known[id]) known = { ...known, [id]: { ...known[id], readAt: null } };
      this.look(id);
    },
    /** What the member just did shows at once, without asking again. */
    put(event: SharedEvent) {
      const one = known[event.id];
      // One it doesn't have was there before the store was cleared.
      if (one) learn({ [event.id]: { ...one, event } });
    },

    /** Forgets everything, when Messages leaves the page. */
    clear() {
      if (timer) clearTimeout(timer);
      timer = null;
      cleared++;
      known = {};
      wanted.clear();
      reading.clear();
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
