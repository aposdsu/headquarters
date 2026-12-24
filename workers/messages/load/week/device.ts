// One device of a made-up member. It runs the app's own connection and the
// app's own screen data: only the browser around them is made up, so what this
// device shows is what the member would see.

import { createModel } from "../../../../app/(app)/(shell)/messages/model.ts";
import {
  createLive,
  type Browser,
  type Socket,
} from "../../../../lib/messages/client.ts";
import {
  PING,
  type ChatItem,
  type Command,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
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

/** How long someone looks before the page says they've read it. */
const READ_AFTER_MS = 400;

/** A line to the service that can be slow, go dead or be cut. */
class Line implements Socket {
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  /** Nothing gets through any more, and neither end has been told. */
  isDead = false;
  private stateWhenItDied: number = WebSocket.CONNECTING;
  private isCut = false;
  private readonly socket: WebSocket;
  private readonly slowBy: () => number;
  private readonly used: { sent: number };
  private readonly onSend: (data: string) => void;

  constructor(
    address: string,
    protocols: string[],
    slowBy: () => number,
    used: { sent: number },
    onSend: (data: string) => void,
  ) {
    this.slowBy = slowBy;
    this.used = used;
    this.onSend = onSend;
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
    if (this.isCut) return WebSocket.CLOSED;
    // Whatever became of it, a browser that wasn't told still has it open.
    return this.isDead ? this.stateWhenItDied : this.socket.readyState;
  }

  send(data: string): void {
    this.later(() => {
      if (this.isDead || this.isCut) return;
      if (this.socket.readyState !== WebSocket.OPEN) return;
      this.used.sent += 1;
      this.onSend(data);
      this.socket.send(data);
    });
  }

  close(): void {
    // One that's dead can't say goodbye: the service has to find out.
    if (!this.isDead) this.socket.close();
  }

  die(): void {
    if (this.isDead) return;
    this.stateWhenItDied = this.readyState;
    this.isDead = true;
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
  /** What the service said, in order, when it's asked to be kept. */
  readonly heard: MessagesEvent[] = [];
  keepsHeard = false;
  /** Everything written on it, by id. */
  readonly written = new Map<string, { chatId: string; text: string }>();
  /** What the member took away themselves, or cleared by signing out. */
  private readonly let = new Map<string, "deleted" | "dropped">();

  /** What it sent and asked for, which is what a day's requests are. */
  readonly used = { connections: 0, sent: 0 };
  /** Told of each message the service saved, and how far they've read. */
  onSaved: (item: Extract<ChatItem, { kind: "message" }>) => void = () => {};
  onRead: (chatId: string, upTo: string) => void = () => {};
  /** Messages read, with their chats, that the service may not know of. */
  private readonly unsure = new Map<string, string>();
  /** The chat the service was last told is on screen. */
  private told: string | null = null;
  /** Each message sent: how often, and whether its chat was on screen then. */
  private readonly sends = new Map<string, { times: number; seen: boolean }>();
  private isLooking = true;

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
        this.used.connections += 1;
        const { used } = this;
        this.told = null;
        this.line = new Line(
          address,
          protocols,
          () => this.slowMs,
          used,
          (data) => this.sent(data),
        );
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

  /** Signs out on this tab, or hears that another in the browser did. */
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
    this.line?.die();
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

  /**
   * The phone is locked, or the page is left. Its connection is closed for it,
   * or just goes dead, which nobody hears of.
   */
  sleep({ dead = false } = {}): void {
    this.isVisible = false;
    this.say();
    this.tab.seen();
    if (dead) this.goDead();
    else this.cut();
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

  /** How it's doing, for when something never came. */
  how(): string {
    const { connection, unsent } = this.model.state;
    const states = unsent.map(({ state }) => state).join(", ") || "nothing";
    const line = this.line
      ? `line ${this.line.readyState}${this.line.isDead ? ", dead" : ""}`
      : "no line";
    return `${connection.is}, unsent: ${states}, ${line}, ${this.isVisible ? "on screen" : "hidden"}, ${this.used.connections} connections`;
  }

  // ---- What it shows ----

  /** Whether nothing it wrote is still on its way. */
  isSettled = () =>
    this.model.state.connection.is === "open" &&
    this.model.state.unsent.every(({ state }) => state === "failed");

  /**
   * Every chat with all its messages, asked for page by page as a scroll does.
   * What it showed before that has to be the end of the same.
   */
  async showAll(problem: (words: string) => void): Promise<Left> {
    const { model } = this;
    this.isLooking = false;
    const idsIn = (chatId: string) =>
      model.state.rooms[chatId]!.items.flatMap((item) =>
        item.kind === "message" && !item.hidden && item.gone === null
          ? [item.id]
          : [],
      );
    const live = this.onScreen;
    const shown =
      live && model.state.rooms[live]?.load === "ready" ? idsIn(live) : [];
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
      const room = () => model.state.rooms[chatId];
      if (!(await this.openAfresh(chatId))) {
        problem(
          `${this.id} couldn't open ${chatId}, which says ${room()?.load}: ${this.how()}`,
        );
        continue;
      }
      while (room()!.older !== "none") {
        await model.loadOlder(chatId);
        if (room()!.older === "failed")
          throw new Error(`${this.id} couldn't load older messages.`);
      }
      const messages = idsIn(chatId);
      if (
        chatId === live &&
        shown.length > 0 &&
        model.state.chats[chatId]!.you.inChat &&
        messages.slice(messages.indexOf(shown[0]!)).join() !== shown.join()
      )
        problem(`${this.id} showed ${chatId} otherwise before it was reopened`);
      for (const item of room()!.items)
        if (item.kind === "message") this.onSaved(item);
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

  /** Opens a chat, and waits for what the service says is in it now. */
  private async openAfresh(chatId: string): Promise<boolean> {
    let came = false;
    const stop = this.model.onEvent((event) => {
      if (event.type === "chat" && event.chat.chatId === chatId) came = true;
    });
    this.open(chatId);
    await until(() => came, "a chat").catch(() => {});
    stop();
    return came;
  }

  /** Where everything written on it is now, given what's saved. */
  typed(isSaved: (id: string) => boolean): Typed[] {
    const { unsent } = this.model.state;
    return [...this.written.keys()].map((id): Typed => {
      const one = this.isSignedIn && unsent.find((other) => other.id === id);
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
    const { onScreen } = this;
    if (this.keepsHeard) this.heard.push(event);
    if (event.type === "message" && event.item.kind === "message")
      this.onSaved(event.item);
    if (event.type === "sent") {
      const { messageId: id, chatId, n, at } = event;
      this.onSaved({ id, chatId, n, at, from: this.who.memberId } as Extract<
        ChatItem,
        { kind: "message" }
      >);
      // Writing in the chat on screen reads it, but not when it was already
      // saved. Sent more than once, nobody here can tell which it was.
      const { times, seen } = this.sends.get(id)!;
      if (seen && times === 1) this.onRead(chatId, id);
      else if (seen) this.unsure.set(id, chatId);
    }
    if (!onScreen) return;
    const item =
      event.type === "message"
        ? event.item
        : event.type === "chat"
          ? event.items.at(-1)
          : undefined;
    if (item?.chatId !== onScreen || item.kind !== "message") return;
    this.readTo = item.id;
    if (this.isLooking)
      this.stopReading ??= this.timers.after(READ_AFTER_MS, () => {
        this.stopReading = null;
        if (this.isVisible && this.readTo && this.onScreen === onScreen)
          void this.read(onScreen, this.readTo);
      });
  }

  private sent(data: string): void {
    if (data === PING) return;
    const command = JSON.parse(data) as Command;
    if (command.type === "open") this.told = command.chatId;
    if (command.type === "leave") this.told = null;
    if (command.type !== "send") return;
    const { messageId, chatId } = command;
    const before = this.sends.get(messageId);
    this.sends.set(messageId, {
      times: (before?.times ?? 0) + 1,
      seen: (before?.seen ?? false) || this.told === chatId,
    });
  }

  private async read(chatId: string, upTo: string): Promise<void> {
    this.unsure.set(upTo, chatId);
    const answer = await this.model.ask({ type: "read", chatId, upTo });
    // Not answered: it may have got there all the same, so it's said again later.
    if (!answer) return;
    this.unsure.delete(upTo);
    if (answer.type === "done") this.onRead(chatId, upTo);
  }

  /** Says again what the service never answered. */
  async settleReads(): Promise<void> {
    for (const [upTo, chatId] of [...this.unsure])
      await this.read(chatId, upTo);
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
