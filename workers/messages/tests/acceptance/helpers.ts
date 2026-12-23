// What the history, reading and access tests share on top of service.ts: a
// clock they move by hand, chat states with each person's own periods, and the
// commands a screen sends, each checked for the answer it should get.
import { reset, runDurableObjectAlarm } from "cloudflare:test";
import { expect, vi } from "vitest";
import {
  callPath,
  offerProtocols,
  type ChatPerson,
  type ChatState,
  type Command,
  type EventOf,
  type EventType,
  type Line,
  type MemberState,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  closeTabs,
  HQ,
  putMember,
  sendCommand,
  signed,
  Tab,
  upgrade,
  uuid,
  type Person,
} from "./service.ts";

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---- The clock ----

let base = 0;

/**
 * Takes over the date, a day or more ahead of the real one, so an alarm the
 * object sets never comes round by itself: a test runs it when it wants to.
 */
export function startClock(): number {
  return clockFrom(Math.ceil(Date.now() / DAY) * DAY + DAY + 12 * HOUR);
}

/**
 * Takes over the date from the real time now, for what's compared with times
 * the runtime stamps itself, like when a ping last arrived.
 */
export const startClockNow = () => clockFrom(Date.now());

function clockFrom(time: number): number {
  vi.useFakeTimers({ toFake: ["Date"] });
  base = time;
  vi.setSystemTime(base);
  return base;
}

/** Sets the clock this long after where it started. */
export const clock = (after: number) => vi.setSystemTime(base + after);
export const tick = (by = SECOND) => vi.setSystemTime(Date.now() + by);

// ---- Setting up and clearing away ----

const tabs: Tab[] = [];
const sockets: WebSocket[] = [];

export async function begin(): Promise<void> {
  await reset();
}

export function end(): void {
  closeTabs();
  for (const tab of tabs.splice(0)) {
    if (tab.closed === null) tab.socket.close(1000);
  }
  for (const socket of sockets.splice(0)) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1000);
  }
  vi.useRealTimers();
}

// ---- States from HQ ----

export type Period = ChatPerson["periods"][number];

export const seat = (
  who: Person,
  over: Partial<ChatPerson> = {},
): ChatPerson => ({
  memberId: who.memberId,
  name: who.name,
  isAdmin: false,
  inChat: true,
  leftHow: null,
  gone: null,
  periods: [{ from: 1_000, until: null }],
  lets: [],
  ...over,
});

export const chatOf = (
  people: ChatPerson[],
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
  people,
  ...over,
});

export async function putChat(
  chatId: string,
  state: ChatState,
  lines: Line[] = [],
): Promise<{ version: number }> {
  const response = await signed("PUT", callPath("chat", chatId), {
    state,
    lines,
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return JSON.parse(text) as { version: number };
}

export async function newChat(
  people: Person[],
  over: Partial<ChatState> = {},
  states: Partial<Record<string, Partial<MemberState>>> = {},
): Promise<string> {
  const chatId = uuid();
  for (const one of people) await putMember(one, states[one.memberId]);
  await putChat(
    chatId,
    chatOf(
      people.map((one) => seat(one)),
      over,
    ),
  );
  return chatId;
}

/** HQ saying these members' access ended at a time. */
export async function endAccess(
  people: Person[],
  endedAt: number,
): Promise<void> {
  const response = await signed("POST", callPath("close"), {
    memberIds: people.map((one) => one.memberId),
    endedAt,
  });
  expect(response.status, "the call saying access ended").toBe(200);
}

// ---- Connections ----

/** Opens a connection with a token or a pass of the test's choosing. */
export async function connectWith(
  who: Person,
  tokenOrPass: string,
): Promise<Tab> {
  const response = await upgrade(offerProtocols(tokenOrPass), HQ);
  const socket = response.webSocket;
  if (response.status !== 101 || !socket) {
    throw new Error(`The connection was refused: ${response.status}`);
  }
  const tab = new Tab(who, socket);
  socket.accept();
  tabs.push(tab);
  return tab;
}

export async function expectRefused(
  tokenOrPass: string,
  what: string,
): Promise<void> {
  const response = await upgrade(offerProtocols(tokenOrPass), HQ);
  if (response.webSocket) {
    response.webSocket.accept();
    sockets.push(response.webSocket);
  }
  expect(response.webSocket, what).toBeNull();
  expect(response.status, what).toBeGreaterThanOrEqual(400);
  expect(response.status, what).toBeLessThan(500);
}

/**
 * A connection read as plain text, for what isn't an event of the contract,
 * such as the answer to a ping.
 */
export async function plain(token: string) {
  const response = await upgrade(offerProtocols(token), HQ);
  const socket = response.webSocket;
  if (response.status !== 101 || !socket) {
    throw new Error(`The connection was refused: ${response.status}`);
  }
  const seen = { socket, heard: [] as string[], closed: null as number | null };
  socket.addEventListener("message", (message) =>
    seen.heard.push(String(message.data)),
  );
  socket.addEventListener("close", (event) => {
    seen.closed = event.code;
  });
  socket.accept();
  sockets.push(socket);
  return seen;
}

/** Waits until something is true, for what arrives on a connection. */
export async function until(holds: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (holds()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Never happened: ${what}`);
}

export async function closedWith(tab: Tab, what: string): Promise<number> {
  await until(() => tab.closed !== null, `${what} is closed`);
  return tab.closed!;
}

/** The newest pass a connection has been given. */
export async function passOf(tab: Tab) {
  await tab.next("pass");
  return tab.events.flatMap((e) => (e.type === "pass" ? [e] : [])).at(-1)!;
}

export async function alarm(): Promise<void> {
  expect(
    await runDurableObjectAlarm(chapter()),
    "an alarm is set while someone is connected",
  ).toBe(true);
}

// ---- What a screen asks ----

async function answered<T extends EventType>(
  tab: Tab,
  type: T,
  command: Command,
): Promise<EventOf<T>> {
  const answer = await tab.ask(command);
  expect(answer, `the answer to "${command.type}"`).toMatchObject({ type });
  return answer as EventOf<T>;
}

export const list = (tab: Tab, after?: string) =>
  answered(tab, "list", { type: "list", requestId: uuid(), after });

export const openChat = (tab: Tab, chatId: string, around?: string) =>
  answered(tab, "chat", { type: "open", requestId: uuid(), chatId, around });

export const older = (tab: Tab, chatId: string, before: string) =>
  answered(tab, "page", { type: "older", requestId: uuid(), chatId, before });

export const newer = (tab: Tab, chatId: string, after: string) =>
  answered(tab, "page", { type: "newer", requestId: uuid(), chatId, after });

export const read = (tab: Tab, chatId: string, upTo: string) =>
  answered(tab, "done", { type: "read", requestId: uuid(), chatId, upTo });

/** A message as the one who sent it knows it. */
export type Said = { id: string; n: number; at: number; text: string };

/** Sends one message, a second after whatever happened before it. */
export async function say(
  tab: Tab,
  chatId: string,
  text: string,
): Promise<Said> {
  tick();
  const command = sendCommand(chatId, text);
  const sent = await answered(tab, "sent", command);
  return { id: command.messageId, n: sent.n, at: sent.at, text };
}

/** The ids of the messages in what was loaded, without the gray lines. */
export const messageIds = (items: { kind: string; id: string }[]) =>
  items.filter((item) => item.kind === "message").map((item) => item.id);

export const ids = (said: Said[]) => said.map((one) => one.id);
