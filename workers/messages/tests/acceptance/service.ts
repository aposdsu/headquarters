// How these tests talk to the service: the way HQ does (signed calls) and the
// way a tab does (a WebSocket that offers a token), over its real routes.
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import {
  callPath,
  offerProtocols,
  readEvent,
  type CallBody,
  type ChatState,
  type Command,
  type EventOf,
  type EventType,
  type MemberState,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { signCall, signToken } from "../../../../lib/messages/sign.ts";

/** The same made-up secret vitest.config.ts gives the service. */
export const SECRET = "made-up-secret-for-the-tests-only";
export const SECRETS = { current: SECRET };
export const HQ = "http://hq.made-up.test";
export const SERVICE = "http://messages.made-up.test";

export const chapter = () => env.CHAPTER.getByName("chapter");

export const uuid = () => crypto.randomUUID();

export type Person = { memberId: string; name: string };
export const person = (name = "Made Up Person"): Person => ({
  memberId: uuid(),
  name,
});

// ---- HQ's calls ----

export async function request(
  method: string,
  path: string,
  body?: string,
  headers?: Record<string, string>,
): Promise<Response> {
  return exports.default.fetch(SERVICE + path, {
    method,
    body,
    headers: headers ?? {},
  });
}

/** A call signed as HQ signs one. */
export async function signed(
  method: string,
  path: string,
  body: unknown,
): Promise<Response> {
  const text = JSON.stringify(body);
  const headers = await signCall(
    SECRETS,
    { method, path, body: text },
    Date.now(),
  );
  return request(method, path, text, headers);
}

async function put(path: string, body: unknown): Promise<{ version: number }> {
  const response = await signed("PUT", path, body);
  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(`PUT ${path} answered ${response.status}: ${text}`);
  }
  return JSON.parse(text) as { version: number };
}

export const memberState = (
  who: Person,
  over: Partial<MemberState> = {},
): MemberState => ({
  version: 1,
  name: who.name,
  mayUse: true,
  maySend: true,
  showSeen: true,
  showOnline: true,
  blocked: [],
  devices: [],
  push: false,
  ...over,
});

export const putMember = (who: Person, over: Partial<MemberState> = {}) =>
  put(callPath("member", who.memberId), memberState(who, over));

export const groupState = (
  people: Person[],
  over: Partial<ChatState> = {},
): ChatState => ({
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
  people: people.map((one) => ({
    memberId: one.memberId,
    name: one.name,
    isAdmin: false,
    inChat: true,
    leftHow: null,
    gone: null,
    periods: [{ from: 1_000, until: null }],
    lets: [],
  })),
  ...over,
});

export const putSettings = (body: CallBody<"settings">) =>
  put(callPath("settings"), body);

/** A group chat of these people, sent the way HQ sends one. */
export async function makeChat(
  people: Person[],
  over: Partial<ChatState> = {},
): Promise<string> {
  const chatId = uuid();
  for (const one of people) await putMember(one);
  await put(callPath("chat", chatId), {
    state: groupState(people, over),
    lines: [],
  });
  return chatId;
}

// ---- A tab's connection ----

export function upgrade(
  protocols: string[] | null,
  origin: string | null,
): Promise<Response> {
  const headers: Record<string, string> = { Upgrade: "websocket" };
  if (protocols) headers["Sec-WebSocket-Protocol"] = protocols.join(", ");
  if (origin !== null) headers.Origin = origin;
  return request("GET", "/v1/connect", undefined, headers);
}

export const tokenFor = (who: Person, origin = HQ, at = Date.now()) =>
  signToken(SECRETS, { ...who, origin }, at);

const open: Tab[] = [];

export class Tab {
  readonly events: MessagesEvent[] = [];
  /** Set once the connection has closed. */
  closed: number | null = null;
  private heard: (() => void)[] = [];

