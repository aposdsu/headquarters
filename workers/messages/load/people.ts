import {
  CONNECT_PATH,
  offerProtocols,
  readEvent,
  type Command,
  type CommandOf,
  type MessagesEvent,
} from "../../../lib/messages/contract.ts";
import { signToken } from "../../../lib/messages/sign.ts";
import { CALLER, HQ, type Service } from "./service.ts";

export type Person = { memberId: string; name: string };
export type Chat = { chatId: string; people: readonly Person[] };

export const people = (count: number): Person[] =>
  Array.from({ length: count }, (_, i) => ({
    memberId: crypto.randomUUID(),
    name: `Made Up ${i + 1}`,
  }));

/** HQ saying they may use messages, which is what lets them in. */
export async function allow(
  { call }: Service,
  members: readonly Person[],
): Promise<void> {
  for (const { memberId, name } of members)
    await call("member", memberId, {
      version: 1,
      name,
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      devices: [],
      push: false,
    });
}

export async function makeChat(
  { call }: Service,
  members: readonly Person[],
): Promise<Chat> {
  const chatId = crypto.randomUUID();
  await call("chat", chatId, {
    state: {
      version: 1,
      kind: "group",
      name: "Made Up Group",
      description: null,
      photo: null,
      takesMessages: true,
      everyone: false,
      event: null,
      settings: null,
      readOnly: null,
      startedBy: members[0].memberId,
      people: members.map((one) => ({
        ...one,
        isAdmin: false,
        inChat: true,
        leftHow: null,
        gone: null,
        periods: [{ from: 0, until: null }],
        lets: [],
      })),
    },
    lines: [],
  });
  return { chatId, people: members };
}

/** One member's tab. */
export class Tab {
  closed: number | null = null;
  onEvent: (event: MessagesEvent) => void = () => {};
  onClose: (code: number) => void = () => {};
  private readonly waiting = new Map<string, (event: MessagesEvent) => void>();

  readonly who: Person;
  private readonly socket: WebSocket;

  private constructor(who: Person, socket: WebSocket) {
    this.who = who;
    this.socket = socket;
    socket.addEventListener("message", ({ data }) => {
      if (data === "pong") return;
      const read = readEvent(String(data));
      if (!read.ok) throw new Error(`Not in the contract: ${read.reason}`);
      const event = read.value;
      if ("requestId" in event && event.requestId) {
        const answer = this.waiting.get(event.requestId);
        this.waiting.delete(event.requestId);
        if (typeof answer === "function") answer(event);
      }
      this.onEvent(event);
    });
    socket.addEventListener("close", ({ code }) => {
      this.closed = code;
      this.onClose(code);
    });
  }

  static async open(
    { address, secret, now }: Service,
    who: Person,
  ): Promise<Tab> {
    const token = await signToken(
      { current: secret },
      { ...who, origin: HQ },
      now(),
    );
    // Node takes headers here, which a browser doesn't.
    const options = {
      protocols: offerProtocols(token),
      headers: { Origin: HQ, "User-Agent": CALLER },
    } as unknown as string[];
    const socket = new WebSocket(
      address.replace(/^http/, "ws") + CONNECT_PATH,
      options,
    );
    const tab = new Tab(who, socket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("A connection was refused.")),
        { once: true },
      );
    });
    return tab;
  }

  /** Sends a command, and gives its answer when it comes. */
  ask(command: Command): Promise<MessagesEvent> {
    return new Promise((resolve) => {
      this.waiting.set(command.requestId, resolve);
      this.socket.send(JSON.stringify(command));
    });
  }

  ping(): void {
    this.socket.send("ping");
  }

  close(): void {
    this.onClose = () => {};
    this.socket.close(1000);
  }
}

export const command = <T extends Command["type"]>(
  type: T,
  rest: Omit<CommandOf<T>, "type" | "requestId">,
) => ({ type, requestId: crypto.randomUUID(), ...rest }) as CommandOf<T>;
