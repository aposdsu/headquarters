// One device of a made-up member. It runs the app's own connection and the
// app's own screen data: only the browser around them is made up, so what this
// device shows is what the member would see.

import { createModel } from "../../../../app/(app)/(shell)/messages/model.ts";
import {
  createLive,
  type Browser,
  type Socket,
} from "../../../../lib/messages/client.ts";
import type { MessagesEvent } from "../../../../lib/messages/contract.ts";
import {
  dropExpiredTyped,
  dropTyped,
  keepTyped,
  limitTyped,
  readTyped,
} from "../../../../lib/messages/drafts.ts";
import { signToken } from "../../../../lib/messages/sign.ts";
import type { Person } from "../people.ts";
import { CALLER, HQ, type Service } from "../service.ts";
import type { Device as Left, Typed } from "./judge.ts";
import type { Timers } from "./time.ts";

/** As the page does: it says how far it has read this often at most. */
const READ_EVERY_MS = 3_000;

/** A line to the service that can be slow, go dead or be cut. */
class Line implements Socket {
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  /** Nothing gets through any more, and neither end has been told. */
  isDead = false;
  private isCut = false;
  private readonly socket: WebSocket;
  private readonly slowBy: () => number;

  constructor(address: string, protocols: string[], slowBy: () => number) {
    this.slowBy = slowBy;
    // Node takes headers here, which a browser doesn't.
    this.socket = new WebSocket(address, {
      protocols,
      headers: { Origin: HQ, "User-Agent": CALLER },
    } as unknown as string[]);
    const { socket } = this;
    const pass = <E>(event: E, to: (event: E) => void) =>
      this.later(() => {
        if (!this.isDead && !this.isCut) to(event);
      });
    socket.onopen = (event) => pass(event, (e) => this.onopen?.call(socket, e));
    socket.onmessage = (event) =>
      pass(event, (e) => this.onmessage?.call(socket, e));
    socket.onclose = (event) =>
      pass(event, (e) => this.onclose?.call(socket, e));
  }

  get readyState() {
    return this.isCut ? WebSocket.CLOSED : this.socket.readyState;
  }

  send(data: string): void {
    this.later(() => {
      if (this.isDead || this.isCut) return;
      if (this.socket.readyState === WebSocket.OPEN) this.socket.send(data);
    });
  }

  close(): void {
    // One that's dead can't say goodbye: the service has to find out.
    if (!this.isDead) this.socket.close();
  }

  /** Breaks it, and the browser notices at once. */
  cut(): void {
    if (this.isCut) return;
    this.isCut = true;
    this.socket.close();
    this.onclose?.call(this.socket, new CloseEvent("close", { code: 1006 }));
  }

  /** In order, however slow it is: each waits as long as the one before. */
  private later(run: () => void): void {
    const ms = this.slowBy();
    if (ms > 0) setTimeout(run, ms);
    else run();
  }
}

export class Device {
  readonly id: string;
  readonly who: Person;
  readonly model = createModel({ now: () => this.timers.now() });
  /** How long anything takes on its network, each way. */
  slowMs = 0;
  isVisible = true;
  isOnline = true;
  /** Whether HQ still knows them on this device. */
  isSignedIn = true;
  /** What the service said, in order. */
  readonly heard: MessagesEvent[] = [];
  /** Everything written on it, by id. */
  readonly written = new Map<string, { chatId: string; text: string }>();
  /** What the member took away themselves, or cleared by signing out. */
  private readonly let = new Map<string, "deleted" | "dropped">();

  private repeats = 0;
  private line: Line | null = null;
  private tab!: Parameters<Browser["watch"]>[0];
  private onScreen: string | null = null;
  private readTo: string | null = null;
  private stopReading: (() => void) | null = null;
  private readonly kept = new Map<string, string>();
  private readonly store = {
    getItem: (key: string) => this.kept.get(key) ?? null,
    setItem: (key: string, value: string) => void this.kept.set(key, value),
    removeItem: (key: string) => void this.kept.delete(key),
  };
  private readonly service: Service;
  private readonly timers: Timers;

  constructor(
    service: Service,
    timers: Timers,
    random: () => number,
    who: Person,
    id: string,
  ) {
    this.service = service;
    this.timers = timers;
    this.who = who;
    this.id = id;
    const { store } = this;
    const { now } = timers;
    const me = who.memberId;
    const live = createLive(me, {
      askForToken: () => this.token(),
      openSocket: (address, protocols) => {
        this.line = new Line(address, protocols, () => this.slowMs);
        this.countRepeats();
        return this.line;
      },
      now,
      random,
      after: (ms, run) => timers.after(ms, run),
      isVisible: () => this.isVisible,
      isOnline: () => this.isOnline,
      watch: (tab) => {
        this.tab = tab;
      },
      typed: {
        limit: (owner) => limitTyped(store, owner, now()),
        dropExpired: () => void dropExpiredTyped(store, now()),
        drop: () => dropTyped(store),
      },
    });
    this.model.keepTyped({
      read: () => readTyped(store, me, now()),
      keep: (typed) => keepTyped(store, me, typed, now()),
    });
    this.model.onEvent((event) => this.arrived(event));
    this.model.start(live.connect({}), me);
    this.say();
  }

  // ---- What the member does ----

  open(chatId: string | null): void {
    this.onScreen = chatId;
    this.model.open(chatId);
  }

  /** Writes and sends, and answers with the message's id. */
  write(chatId: string, text: string): string {
    const before = new Set(this.model.state.unsent.map(({ id }) => id));
    this.model.send(chatId, text);
    const { id } = this.model.state.unsent.find((one) => !before.has(one.id))!;
    this.written.set(id, { chatId, text });
    return id;
  }