  constructor(
    readonly who: Person,
    readonly socket: WebSocket,
  ) {
    socket.addEventListener("message", (message) => {
      const read = readEvent(String(message.data));
      if (!read.ok) {
        throw new Error(`Not an event of the contract: ${read.reason}`);
      }
      this.events.push(read.value);
      for (const listener of this.heard.splice(0)) listener();
    });
    socket.addEventListener("close", (event) => {
      this.closed = event.code;
      for (const listener of this.heard.splice(0)) listener();
    });
  }

  send(command: Command): void {
    this.socket.send(JSON.stringify(command));
  }

  /** The first event of this type that fits, once it has arrived. */
  async next<T extends EventType>(
    type: T,
    fits: (event: EventOf<T>) => boolean = () => true,
  ): Promise<EventOf<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `No "${type}" arrived. Closed: ${this.closed}. Arrived: ${JSON.stringify(this.events)}`,
            ),
          ),
        4_000,
      );
    });
    try {
      for (;;) {
        const found = this.events.find(
          (event) => event.type === type && fits(event as EventOf<T>),
        );
        if (found) return found as EventOf<T>;
        await Promise.race([
          new Promise<void>((resolve) => this.heard.push(resolve)),
          late,
        ]);
      }
    } finally {
      clearTimeout(timer ?? null);
    }
  }

  /** Sends a command and waits for the answer that names it. */
  async ask(command: Command): Promise<MessagesEvent> {
    const answers = () =>
      this.events.find(
        (event) =>
          "requestId" in event && event.requestId === command.requestId,
      );
    this.send(command);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `"${command.type}" got no answer. Closed: ${this.closed}.`,
            ),
          ),
        4_000,
      );
    });
    try {
      for (;;) {
        const answer = answers();
        if (answer) return answer;
        await Promise.race([
          new Promise<void>((resolve) => this.heard.push(resolve)),
          late,
        ]);
      }
    } finally {
      clearTimeout(timer ?? null);
    }
  }

  /**
   * Returns once everything the service sent this tab before now has arrived:
   * it asks something that's always refused, and waits for the refusal.
   */
  async caughtUp(): Promise<void> {
    await this.ask({
      type: "send",
      requestId: uuid(),
      chatId: uuid(),
      messageId: uuid(),
      text: "are we there",
    });
  }

  messages() {
    return this.events.flatMap((event) =>
      event.type === "message" && event.item.kind === "message"
        ? [event.item]
        : [],
    );
  }
}

export async function connect(who: Person): Promise<Tab> {
  const response = await upgrade(offerProtocols(await tokenFor(who)), HQ);
  const socket = response.webSocket;
  if (response.status !== 101 || !socket) {
    throw new Error(`The connection was refused: ${response.status}`);
  }
  const tab = new Tab(who, socket);
  socket.accept();
  open.push(tab);
  return tab;
}

export function closeTabs(): void {
  for (const tab of open.splice(0)) {
    if (tab.closed === null) tab.socket.close(1000);
  }
}

export function sendCommand(chatId: string, text: string, messageId = uuid()) {
  return {
    type: "send",
    requestId: uuid(),
    chatId,
    messageId,
    text,
  } satisfies Command;
}

// ---- What the object holds ----

export function inObject<T>(run: (state: DurableObjectState) => T): Promise<T> {
  return runInDurableObject(chapter(), (_, state) => run(state));
}

/** Every row of every table of ours, so a test can say nothing changed. */
export function everything(): Promise<Record<string, unknown[]>> {
  return inObject((state) => {
    const names = state.storage.sql
      .exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
         AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name`,
      )
      .toArray()
      .map((row) => row.name);
    return Object.fromEntries(
      names.map((name) => [
        name,
        state.storage.sql.exec(`SELECT * FROM "${name}"`).toArray(),
      ]),
    );
  });
}

/** How many saved messages hold these words. */
export async function savedWith(words: string): Promise<number> {
  const rows = (await everything()).messages ?? [];
  return rows.filter((row) => JSON.stringify(row).includes(words)).length;
}
