import type { Refusal } from "@/lib/messages/contract";
import { LIMITS } from "@/lib/messages/shapes";
import type { MessagesModel, State } from "../model";
import { make, sorted, type Chosen, type Made } from "./choose";
import { forget, remember, rename } from "./known";
import { askForPlaces, upload, type Place } from "./upload";

// The photos and files that go with what's being written in each chat. The
// model keeps what's drawn of them; the files themselves stay in here.

export type Waiting = {
  /** The same while it's tried again. */
  key: string;
  /** What the message names it by: another each time it's tried. */
  id: string;
  kind: "photo" | "file";
  name: string;
  state: "making" | "uploading" | "ready" | "failed";
  /** How much has gone, from 0 to 1. */
  part: number;
};

type InChat = {
  items: readonly Waiting[];
  /** Why some of what was just chosen isn't there. */
  says: string | null;
  /** The service takes none now. `until` is when it does again. */
  refused: { why: Refusal; until?: number } | null;
};

const KEPT = "files";
const NOTHING: InChat = { items: [], says: null, refused: null };
type All = Readonly<Record<string, InChat>>;
const all = (state: State) => (state.kept[KEPT] ?? {}) as All;

export const waitingIn = (state: State, chatId: string): InChat =>
  all(state)[chatId] ?? NOTHING;

/** Whether what's written has to wait for them. */
export const holdsSend = (state: State, chatId: string): boolean =>
  waitingIn(state, chatId).items.some((item) => item.state !== "ready");

/** The service takes no photo or file at all now, which one line says. */
const TAKES_NONE: readonly Refusal[] = ["space-full", "files-day-limit"];

type Held = {
  chosen: Chosen;
  made?: Made;
  /** The id that has a place with the service, once one does. */
  placed?: string;
  stop: AbortController;
};

export function createWaiting(model: MessagesModel) {
  const held = new Map<string, Held>();

  function keep(chatId: string, change: Partial<InChat>) {
    const now = { ...waitingIn(model.state, chatId), ...change };
    model.keep(KEPT, { ...all(model.state), [chatId]: now });
  }
  function change(chatId: string, key: string, to: Partial<Waiting>) {
    // Taken off meanwhile.
    if (!held.has(key)) return;
    const { items } = waitingIn(model.state, chatId);
    keep(chatId, {
      items: items.map((item) =>
        item.key === key ? { ...item, ...to } : item,
      ),
    });
  }

  /** Takes it off, with what this page has of it. */
  function drop(chatId: string, key: string) {
    const { items } = waitingIn(model.state, chatId);
    const item = items.find((one) => one.key === key);
    if (!item) return;
    held.get(key)?.stop.abort();
    held.delete(key);
    forget(item.id);
    keep(chatId, { items: items.filter((one) => one !== item) });
  }

  async function send(chatId: string, key: string, id: string, place: Place) {
    const one = held.get(key);
    if (!one) return;
    one.placed = id;
    try {
      await upload(model, one.made!, place, one.stop, (part) =>
        change(chatId, key, { part }),
      );
      change(chatId, key, { state: "ready", part: 1 });
    } catch {
      change(chatId, key, { state: "failed" });
    }
  }

  /** Asks for a place for each of these that's still wanted, and sends them. */
  async function place(chatId: string, keys: readonly string[]) {
    const items = waitingIn(model.state, chatId).items.filter(
      ({ key }) => keys.includes(key) && held.get(key)?.made,
    );
    if (items.length === 0) return;
    const answer = await askForPlaces(
      model,
      chatId,
      items.map(({ key, id }) => {
        const { made, placed } = held.get(key)!;
        return { id, made: made!, insteadOf: placed };
      }),
    );
    if (!answer.ok) {
      const { why, until } = answer;
      if (why && TAKES_NONE.includes(why)) {
        for (const { key } of items) drop(chatId, key);
        return keep(chatId, { refused: { why, until } });
      }
      for (const { key } of items) change(chatId, key, { state: "failed" });
      return;
    }
    for (const { key, id } of items) {
      const where = answer.places.get(id);
      if (where) void send(chatId, key, id, where);
      else change(chatId, key, { state: "failed" });
    }
  }

  return {
    /** Puts these with what's being written. */
    async add(chatId: string, files: readonly File[]) {
      if (files.length === 0) return;
      const { items } = waitingIn(model.state, chatId);
      const { chosen, says } = sorted(files, LIMITS.files - items.length);
      const added = chosen.map((one): Waiting => {
        const key = crypto.randomUUID();
        held.set(key, { chosen: one, stop: new AbortController() });
        const { kind, file } = one;
        const id = crypto.randomUUID();
        return { key, id, kind, name: file.name, state: "making", part: 0 };
      });
      keep(chatId, {
        items: [...items, ...added],
        says: says.join(" ") || null,
        refused: null,
      });
      // One after the other: a phone hasn't the memory for ten at once.
      for (const { key, id } of added) {
        const one = held.get(key);
        if (!one) continue;
        const made = await make(one.chosen);
        // Taken off while it was being made.
        if (!held.has(key)) continue;
        if ("says" in made) {
          drop(chatId, key);
          const { says: before } = waitingIn(model.state, chatId);
          keep(chatId, { says: [before, made.says].filter(Boolean).join(" ") });
          continue;
        }
        one.made = made;
        const preview = made.small ? URL.createObjectURL(made.small.blob) : "";
        remember({ id, ...made.about }, preview);
        change(chatId, key, { state: "uploading" });
      }
      await place(
        chatId,
        added.map(({ key }) => key),
      );
    },
    /** An address is good for one try, so it's asked for again under a new id. */
    async again(chatId: string, key: string) {
      const one = held.get(key);
      const { items } = waitingIn(model.state, chatId);
      const item = items.find((other) => other.key === key);
      if (!one?.made || item?.state !== "failed") return;
      one.stop = new AbortController();
      const id = crypto.randomUUID();
      rename(item.id, id);
      change(chatId, key, { id, state: "uploading", part: 0 });
      await place(chatId, [key]);
    },
    remove(chatId: string, key: string) {
      drop(chatId, key);
      keep(chatId, { says: null });
    },
    /** They went with a message, which still shows this page's copies of them. */
    sent(chatId: string) {
      for (const { key } of waitingIn(model.state, chatId).items)
        held.delete(key);
      keep(chatId, NOTHING);
    },
    /** The page is going, or only hidden: what's still on its way can be tried again. */
    stop() {
      for (const { stop } of held.values()) stop.abort();
    },
  };
}
export type Files = ReturnType<typeof createWaiting>;

const made = new WeakMap<MessagesModel, Files>();
/** What puts files with a message, one for each model. */
export function filesOf(model: MessagesModel): Files {
  const files = made.get(model) ?? createWaiting(model);
  made.set(model, files);
  return files;
}