  /** Deletes one that says "Not sent". */
  letGo(id: string): void {
    this.model.deleteUnsent(id);
    this.let.set(id, "deleted");
  }

  signOut(): void {
    for (const { id } of this.model.state.unsent) this.let.set(id, "dropped");
    this.isSignedIn = false;
    dropTyped(this.store);
    this.tab.signedOut();
  }

  // ---- What happens to it ----

  /** The connection breaks, and the device knows. */
  cut(): void {
    this.line?.cut();
  }

  /** The signal is gone, and nobody has noticed yet. */
  goDead(): void {
    if (this.line) this.line.isDead = true;
  }

  offline(): void {
    this.isOnline = false;
    this.goDead();
    this.tab.offline();
  }

  online(): void {
    this.isOnline = true;
    this.tab.online();
  }

  /** The phone is locked: the page is hidden, and its connection dies unseen. */
  sleep(): void {
    this.isVisible = false;
    this.say();
    this.tab.seen();
    this.goDead();
  }

  wake(): void {
    this.isVisible = true;
    this.tab.seen();
    this.say();
  }

  stop(): void {
    this.stopReading?.();
    this.model.stop();
  }

  // ---- What it shows ----

  /** Every chat with all its messages, asked for page by page as a scroll does. */
  async showAll(): Promise<Left> {
    const { model } = this;
    while (model.state.list.more) {
      const { size } = model.state.list.ids;
      model.loadMore();
      await until(
        () => model.state.list.ids.size > size || !model.state.list.more,
        `${this.id} to list more chats`,
      );
    }
    const counts = new Map(
      [...model.state.list.ids].map((chatId) => [
        chatId,
        model.state.chats[chatId]!.you.unread,
      ]),
    );
    const { unread } = model.state;
    const chats: Left["chats"][number][] = [];
    for (const [chatId, count] of counts) {
      this.open(chatId);
      const room = () => model.state.rooms[chatId];
      await until(() => room()?.load === "ready", `${this.id} to open a chat`);
      while (room()!.older !== "none") {
        await model.loadOlder(chatId);
        if (room()!.older === "failed")
          throw new Error(`${this.id} couldn't load older messages.`);
      }
      const messages = room()!.items.flatMap((item) =>
        item.kind === "message" && !item.hidden && item.gone === null
          ? [item.id]
          : [],
      );
      chats.push({ chatId, messages, unread: count });
    }
    this.open(null);
    return {
      id: this.id,
      memberId: this.who.memberId,
      chats,
      unreadChats: unread ?? NaN,
      repeats: this.repeats,
    };
  }

  /** Where everything written on it is now, given what's saved. */
  typed(isSaved: (id: string) => boolean): Typed[] {
    const { unsent } = this.model.state;
    return [...this.written.keys()].map((id): Typed => {
      const one = unsent.find((other) => other.id === id);
      const end = one
        ? one.state === "failed"
          ? "not-sent"
          : "waiting"
        : isSaved(id)
          ? "sent"
          : (this.let.get(id) ?? "gone");
      return { id, memberId: this.who.memberId, end };
    });
  }

  // ---- What the page around them does ----

  /** Says whether it's on screen, and showing Messages. */
  private say(): void {
    void this.model.ask({
      type: "visible",
      visible: this.isVisible,
      messages: true,
    });
  }

  private arrived(event: MessagesEvent): void {
    this.heard.push(event);
    const { onScreen } = this;
    if (!onScreen) return;
    const item =
      event.type === "message"
        ? event.item
        : event.type === "chat"
          ? event.items.at(-1)
          : undefined;
    if (item?.chatId !== onScreen || item.kind !== "message") return;
    this.readTo = item.id;
    this.stopReading ??= this.timers.after(READ_EVERY_MS, () => {
      this.stopReading = null;
      if (this.isVisible && this.readTo && this.onScreen === onScreen)
        this.model.read(onScreen, this.readTo);
    });
  }

  /** The screen data hides a second copy, so it's counted before it gets there. */
  private countRepeats(): void {
    const seen = new Set<string>();
    const line = this.line!;
    let passOn: Socket["onmessage"] = null;
    Object.defineProperty(line, "onmessage", {
      get: () => (passOn ? count : null),
      set: (to: Socket["onmessage"]) => {
        passOn = to;
      },
    });
    const count = (message: MessageEvent) => {
      const event = parsed(message.data);
      if (event?.type === "message") {
        if (seen.has(event.item.id)) this.repeats += 1;
        seen.add(event.item.id);
      }
      passOn?.call(line as unknown as WebSocket, message);
    };
  }

  /** What HQ answers when the page asks to be let in. */
  private async token(): Promise<Response> {
    if (!this.isOnline) throw new TypeError("There's no network.");
    if (!this.isSignedIn) return new Response(null, { status: 401 });
    const token = await signToken(
      { current: this.service.secret },
      { ...this.who, origin: HQ },
      this.timers.now(),
    );
    return Response.json({ address: this.service.address, token });
  }
}

function parsed(data: unknown): MessagesEvent | null {
  try {
    return JSON.parse(String(data)) as MessagesEvent;
  } catch {
    // "pong" is all that isn't JSON.
    return null;
  }
}

/** Waits for something that's on its way, and says what never came. */
export async function until(
  holds: () => boolean,
  what: string,
  ms = 20_000,
): Promise<void> {
  const end = performance.now() + ms;
  while (!holds()) {
    if (performance.now() > end)
      throw new Error(`Waited too long for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
