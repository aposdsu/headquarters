// Acceptance tests for private messages' shared contract: what a browser, HQ and
// the messages service send each other, how it's signed, who may do what, the
// stand-in service that answers like the real one, the feature switch and the
// member's preference. There is no screen, so these are Vitest tests.
//
// The stand-in runs on Vitest's fake clock, so nothing here waits for real time.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALLS,
  COMMANDS,
  STATUS_PATH,
  callNamed,
  callPath,
  chatState,
  line,
  readAnswer,
  readBody,
  readCommand,
  readEvent,
  refusal,
  type CallAnswer,
  type CallBody,
  type CallName,
  type ChatItem,
  type ChatPerson,
  type ChatState,
  type Command,
  type ConnectionState,
  type EventOf,
  type EventType,
  type Line,
  type MemberState,
  type MessagesEvent,
} from "../../lib/messages/contract.ts";
import { may } from "../../lib/messages/may.ts";
import {
  checkCall,
  checkPass,
  checkToken,
  signCall,
  signFile,
  signPass,
  signToken,
  type Secrets,
} from "../../lib/messages/sign.ts";
import {
  CHATS,
  MEMBERS,
  STAND_IN_SECRETS,
  createStandIn,
  type StandIn,
} from "../../lib/messages/stand-in.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const NOW = Date.UTC(2027, 1, 10, 20, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const uid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ANA = uid(1);
const BEN = uid(2);
const CAL = uid(3);
const DEE = uid(4);
const CHAT = uid(101);
const OTHER_CHAT = uid(102);
const REQUEST = uid(900);
const MESSAGE = uid(901);

// ---- Made-up states, as HQ would send them ----

function person(
  memberId: string,
  name: string,
  more: Partial<ChatPerson> = {},
): ChatPerson {
  return {
    memberId,
    name,
    isAdmin: false,
    inChat: true,
    leftHow: null,
    gone: null,
    periods: [{ from: NOW - 30 * DAY, until: null }],
    lets: [],
    ...more,
  };
}

function chat(more: Partial<ChatState> = {}): ChatState {
  return {
    version: 1,
    kind: "group",
    name: "Ride share",
    description: null,
    photo: null,
    takesMessages: true,
    everyone: false,
    event: null,
    settings: null,
    readOnly: null,
    people: [
      person(ANA, "Ana Able", { isAdmin: true }),
      person(BEN, "Ben Baker"),
    ],
    ...more,
  };
}

function member(name: string, more: Partial<MemberState> = {}): MemberState {
  return {
    version: 1,
    name,
    mayUse: true,
    maySend: true,
    showSeen: true,
    showOnline: true,
    blocked: [],
    devices: [],
    push: true,
    ...more,
  };
}

// ---- HQ's side of a call ----

const SERVICE = "https://messages.test";

type How = {
  secrets?: Secrets;
  use?: "call" | "restore";
  signedAt?: number;
};

async function call<N extends CallName>(
  service: StandIn,
  name: N,
  body: CallBody<N> | string,
  about?: string,
  how: How = {},
) {
  const path = callPath(name, about);
  const { method, key } = callNamed(name);
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const headers = await signCall(
    how.secrets ?? STAND_IN_SECRETS,
    { method, path, body: text },
    how.signedAt ?? Date.now(),
    how.use ?? key,
  );
  return service.fetch(SERVICE + path, { method, headers, body: text });
}

/** A call that has to be answered, and its answer as the contract reads it. */
async function answered<N extends CallName>(
  service: StandIn,
  name: N,
  body: CallBody<N>,
  about?: string,
  how: How = {},
): Promise<CallAnswer<N>> {
  const response = await call(service, name, body, about, how);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const read = readAnswer(name, text);
  expect(read.ok, text).toBe(true);
  return (read as { value: CallAnswer<N> }).value;
}

const putChat = (
  service: StandIn,
  state: ChatState,
  lines: Line[] = [],
  id = CHAT,
) => answered(service, "chat", { state, lines }, id);

/** A service HQ has filled: Ana and Ben in one chat, Cal in none. */
async function world() {
  const service = createStandIn({ start: null });
  for (const [id, name] of [
    [ANA, "Ana Able"],
    [BEN, "Ben Baker"],
    [CAL, "Cal Cole"],
    [DEE, "Dee Diaz"],
  ]) {
    await answered(service, "member", member(name), id);
  }
  await putChat(service, chat());
  return service;
}

// ---- A screen's side of the connection ----

/** Lets everything the stand-in has queued arrive. */
const settle = (ms = 100) => vi.advanceTimersByTimeAsync(ms);

let asked = 0;
const nextRequest = () => uid(10_000 + ++asked);

type Ask = { type: Command["type"] } & Record<string, unknown>;

async function screen(service: StandIn, memberId: string) {
  const connection = service.connect(memberId);
  const events: MessagesEvent[] = [];
  const states: ConnectionState[] = [];
  connection.onEvent((event) => events.push(event));
  connection.onState((state) => states.push(state));
  await settle();

  const send = (command: Ask) => {
    const requestId = nextRequest();
    const result = connection.send({
      ...command,
      requestId,
    } as unknown as Command);
    return { requestId, result };
  };
  const answerTo = (requestId: string) =>
    events.filter((e) => "requestId" in e && e.requestId === requestId).at(-1);
  const ask = async (command: Ask) => {
    const { requestId } = send(command);
    await settle();
    return answerTo(requestId);
  };
  /** The messages that arrived on their own, not as an answer. */
  const received = () =>
    events.flatMap((e) =>
      e.type === "message" && e.item.kind === "message" ? [e.item] : [],
    );
  return { connection, events, states, send, answerTo, ask, received };
}

function expectEvent<T extends EventType>(
  event: MessagesEvent | undefined,
  type: T,
): EventOf<T> {
  expect(event, `a "${type}" answer`).toMatchObject({ type });
  return event as unknown as EventOf<T>;
}

const say = (text: string, messageId = crypto.randomUUID(), chatId = CHAT) => ({
  type: "send" as const,
  chatId,
  messageId,
  text,
});

const texts = (items: readonly ChatItem[]) =>
  items.flatMap((item) => (item.kind === "message" ? [item.text] : []));

/** Every event fits the contract exactly, with nothing dropped on reading. */
function expectToFitTheContract(events: readonly MessagesEvent[]) {
  expect(events.length).toBeGreaterThan(0);
  for (const event of events) {
    const read = readEvent(JSON.stringify(event));
    expect(read.ok ? "" : read.reason, event.type).toBe("");
    if (read.ok) expect(read.value).toEqual(event);
  }
}

// ---- One of each command a browser can send ----

const inChat = { requestId: REQUEST, chatId: CHAT };
const SAMPLES: Record<string, Record<string, unknown>> = {
  list: { requestId: REQUEST, after: CHAT, only: "unread", search: "ride" },
  open: { ...inChat, around: MESSAGE },
  leave: { requestId: REQUEST },
  older: { ...inChat, before: MESSAGE },
  newer: { ...inChat, after: MESSAGE },
  send: {
    ...inChat,
    messageId: MESSAGE,
    text: "Where should we eat?",
    replyTo: MESSAGE,
    mentions: [{ memberId: BEN, start: 0, length: 4 }],
    files: [uid(300)],
    event: uid(301),
    poll: { options: ["Tacos", "Pho"], many: false },
    card: true,
    silent: false,
  },
  read: { ...inChat, upTo: MESSAGE },
  visible: { requestId: REQUEST, visible: true, messages: true },
  "pin-chat": { ...inChat, pinned: true },
  mute: { ...inChat, until: "for-good", mentions: true },
  archive: { ...inChat, archived: true },
  "delete-chat": { ...inChat },
  mark: { requestId: REQUEST, chatIds: [CHAT], unread: false, upTo: NOW },
  edit: { ...inChat, messageId: MESSAGE, text: "Pho then" },
  delete: { ...inChat, messageId: MESSAGE },
  attach: {
    ...inChat,
    files: [
      {
        kind: "file",
        id: uid(300),
        name: "plan.pdf",
        type: "application/pdf",
        size: 1_000,
      },
    ],
  },
  links: { ...inChat, fileIds: [uid(300)] },
  "read-link": { requestId: REQUEST, address: "https://example.org/a" },
  "remove-card": { ...inChat, messageId: MESSAGE, removed: true },
  media: { ...inChat, kind: "photos", before: null },
  pin: { ...inChat, messageId: MESSAGE },
  vote: { ...inChat, messageId: MESSAGE, options: [0] },
  "end-poll": { ...inChat, messageId: MESSAGE, ended: true },
  voters: { ...inChat, messageId: MESSAGE },
  typing: { ...inChat },
  react: { ...inChat, messageId: MESSAGE, emoji: "👍" },
  remove: { ...inChat, messageId: MESSAGE },
  search: { ...inChat, text: "pho" },
};
const sample = (type: string) => ({ type, ...SAMPLES[type] });

// ---- Hostile input ----

const CANARY = "zzsecretzz";
const NUMBER = 918273645;
const HOSTILE: unknown[] = [
  CANARY,
  `${CANARY} `.repeat(400),
  NUMBER,
  -NUMBER,
  1.5,
  true,
  null,
  [CANARY],
  Array.from({ length: 12 }, () => CANARY),
  { [CANARY]: CANARY },
  { type: CANARY, kind: CANARY, what: CANARY },
];

/** Every way of spoiling one field, at any depth, and of adding an unknown one. */
function spoiled(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, i) =>
      [...HOSTILE, ...spoiled(item)].map((bad) => value.with(i, bad)),
    );
  }
  if (typeof value !== "object" || value === null) return [];
  const object = value as Record<string, unknown>;
  return [
    { ...object, [CANARY]: CANARY },
    ...Object.keys(object).flatMap((key) => {
      const without = { ...object };
      delete without[key];
      return [
        without,
        ...[...HOSTILE, ...spoiled(object[key])].map((bad) => ({
          ...object,
          [key]: bad,
        })),
      ];
    }),
  ];
}

const NOT_JSON = [
  "",
  CANARY,
  `{"text":"${CANARY}`,
  `{"text":"${CANARY}",}`,
  `${CANARY}{}`,
  `'${CANARY}'`,
];

function expectNothingSentIn(reason: string, sent: string) {
  const where = sent.slice(0, 200);
  expect(reason.length, where).toBeGreaterThan(0);
  expect(reason.length, where).toBeLessThan(1_000);
  expect(reason, where).not.toContain(CANARY);
  expect(reason, where).not.toContain(String(NUMBER));
}

// ---- The schemas ----

describe("What doesn't fit the contract", () => {
  it("Confirm the browser's, HQ's and the Worker's code fail the type check when they send something that doesn't fit", () => {
    // Never called: the type check is what reads it, and it fails on a line
    // marked here that turns out to be accepted.
    function wrongShapes() {
      const browser = (command: Command) => command;
      const hqChat = (body: CallBody<"chat">) => body;
      const hqMember = (body: CallBody<"member">) => body;
      const worker = (event: MessagesEvent) => event;
      const workerCall = (body: CallBody<"removed">) => body;
      const workerAnswer = (answer: CallAnswer<"member">) => answer;

      browser({ type: "open", requestId: REQUEST, chatId: CHAT });
      browser({
        // @ts-expect-error there is no such command
        type: "shout",
        requestId: REQUEST,
      });
      // @ts-expect-error a message needs its text
      browser({ type: "send", ...inChat, messageId: MESSAGE });
      browser({
        type: "send",
        requestId: REQUEST,
        chatId: CHAT,
        messageId: MESSAGE,
        // @ts-expect-error text is words
        text: 5,
      });
      browser({
        type: "leave",
        requestId: REQUEST,
        // @ts-expect-error nothing asked for this
        memberId: ANA,
      });

      hqChat({ state: chat(), lines: [] });
      hqChat({
        state: {
          ...chat(),
          // @ts-expect-error there is no such kind of chat
          kind: "channel",
        },
        lines: [],
      });
      hqChat({
        state: chat(),
        lines: [
          {
            key: "k",
            at: NOW,
            // @ts-expect-error there is no such line
            what: "shouted",
          },
        ],
      });
      const unsure: Omit<MemberState, "maySend"> = member("Ana Able");
      // @ts-expect-error whether they may send is always said
      hqMember(unsure);

      worker({ type: "done", requestId: REQUEST });
      // @ts-expect-error a sent message has its number and time
      worker({ type: "sent", ...inChat, messageId: MESSAGE });
      worker({
        type: "refused",
        requestId: REQUEST,
        // @ts-expect-error there is no such reason
        why: "because",
      });
      workerCall({
        key: uid(1),
        chatId: CHAT,
        byMemberId: ANA,
        // @ts-expect-error a time is a number
        at: "now",
      });
      workerAnswer({
        // @ts-expect-error a version is a number
        version: "1",
      });
    }
    expect(wrongShapes).toBeTypeOf("function");
  });

  it("Confirm there is a well-formed example of every command, and each is accepted", () => {
    expect([...COMMANDS]).toEqual(expect.arrayContaining(Object.keys(SAMPLES)));
    for (const type of Object.keys(SAMPLES)) {
      const read = readCommand(JSON.stringify(sample(type)));
      expect(read.ok ? "" : read.reason, type).toBe("");
      expect(read.requestId, type).toBe(REQUEST);
    }
  });

  it("Confirm a browser command with any field spoiled is refused with a reason that holds nothing that was sent", () => {
    let refused = 0;
    for (const type of Object.keys(SAMPLES)) {
      for (const bad of spoiled(sample(type))) {
        const sent = JSON.stringify(bad);
        const read = readCommand(sent);
        // Some spoiled values are still words someone may send.
        if (read.ok) continue;
        refused += 1;
        expectNothingSentIn(read.reason, sent);
        expect(refusal.options).toContain(read.why);
        expect([REQUEST, null]).toContain(read.requestId);
      }
    }
    expect(refused).toBeGreaterThan(500);
  });

  it("Confirm a command that isn't JSON, isn't an object or names no command is refused without quoting it", () => {
    const others = [
      null,
      NUMBER,
      CANARY,
      [CANARY],
      [sample("open")],
      { [CANARY]: CANARY },
      { type: CANARY, requestId: REQUEST },
      { type: "constructor", requestId: CANARY },
    ].map((value) => JSON.stringify(value));
    for (const sent of [...NOT_JSON, ...others]) {
      const read = readCommand(sent);
      expect(read.ok, sent).toBe(false);
      if (!read.ok) expectNothingSentIn(read.reason, sent);
    }
  });

  it("Confirm a key nobody asked for is never passed on or repeated", () => {
    const extra = `,"__proto__":{"${CANARY}":1},"${CANARY}":"${CANARY}"}`;
    for (const type of Object.keys(SAMPLES)) {
      const sent = JSON.stringify(sample(type)).slice(0, -1) + extra;
      expect(JSON.stringify(readCommand(sent)), type).not.toContain(CANARY);
    }
  });

  it("Confirm one thing over 16 KB is refused, counted in bytes, and nothing in it is repeated", () => {
    const small = JSON.stringify(sample("open"));
    const full = small + " ".repeat(16 * 1024 - small.length);
    expect(readCommand(full).ok).toBe(true);

    for (const sent of [
      `${full} `,
      // Fewer characters than the limit, and more bytes.
      JSON.stringify({ ...sample("open"), [CANARY]: "é".repeat(8_200) }),
      CANARY.repeat(5_000),
    ]) {
      const read = readCommand(sent);
      expect(read).toMatchObject({ ok: false, why: "too-long" });
      if (!read.ok) expectNothingSentIn(read.reason, sent);
    }
  });

  it("Confirm an empty message, a long one, and a long or repeated poll are refused with the reason the screen needs", () => {
    const send = (more: Record<string, unknown>) =>
      readCommand(
        JSON.stringify({
          type: "send",
          ...inChat,
          messageId: MESSAGE,
          text: "Hi",
          ...more,
        }),
      );
    expect(send({ text: "x".repeat(2_000) }).ok).toBe(true);
    expect(send({ text: "x".repeat(2_001) })).toMatchObject({
      ok: false,
      why: "too-long",
    });
    for (const text of ["", "  \n "]) {
      expect(send({ text })).toMatchObject({ ok: false, why: "empty" });
    }
    const poll = { options: ["Tacos", "Pho"], many: false };
    expect(send({ poll, text: "?".repeat(201) }).ok).toBe(false);
    expect(send({ poll, text: "" }).ok).toBe(false);
    for (const options of [
      ["Tacos"],
      ["Tacos", "tacos "],
      ["Tacos", " "],
      ["Tacos", "x".repeat(81)],
      Array.from({ length: 11 }, (_, i) => `Option ${i}`),
    ]) {
      expect(send({ poll: { ...poll, options } }).ok, `${options}`).toBe(false);
    }
  });

  it("Confirm HQ's calls, the service's events and the answers to calls are refused without repeating what was sent", () => {
    const lines: Line[] = [
      {
        key: "one",
        at: NOW,
        byMemberId: ANA,
        what: "added",
        memberIds: [BEN],
      },
    ];
    const bodies: [CallName, unknown][] = [
      ["chat", { state: chat(), lines }],
      ["member", member("Ana Able", { blocked: [BEN] })],
      ["settings", { version: 1, appUrl: "https://hq.test", appName: "HQ" }],
      ["close", { memberIds: [ANA], endedAt: NOW }],
      ["versions", { chats: [{ id: CHAT, version: 1 }] }],
    ];
    let refused = 0;
    const check = (name: CallName, sent: string) => {
      const read = readBody(name, sent);
      if (read.ok) return;
      refused += 1;
      expectNothingSentIn(read.reason, sent);
    };
    for (const [name, body] of bodies) {
      expect(readBody(name, JSON.stringify(body)).ok, name).toBe(true);
      for (const bad of spoiled(body)) check(name, JSON.stringify(bad));
    }
    for (const { name } of CALLS) {
      for (const sent of [...NOT_JSON.slice(1), JSON.stringify(CANARY)]) {
        expect(readBody(name, sent).ok, `${name} ${sent}`).toBe(false);
        check(name, sent);
        const answer = readAnswer(name, sent);
        expect(answer.ok, `${name} answer ${sent}`).toBe(false);
        if (!answer.ok) expectNothingSentIn(answer.reason, sent);
      }
    }
    for (const bad of spoiled({
      type: "sent",
      ...inChat,
      messageId: MESSAGE,
      n: 1,
      at: NOW,
    })) {
      const read = readEvent(JSON.stringify(bad));
      if (!read.ok) expectNothingSentIn(read.reason, JSON.stringify(bad));
    }
    expect(refused).toBeGreaterThan(200);
  });
});

// ---- A chat's state ----

/** A chapter chat with every part of a state filled in. */
const FULL = chat({
  version: 7,
  kind: "chapter",
  name: "Whole chapter",
  description: "Everyone",
  photo: uid(400),
  takesMessages: true,
  everyone: true,
  settings: {
    write: "admins",
    react: "everyone",
    add: "some",
    pin: "admins",
    remove: "admins",
    edit: "admins",
  },
  readOnly: { until: NOW + 30 * DAY, why: "group-deleted" },
  people: [
    person(ANA, "Ana Able", { isAdmin: true, lets: ["write", "add"] }),
    person(BEN, "Ben Baker", {
      periods: [
        { from: NOW - 20 * DAY, until: NOW - 10 * DAY },
        { from: NOW - DAY, until: null },
      ],
    }),
    ...(["left", "removed", "cancelled", "followed"] as const).map(
      (leftHow, i) =>
        person(uid(50 + i), "Gone Out", {
          inChat: false,
          leftHow,
          periods: [{ from: NOW - 20 * DAY, until: NOW - DAY }],
        }),
    ),
    person(CAL, "Cal Cole", { inChat: false, gone: "left-chapter" }),
    person(DEE, "Former member", { inChat: false, gone: "account-deleted" }),
  ],
});

/** Every gray line HQ can send, each saying who did it and to whom. */
const EVERY_LINE = (
  [
    { what: "joined", memberIds: [BEN] },
    { what: "left", memberIds: [BEN] },
    { what: "added", memberIds: [BEN, CAL] },
    { what: "removed", memberIds: [BEN] },
    { what: "named", value: "Spring formal" },
    { what: "named", value: null },
    { what: "described" },
    { what: "photographed" },
    { what: "made-admin", memberIds: [BEN] },
    { what: "stopped-admin", memberIds: [BEN] },
    { what: "audience-added", value: "Executive Board" },
    { what: "audience-removed", value: "Potential New Member" },
    { what: "earlier-on" },
    { what: "earlier-off" },
    ...["time", "place", "time-and-place", "cancelled", "back-on"].map(
      (value) => ({ what: "event", value }),
    ),
  ] as Record<string, unknown>[]
).map((more, i) => ({
  key: `line-${i}`,
  at: NOW - HOUR + i,
  byMemberId: ANA,
  ...more,
})) as unknown as Line[];

describe("Everything the design shows about a chat", () => {
  it("Confirm a chat's state carries why and until when it's read only, which is the whole chapter's, an event chat's event and each person's part", () => {
    const states = [
      FULL,
      chat({
        ...FULL,
        readOnly: { until: NOW + DAY, why: "deleted" },
      }),
      chat({ kind: "direct", name: null, takesMessages: false }),
      chat({ kind: "event", event: { kind: "event", id: uid(201) } }),
      chat({ kind: "event", event: { kind: "series", id: uid(202) } }),
    ];
    for (const state of states) {
      const read = readBody("chat", JSON.stringify({ state, lines: [] }));
      expect(read.ok ? "" : read.reason, state.kind).toBe("");
      if (read.ok) expect(read.value.state).toStrictEqual(state);
    }
  });

  it("Confirm every part of a chat's state has to be said, so nothing is left to a guess", () => {
    for (const key of Object.keys(FULL)) {
      const without: Record<string, unknown> = { ...FULL };
      delete without[key];
      expect(chatState.safeParse(without).success, key).toBe(false);
    }
    for (const key of Object.keys(FULL.people[0])) {
      const without: Record<string, unknown> = { ...FULL.people[0] };
      delete without[key];
      expect(
        chatState.safeParse({ ...FULL, people: [without] }).success,
        key,
      ).toBe(false);
    }
    for (const readOnly of [{ until: NOW }, { why: "deleted" }]) {
      expect(chatState.safeParse({ ...FULL, readOnly }).success).toBe(false);
    }
  });

  it("Confirm a state that contradicts its kind of chat, or lists someone twice, is refused", () => {
    const wrong: unknown[] = [
      chat({ kind: "chapter", settings: null }),
      chat({ settings: FULL.settings }),
      chat({ everyone: true }),
      chat({ event: { kind: "event", id: uid(201) } }),
      chat({ people: [person(ANA, "Ana"), person(ANA, "Ana")] }),
    ];
    for (const state of wrong) {
      expect(
        chatState.safeParse(state).success,
        JSON.stringify(state).slice(0, 200),
      ).toBe(false);
    }
  });

  it("Confirm every gray line says who did it, and one HQ made itself names nobody", () => {
    for (const one of EVERY_LINE) {
      expect(line.safeParse(one).data, one.what).toStrictEqual(one);
      const nobody = { ...one };
      delete nobody.byMemberId;
      expect(line.safeParse(nobody).data, one.what).toStrictEqual(nobody);
      expect(line.safeParse(nobody).data).not.toHaveProperty("byMemberId");
    }
    // Pinning is the service's own line, and says who too.
    for (const what of ["pinned", "unpinned"] as const) {
      const event = {
        type: "message",
        item: {
          kind: "line",
          id: what,
          chatId: CHAT,
          n: 1,
          at: NOW,
          line: { key: what, at: NOW, byMemberId: ANA, what },
        },
      };
      const read = readEvent(JSON.stringify(event));
      expect(read.ok && read.value).toStrictEqual(event);
    }
  });
});

// ---- Signing ----

const OLD = "first-made-up-messages-secret-0123456789";
const NEW = "second-made-up-messages-secret-0123456789";
const BOTH: Secrets = { current: OLD, next: NEW };
const WHO = { memberId: ANA, name: "Ana Able", origin: "https://hq.test" };

describe("Signing", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Confirm something signed with the key for one use is refused as another", async () => {
    const secrets = STAND_IN_SECRETS;
    const token = await signToken(secrets, WHO, NOW);
    const who = await checkToken(secrets, token, NOW);
    expect(who).toMatchObject({ memberId: ANA });
    const passed = await signPass(secrets, who!, NOW);
    expect(await checkPass(secrets, token, NOW)).toBeNull();
    expect(await checkToken(secrets, passed, NOW)).toBeNull();

    const request = { method: "PUT", path: "/v1/settings", body: "{}" };
    const asRestore = new Headers(
      await signCall(secrets, request, NOW, "restore"),
    );
    expect(await checkCall(secrets, request, asRestore, NOW)).toBe(false);
    const asCall = new Headers(await signCall(secrets, request, NOW));
    expect(await checkCall(secrets, request, asCall, NOW, "restore")).toBe(
      false,
    );

    const fileSignature = await signFile(secrets, {
      method: "GET",
      key: "made-up",
      until: NOW + HOUR,
      size: 1,
      type: "application/pdf",
      name: "plan.pdf",
      download: false,
    });
    for (const signature of [fileSignature, token.split(".")[1]]) {
      asCall.set("X-App-Signature", signature);
      expect(await checkCall(secrets, request, asCall, NOW)).toBe(false);
    }
  });

  it("Confirm something signed with the current or the next secret is accepted, and with any other isn't", async () => {
    for (const current of [OLD, NEW]) {
      const token = await signToken({ current }, WHO, NOW);
      expect(await checkToken(BOTH, token, NOW)).toMatchObject({
        memberId: ANA,
      });
    }
    const stranger = await signToken(STAND_IN_SECRETS, WHO, NOW);
    expect(await checkToken(BOTH, stranger, NOW)).toBeNull();

    vi.useFakeTimers({
      now: NOW,
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });
    const service = createStandIn({ secrets: BOTH, start: null });
    const put = (current: string) =>
      call(service, "settings", { version: 1 }, undefined, {
        secrets: { current },
      });
    expect((await put(OLD)).status).toBe(200);
    expect((await put(NEW)).status).toBe(200);
    expect((await put(STAND_IN_SECRETS.current)).status).toBe(401);
  });

  it("Confirm a token lasts 60 seconds, a pass of a pass 12 hours from the first token, and a call 5 minutes", async () => {
    const secrets = STAND_IN_SECRETS;
    const token = await signToken(secrets, WHO, NOW);
    expect(await checkToken(secrets, token, NOW + MINUTE)).not.toBeNull();
    expect(await checkToken(secrets, token, NOW + MINUTE + 1)).toBeNull();

    const first = await signPass(
      secrets,
      (await checkToken(secrets, token, NOW))!,
      NOW,
    );
    const later = NOW + 11 * HOUR;
    const second = await signPass(
      secrets,
      (await checkPass(secrets, first, later))!,
      later,
    );
    expect(await checkPass(secrets, second, NOW + 12 * HOUR)).toMatchObject({
      signedInAt: NOW,
    });
    expect(await checkPass(secrets, second, NOW + 12 * HOUR + 1)).toBeNull();

    vi.useFakeTimers({
      now: NOW,
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });
    const service = createStandIn({ start: null });
    const old = (signedAt: number) =>
      call(service, "settings", { version: 1 }, undefined, { signedAt });
    expect((await old(NOW - 5 * MINUTE - 1)).status).toBe(401);
    expect(service.held.settings).toBeNull();
    expect((await old(NOW - 5 * MINUTE)).status).toBe(200);
  });
});

// ---- The stand-in service ----

describe("The stand-in messages service", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: NOW,
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("as a screen uses it", () => {
    it("Confirm two members in one chat send and receive a message, and someone outside the chat is refused", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const cal = await screen(service, CAL);
      expect(ana.connection.state).toEqual({ is: "open" });

      const hello = say("Leaving at eight");
      const sent = expectEvent(await ana.ask(hello), "sent");
      expect(sent.messageId).toBe(hello.messageId);
      expect(ben.received()).toMatchObject([
        { id: hello.messageId, from: ANA, text: "Leaving at eight", n: sent.n },
      ]);

      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["Leaving at eight"]);
      expect(open.people.map((p) => p.memberId).sort()).toEqual([ANA, BEN]);

      expectEvent(await cal.ask({ type: "open", chatId: CHAT }), "refused");
      expect(cal.received()).toEqual([]);
      expectToFitTheContract([...ana.events, ...ben.events, ...cal.events]);
    });

    it("Confirm someone outside a chat gets the same answer to every command about it as for a chat that doesn't exist", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const secret = say(`${CANARY} plans`);
      await ana.ask(secret);
      const cal = await screen(service, CAL);

      const about = Object.keys(SAMPLES).filter(
        (type) => "chatId" in SAMPLES[type],
      );
      expect(about.length).toBeGreaterThan(20);
      for (const type of about) {
        const command = {
          ...sample(type),
          type: type as Command["type"],
          messageId: secret.messageId,
        };
        const there = await cal.ask(command);
        expect(there, type).toMatchObject({
          type: "refused",
          why: "not-found",
        });
        const nowhere = await cal.ask({ ...command, chatId: uid(999) });
        expect({ ...nowhere, requestId: null }, type).toEqual({
          ...there,
          requestId: null,
        });
      }
      const list = expectEvent(await cal.ask({ type: "list" }), "list");
      expect(list.chats).toEqual([]);
      expect(list.unread).toBe(0);
      expect(JSON.stringify(cal.events)).not.toContain(CANARY);
      expect(ana.received()).toEqual([]);
    });

    it("Confirm older messages load 50 at a time, with none missed or repeated", async () => {
      const service = await world();
      for (let i = 1; i <= 120; i++) {
        service.write({ chatId: CHAT, from: ANA, text: `Number ${i}` });
      }
      const ben = await screen(service, BEN);
      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(open.items).toHaveLength(50);
      expect(open.older).toBe(true);
      expect(open.newer).toBe(false);

      let items = open.items;
      const pages: [number, boolean][] = [];
      for (let more = true; more && pages.length < 5;) {
        const page = expectEvent(
          await ben.ask({ type: "older", chatId: CHAT, before: items[0].id }),
          "page",
        );
        pages.push([page.items.length, page.more]);
        items = [...page.items, ...items];
        more = page.more;
      }
      expect(pages).toEqual([
        [50, true],
        [20, false],
      ]);
      expect(texts(items)).toEqual(
        Array.from({ length: 120 }, (_, i) => `Number ${i + 1}`),
      );
      expectToFitTheContract(ben.events);
    });

    it("Confirm reading a chat clears its unread count, on the member's other tabs too", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const phone = await screen(service, BEN);
      const laptop = await screen(service, BEN);
      const hello = say("Are you coming?");
      await ana.ask(hello);

      const before = expectEvent(await phone.ask({ type: "list" }), "list");
      expect(before.unread).toBe(1);
      expect(before.chats[0].you.unread).toBe(1);
      const mine = expectEvent(await ana.ask({ type: "list" }), "list");
      expect(mine.unread).toBe(0);

      expectEvent(
        await phone.ask({
          type: "read",
          chatId: CHAT,
          upTo: hello.messageId,
        }),
        "done",
      );
      const after = expectEvent(await phone.ask({ type: "list" }), "list");
      expect(after.unread).toBe(0);
      expect(laptop.events.findLast((e) => e.type === "changed")).toMatchObject(
        { chatId: CHAT, chat: { you: { unread: 0 } } },
      );
    });

    it("Confirm the same message sent twice is saved once, delivered once and answered the same", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const hello = say("Once only");

      const first = ana.send(hello);
      const atOnce = ana.send(hello);
      await settle();
      await vi.advanceTimersByTimeAsync(MINUTE);
      const again = ana.send(hello);
      const changed = ana.send({ ...hello, text: "Different words" });
      await settle();

      const original = expectEvent(ana.answerTo(first.requestId), "sent");
      for (const { requestId } of [atOnce, again, changed]) {
        expect(ana.answerTo(requestId)).toEqual({ ...original, requestId });
      }
      expect(ben.received()).toHaveLength(1);
      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["Once only"]);
    });

    it("Confirm someone else's message id can't be used to read, replace or repeat their message", async () => {
      const service = await world();
      await putChat(
        service,
        chat({ people: [person(BEN, "Ben"), person(CAL, "Cal")] }),
        [],
        OTHER_CHAT,
      );
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const hello = say("Ana's words");
      await ana.ask(hello);

      for (const chatId of [CHAT, OTHER_CHAT]) {
        const answer = await ben.ask(say("Mine", hello.messageId, chatId));
        expectEvent(answer, "refused");
        expect(answer).not.toHaveProperty("n");
      }
      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["Ana's words"]);
    });

    it("Confirm it can be slow, so nothing arrives before its time", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      service.behave({ slowMs: 3_000 });

      const { requestId } = ana.send(say("Slowly"));
      await settle(2_999);
      expect(ana.answerTo(requestId)).toBeUndefined();
      expect(ben.received()).toEqual([]);
      await settle(10_000);
      expectEvent(ana.answerTo(requestId), "sent");
      expect(ben.received()).toHaveLength(1);
    });

    it("Confirm it can be offline: messages wait and go in order on reconnecting, and nothing else does", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      await ana.ask({ type: "open", chatId: CHAT });
      service.behave({ offline: true });
      await settle();
      expect(ana.connection.state).toEqual({ is: "offline" });
      expect(ana.states.at(-1)).toEqual({ is: "offline" });

      const one = say("One");
      expect(ana.send(one).result).toBe("waiting");
      expect(ana.send(say("Two")).result).toBe("waiting");
      expect(ana.send(one).result).toBe("waiting");
      expect(
        ana.send({ type: "react", chatId: CHAT, messageId: MESSAGE }).result,
      ).toBe("not-sent");
      service.write({ chatId: CHAT, from: BEN, text: "While you were out" });
      await settle();
      expect(ana.received()).toEqual([]);
      expect(ben.received()).toEqual([]);

      service.behave({ offline: false });
      await settle();
      const open = expectEvent(
        await ana.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["While you were out", "One", "Two"]);
    });

    it("Confirm it can be failing, so each command is refused and nothing is saved", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      service.behave({ failing: true });

      for (const command of [say("Lost"), { type: "list" as const }]) {
        expect(await ana.ask(command)).toMatchObject({
          type: "refused",
          why: "failed",
        });
      }
      expect(ben.received()).toEqual([]);
      service.behave({ failing: false });
      const open = expectEvent(
        await ana.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(open.items).toEqual([]);
    });

    it("Confirm it can be paused, which says until when and sends nothing", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const until = NOW + 5 * HOUR;
      service.behave({ pausedUntil: until });
      await settle();

      expect(ana.connection.state).toEqual({ is: "paused", until });
      expect(ana.send(say("Not now")).result).not.toBe("sent");
      await settle();
      expect(ben.received()).toEqual([]);
      const status = await service.fetch(SERVICE + STATUS_PATH);
      expect(await status.json()).toEqual({ ok: false, pausedUntil: until });

      service.behave({ pausedUntil: null });
      await settle();
      expect(ana.connection.state).toEqual({ is: "open" });
    });

    it("Confirm a command that doesn't fit is refused by name over the connection", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const long = await ana.ask(say("x".repeat(2_001)));
      expect(long).toMatchObject({ type: "refused", why: "too-long" });
      const empty = await ana.ask(say("   "));
      expect(empty).toMatchObject({ type: "refused", why: "empty" });
      const unknown = await ana.ask({ type: "shout" as Command["type"] });
      expect(unknown).toMatchObject({ type: "refused", why: "bad-request" });
    });

    it("Confirm its made-up chats hold one of every kind and everything it sends fits the contract", async () => {
      const service = createStandIn();
      const maya = await screen(service, MEMBERS.maya);
      const list = expectEvent(await maya.ask({ type: "list" }), "list");
      expect(new Set(list.chats.map((c) => c.kind))).toEqual(
        new Set(["direct", "group", "event", "chapter"]),
      );
      expect(list.chats.map((c) => c.chatId)).not.toContain(CHATS.others);
      expect(list.chats.some((c) => c.everyone)).toBe(true);
      expect(list.chats.some((c) => c.readOnly !== null)).toBe(true);
      expect(list.chats.some((c) => c.event !== null)).toBe(true);
      for (const { chatId } of list.chats) {
        expectEvent(await maya.ask({ type: "open", chatId }), "chat");
      }
      expectToFitTheContract(maya.events);
    });
  });

  describe("asking who may do what", () => {
    it("Confirm a chapter chat's settings decide who writes, and a message with an event needs adding too", async () => {
      const service = await world();
      const settings: ChatState["settings"] = {
        ...FULL.settings!,
        write: "everyone",
        add: "admins",
      };
      await putChat(
        service,
        chat({
          kind: "chapter",
          settings,
          version: 2,
          people: [
            person(ANA, "Ana", {
              isAdmin: true,
              lets: ["write", "react", "add", "pin", "remove", "edit"],
            }),
            person(BEN, "Ben", { lets: ["write", "react"] }),
          ],
        }),
      );
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const event = uid(201);

      expectEvent(await ben.ask(say("Words are fine")), "sent");
      expect(await ben.ask({ ...say("See this"), event })).toMatchObject({
        type: "refused",
        why: "not-allowed",
      });
      expectEvent(await ana.ask({ ...say("See this"), event }), "sent");
    });

    it("Confirm a chat that can only be read, sending turned off and a one to one that takes no messages each refuse, group admins included", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const refused = (why: string) => ({ type: "refused", why });

      await putChat(
        service,
        chat({ version: 2, readOnly: { until: NOW + DAY, why: "deleted" } }),
      );
      expect(await ana.ask(say("Too late"))).toMatchObject(
        refused("read-only"),
      );

      await putChat(
        service,
        chat({ version: 3, kind: "direct", takesMessages: false }),
      );
      expect(await ana.ask(say("Hello?"))).toMatchObject(
        refused("cant-get-messages"),
      );

      await putChat(service, chat({ version: 4 }));
      await answered(
        service,
        "member",
        member("Ana Able", { version: 2, maySend: false }),
        ANA,
      );
      expect(await ana.ask(say("Let me"))).toMatchObject(
        refused("sending-off"),
      );
      expect(service.held.chat(CHAT)?.version).toBe(4);

      const admin = {
        isAdmin: true,
        lets: ["write", "react", "add", "pin", "remove", "edit"] as const,
      };
      const group = {
        kind: "group" as const,
        size: 2,
        readOnly: null,
        takesMessages: true,
      };
      for (const thing of admin.lets) {
        for (const out of [
          { inChat: false, maySend: true },
          { inChat: true, maySend: false },
        ]) {
          expect(may({ ...admin, ...out }, group, thing), thing).toBe(false);
        }
      }
    });

    it("Confirm someone removed reads only what they had, and hears and writes nothing after", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const before = say("Before");
      await ana.ask(before);

      await vi.advanceTimersByTimeAsync(MINUTE);
      const removedAt = Date.now();
      const out = person(BEN, "Ben Baker", {
        inChat: false,
        leftHow: "removed",
        periods: [{ from: NOW - 30 * DAY, until: removedAt }],
      });
      const people = [person(ANA, "Ana Able", { isAdmin: true }), out];
      await putChat(service, chat({ version: 2, people }), [
        {
          key: "removed",
          at: removedAt,
          byMemberId: ANA,
          what: "removed",
          memberIds: [BEN],
        },
      ]);
      await vi.advanceTimersByTimeAsync(MINUTE);
      const after = say(`${CANARY} after`);
      expectEvent(await ana.ask(after), "sent");

      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["Before"]);
      expect(open.chat.you.inChat).toBe(false);
      expect(open.people).toEqual([]);
      for (const command of [
        { type: "older" as const, before: after.messageId },
        { type: "newer" as const, after: after.messageId },
        { type: "open" as const, around: after.messageId },
        { type: "read" as const, upTo: after.messageId },
      ]) {
        expect(await ben.ask({ chatId: CHAT, ...command })).toMatchObject({
          type: "refused",
          why: "gone",
        });
      }
      expectEvent(await ben.ask(say("Let me back")), "refused");
      await ben.ask({ type: "list" });
      expect(JSON.stringify(ben.events)).not.toContain(CANARY);
      expectToFitTheContract(ben.events);
    });

    /** Ben is removed, and then the group changes without him. */
    async function changedAfterBenWasRemoved(changes: Partial<ChatState>) {
      const service = await world();
      // Written in, so it's a chat Ben has on his list and hears about.
      service.write({ chatId: CHAT, from: ANA, text: "Who's driving?" });
      await vi.advanceTimersByTimeAsync(MINUTE);
      const ben = await screen(service, BEN);
      const out = person(BEN, "Ben Baker", {
        inChat: false,
        leftHow: "removed",
        periods: [{ from: NOW - 30 * DAY, until: Date.now() }],
      });
      const people = [person(ANA, "Ana Able", { isAdmin: true }), out];
      await putChat(service, chat({ version: 2, people }));
      await settle();
      await vi.advanceTimersByTimeAsync(MINUTE);
      const from = ben.events.length;
      await putChat(service, chat({ version: 3, people, ...changes }));
      await settle();
      await ben.ask({ type: "list" });
      await ben.ask({ type: "open", chatId: CHAT });
      return JSON.stringify(ben.events.slice(from));
    }

    it("Confirm someone removed isn't told who was added after they went", async () => {
      const told = await changedAfterBenWasRemoved({
        people: [
          person(ANA, "Ana Able", { isAdmin: true }),
          person(BEN, "Ben Baker", {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: NOW - 30 * DAY, until: NOW }],
          }),
          person(DEE, "Dee Diaz", {
            periods: [{ from: NOW + MINUTE, until: null }],
          }),
        ],
      });
      expect(told).not.toContain(DEE);
      expect(told).not.toContain("Dee Diaz");
    });

    it("Confirm someone removed isn't told what the group was renamed to after they went", async () => {
      const told = await changedAfterBenWasRemoved({
        name: `${CANARY} without Ben`,
        description: `${CANARY} too`,
      });
      expect(told).not.toContain(CANARY);
    });

    it("Confirm someone who left a group no longer has it on their list", async () => {
      const service = await world();
      service.write({ chatId: CHAT, from: ANA, text: "Who's driving?" });
      await vi.advanceTimersByTimeAsync(MINUTE);
      const people = [
        person(ANA, "Ana Able", { isAdmin: true }),
        person(BEN, "Ben Baker", {
          inChat: false,
          leftHow: "left",
          periods: [{ from: NOW - 30 * DAY, until: NOW }],
        }),
      ];
      await putChat(service, chat({ version: 2, people }));
      const ben = await screen(service, BEN);
      const list = expectEvent(await ben.ask({ type: "list" }), "list");
      expect(list.chats).toEqual([]);
    });

    it("Confirm someone added later sees nothing from before, not even quoted", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const old = say(`${CANARY} before Cal`);
      await ana.ask(old);
      await vi.advanceTimersByTimeAsync(MINUTE);
      const addedAt = Date.now();
      await putChat(
        service,
        chat({
          version: 2,
          people: [
            person(ANA, "Ana Able", { isAdmin: true }),
            person(BEN, "Ben Baker"),
            person(CAL, "Cal Cole", {
              periods: [{ from: addedAt, until: null }],
            }),
          ],
        }),
        [
          {
            key: "added",
            at: addedAt,
            byMemberId: ANA,
            what: "added",
            memberIds: [CAL],
          },
        ],
      );
      await vi.advanceTimersByTimeAsync(MINUTE);
      await ana.ask({ ...say("Yes"), replyTo: old.messageId });

      const cal = await screen(service, CAL);
      const open = expectEvent(
        await cal.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["Yes"]);
      expect(open.hidden).toBe(true);
      expect(open.items.at(-1)).toMatchObject({
        replyTo: { state: "earlier", messageId: old.messageId },
      });
      expect(
        await cal.ask({ type: "open", chatId: CHAT, around: old.messageId }),
      ).toMatchObject({ type: "refused", why: "gone" });
      await cal.ask({ type: "list" });
      expect(JSON.stringify(cal.events)).not.toContain(CANARY);
    });

    it("Confirm someone added back reads what they had and what comes now, not what was said while they were out", async () => {
      const service = await world();
      service.write({ chatId: CHAT, from: ANA, text: "First time" });
      await vi.advanceTimersByTimeAsync(HOUR);
      service.write({ chatId: CHAT, from: ANA, text: "While out" });
      await vi.advanceTimersByTimeAsync(HOUR);
      await putChat(
        service,
        chat({
          version: 2,
          people: [
            person(ANA, "Ana Able", { isAdmin: true }),
            person(BEN, "Ben Baker", {
              periods: [
                { from: NOW - 30 * DAY, until: NOW + MINUTE },
                { from: Date.now(), until: null },
              ],
            }),
          ],
        }),
      );
      service.write({ chatId: CHAT, from: ANA, text: "Welcome back" });
      const ben = await screen(service, BEN);
      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(texts(open.items)).toEqual(["First time", "Welcome back"]);
    });
  });

  describe("before anyone has written in a new chat", () => {
    const ana = person(ANA, "Ana Able", { isAdmin: true });
    const ben = person(BEN, "Ben Baker");
    const cal = person(CAL, "Cal Cole");

    type Tab = Awaited<ReturnType<typeof screen>>;
    const gray = (key: string, more: Record<string, unknown>) =>
      ({ key, at: Date.now(), byMemberId: ANA, ...more }) as unknown as Line;
    const linesTo = ({ events }: Tab) =>
      events.flatMap((e) =>
        e.type === "message" && e.item.kind === "line" ? [e.item.line] : [],
      );
    const changesTo = ({ events }: Tab) =>
      events.filter((e) => e.type === "changed");
    const listOf = async (tab: Tab) =>
      expectEvent(await tab.ask({ type: "list" }), "list");
    const nothing = {
      chats: [],
      more: false,
      unread: 0,
      archived: 0,
      archivedUnread: 0,
    };

    it.each(["direct", "group"] as const)(
      "Confirm a new %s chat nobody has written in is on the list of whoever started it, and of nobody else in it",
      async (kind) => {
        const service = await world();
        const starter = await screen(service, ANA);
        const other = await screen(service, BEN);
        await putChat(
          service,
          chat({
            version: 2,
            kind,
            name: kind === "group" ? "Ride share" : null,
            startedBy: ANA,
          }),
        );
        await settle();
        expect(other.events).toEqual([]);

        const mine = await listOf(starter);
        expect(mine.chats.map((c) => c.chatId)).toEqual([CHAT]);
        expect(await listOf(other)).toMatchObject(nothing);
      },
    );

    it("Confirm only whoever started a new chat is told of it, its new name, its new people and its gray lines", async () => {
      const service = await world();
      const starter = await screen(service, ANA);
      const inIt = await screen(service, BEN);
      const addedToIt = await screen(service, CAL);
      const put = (version: number, more: Partial<ChatState>, lines: Line[]) =>
        putChat(
          service,
          chat({ version, startedBy: ANA, ...more }),
          lines,
          OTHER_CHAT,
        );
      const named = gray("named", { what: "named", value: "Spring formal" });
      const added = gray("added", { what: "added", memberIds: [CAL] });

      await put(1, {}, []);
      await put(2, { name: "Spring formal" }, [named]);
      await put(3, { name: "Spring formal", people: [ana, ben, cal] }, [added]);
      await settle();

      expect(inIt.events).toEqual([]);
      expect(addedToIt.events).toEqual([]);
      expect(linesTo(starter)).toEqual([named, added]);
      const last = expectEvent(changesTo(starter).at(-1), "changed");
      expect(last).toMatchObject({
        chatId: OTHER_CHAT,
        chat: { name: "Spring formal", size: 3 },
      });
      expect(last.people?.map((p) => p.memberId).sort()).toEqual([
        ANA,
        BEN,
        CAL,
      ]);
    });

    it("Confirm a new chat whose starter HQ no longer knows is kept from everyone in it", async () => {
      const service = await world();
      const first = await screen(service, ANA);
      const second = await screen(service, BEN);
      await putChat(service, chat({ version: 2, name: "Spring formal" }), [
        gray("named", { what: "named", value: "Spring formal" }),
      ]);
      await settle();

      for (const tab of [first, second]) {
        expect(tab.events).toEqual([]);
        expect(await listOf(tab)).toMatchObject(nothing);
      }
    });

    it("Confirm anyone in a new chat can open it and write in it, whether or not they started it", async () => {
      for (const startedBy of [ANA, undefined]) {
        const service = await world();
        await putChat(service, chat({ version: 2, startedBy }));
        const other = await screen(service, BEN);

        const open = expectEvent(
          await other.ask({ type: "open", chatId: CHAT }),
          "chat",
        );
        expect(open.chat.chatId).toBe(CHAT);
        expect(open.items).toEqual([]);
        // Opening it isn't writing in it, so it stays kept from them.
        const from = other.events.length;
        await putChat(
          service,
          chat({ version: 3, startedBy, name: "Spring formal" }),
        );
        await settle();
        expect(other.events.slice(from)).toEqual([]);
        expect(await listOf(other)).toMatchObject(nothing);

        expectEvent(await other.ask(say("Leaving at eight")), "sent");
        const mine = await listOf(other);
        expect(mine.chats.map((c) => c.chatId)).toEqual([CHAT]);
      }
    });

    it("Confirm the first message brings a new chat to everyone in it, who then have it listed and are told of its changes", async () => {
      const service = await world();
      const people = [ana, ben, cal];
      await putChat(service, chat({ version: 2, startedBy: ANA, people }));
      const starter = await screen(service, ANA);
      const writer = await screen(service, BEN);
      const other = await screen(service, CAL);

      const hello = say("Leaving at eight");
      expectEvent(await writer.ask(hello), "sent");
      for (const tab of [starter, other]) {
        expect(tab.received()).toMatchObject([
          { id: hello.messageId, from: BEN, text: "Leaving at eight" },
        ]);
      }
      for (const tab of [starter, writer, other]) {
        const list = await listOf(tab);
        expect(list.chats.map((c) => c.chatId)).toEqual([CHAT]);
      }

      const named = gray("named", { what: "named", value: "Spring formal" });
      await putChat(
        service,
        chat({ version: 3, startedBy: ANA, people, name: "Spring formal" }),
        [named],
      );
      await settle();
      for (const tab of [starter, writer, other]) {
        expect(changesTo(tab).at(-1)).toMatchObject({
          chatId: CHAT,
          chat: { name: "Spring formal" },
        });
        expect(linesTo(tab)).toEqual([named]);
      }
    });

    it.each([
      { who: "whoever started it", writer: ANA },
      { who: "someone else", writer: BEN },
    ])(
      "Confirm a first message from $who sends the whole chat, just before it, to each tab of everyone who wasn't told of it",
      async ({ writer }) => {
        const service = await world();
        const people = [ana, ben, cal];
        await putChat(service, chat({ version: 2, startedBy: ANA, people }));
        const tabs: { memberId: string; sends: boolean; tab: Tab }[] = [];
        for (const memberId of [ANA, BEN, CAL]) {
          for (const first of [true, false]) {
            tabs.push({
              memberId,
              sends: first && memberId === writer,
              tab: await screen(service, memberId),
            });
          }
        }
        const sender = tabs.find((t) => t.sends)!.tab;
        const typesSince = (tab: Tab, from: number) =>
          tab.events.slice(from).map((e) => e.type);

        const hello = say("Leaving at eight");
        expectEvent(await sender.ask(hello), "sent");

        for (const { memberId, sends, tab } of tabs) {
          // Whoever started it has had the chat all along.
          const isNew = memberId !== ANA;
          const got = typesSince(tab, 0);
          if (sends) {
            expect(got.sort()).toEqual(isNew ? ["changed", "sent"] : ["sent"]);
          } else {
            expect(got).toEqual(isNew ? ["changed", "message"] : ["message"]);
          }
          if (!isNew) continue;
          const changed = expectEvent(changesTo(tab)[0], "changed");
          expect(changed).toMatchObject({
            chatId: CHAT,
            messages: [],
            people: null,
            chat: {
              chatId: CHAT,
              last: { id: hello.messageId },
              you: { unread: memberId === writer ? 0 : 1 },
            },
          });
          expectToFitTheContract(tab.events);
          // The whole chat, as their list has it.
          expect((await listOf(tab)).chats).toEqual([changed.chat]);
        }

        const before = tabs.map(({ tab }) => tab.events.length);
        expectEvent(await sender.ask(say("From the north lot")), "sent");
        tabs.forEach(({ sends, tab }, i) => {
          expect(typesSince(tab, before[i])).toEqual([
            sends ? "sent" : "message",
          ]);
        });
      },
    );

    it("Confirm someone added after the first message, who can't read it, has the chat listed and is told of its changes", async () => {
      const service = await world();
      await putChat(service, chat({ version: 2, startedBy: ANA }));
      const starter = await screen(service, ANA);
      expectEvent(await starter.ask(say("Before Dee")), "sent");
      await vi.advanceTimersByTimeAsync(MINUTE);
      const later = await screen(service, DEE);
      const people = [
        ana,
        ben,
        person(DEE, "Dee Diaz", {
          periods: [{ from: Date.now(), until: null }],
        }),
      ];

      await putChat(service, chat({ version: 3, startedBy: ANA, people }));
      await settle();
      expect(changesTo(later).at(-1)).toMatchObject({ chatId: CHAT });
      const list = await listOf(later);
      expect(list.chats.map((c) => c.chatId)).toEqual([CHAT]);
      const open = expectEvent(
        await later.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(open.items).toEqual([]);

      await putChat(
        service,
        chat({ version: 4, startedBy: ANA, people, name: "Spring formal" }),
      );
      await settle();
      expect(changesTo(later).at(-1)).toMatchObject({
        chatId: CHAT,
        chat: { name: "Spring formal" },
      });
    });

    it.each([
      {
        what: "an event's chat",
        more: {
          kind: "event",
          event: { kind: "event", id: uid(201) },
        } satisfies Partial<ChatState>,
      },
      {
        what: "a chapter chat",
        more: {
          kind: "chapter",
          settings: FULL.settings,
        } satisfies Partial<ChatState>,
      },
    ])(
      "Confirm $what shows to its people before anyone writes in it",
      async ({ more }) => {
        const service = await world();
        const inIt = await screen(service, BEN);
        const named = gray("named", { what: "named", value: "Ride share" });
        await putChat(service, chat(more), [named], OTHER_CHAT);
        await settle();

        expect(changesTo(inIt).at(-1)).toMatchObject({ chatId: OTHER_CHAT });
        expect(linesTo(inIt)).toEqual([named]);
        const list = await listOf(inIt);
        expect(list.chats.map((c) => c.chatId)).toEqual([OTHER_CHAT]);
      },
    );

    it("Confirm who started a chat isn't in anything a browser is sent", async () => {
      // Dee isn't among its people, so her id could only come from there.
      for (const startedBy of [ANA, DEE]) {
        const service = await world();
        await putChat(service, chat({ version: 2, startedBy }));
        const first = await screen(service, ANA);
        const second = await screen(service, BEN);
        expectEvent(await first.ask(say("Leaving at eight")), "sent");
        await putChat(
          service,
          chat({ version: 3, startedBy, name: "Spring formal" }),
          [gray("named", { what: "named", value: "Spring formal" })],
        );
        await settle();
        for (const tab of [first, second]) {
          await listOf(tab);
          await tab.ask({ type: "open", chatId: CHAT });
          const told = JSON.stringify(tab.events);
          expect(told).not.toContain("startedBy");
          expect(told).not.toContain(DEE);
          expectToFitTheContract(tab.events);
        }
      }
    });
  });

  describe("answering HQ's signed calls", () => {
    it("Confirm an unsigned or badly signed call is refused and changes nothing", async () => {
      const service = await world();
      const state = chat({ version: 50, name: "Taken over" });
      const body = JSON.stringify({ state, lines: [] });
      const path = callPath("chat", CHAT);
      const signed = (
        more: Partial<Record<"method" | "path" | "body", string>>,
      ) =>
        signCall(
          STAND_IN_SECRETS,
          { method: "PUT", path, body, ...more },
          Date.now(),
        );
      const good = await signed({});
      const attempts: Record<string, Record<string, string>> = {
        unsigned: {},
        "no time": { "X-App-Signature": good["X-App-Signature"] },
        "no signature": { "X-App-Time": good["X-App-Time"] },
        "another time": {
          ...good,
          "X-App-Time": String(Date.now() + 1),
        },
        "not a signature": { ...good, "X-App-Signature": "!!!" },
        "another secret": await signCall(
          { current: OLD },
          { method: "PUT", path, body },
          Date.now(),
        ),
        "the restore key": await signCall(
          STAND_IN_SECRETS,
          { method: "PUT", path, body },
          Date.now(),
          "restore",
        ),
        "another method": await signed({ method: "POST" }),
        "another chat": await signed({ path: callPath("chat", OTHER_CHAT) }),
        "another body": await signed({ body: "{}" }),
      };
      for (const [label, headers] of Object.entries(attempts)) {
        const response = await service.fetch(SERVICE + path, {
          method: "PUT",
          headers,
          body,
        });
        expect(response.status, label).toBe(401);
      }
      expect(service.held.chat(CHAT)).toEqual(chat());
    });

    it("Confirm a signed call that doesn't fit is refused with a reason that holds nothing that was sent", async () => {
      const service = await world();
      for (const body of [
        `{"state":"${CANARY}`,
        JSON.stringify({ state: { ...chat(), kind: CANARY }, lines: [] }),
        JSON.stringify({ state: chat({ version: 9 }), lines: [CANARY] }),
      ]) {
        const response = await call(service, "chat", body, CHAT);
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain(CANARY);
      }
      expect(service.held.chat(CHAT)).toEqual(chat());
    });

    it("Confirm the newest version of a chat is kept when versions come late, repeated or out of order", async () => {
      const service = await world();
      const v = (version: number, name: string) => chat({ version, name });
      expect(await putChat(service, v(3, "Three"))).toEqual({ version: 3 });
      expect(await putChat(service, v(2, "Late"))).toEqual({ version: 3 });
      expect(await putChat(service, v(3, "Repeated"))).toEqual({ version: 3 });
      expect(service.held.chat(CHAT)?.name).toBe("Three");
      expect(await putChat(service, v(5, "Five"))).toEqual({ version: 5 });
      expect(await putChat(service, v(4, "Four"))).toEqual({ version: 5 });
      expect(service.held.chat(CHAT)).toEqual(v(5, "Five"));

      expect(
        await answered(service, "versions", {
          chats: [
            { id: CHAT, version: 6 },
            { id: OTHER_CHAT, version: 1 },
          ],
        }),
      ).toEqual({ send: [CHAT, OTHER_CHAT], unknown: [] });
      expect(await answered(service, "versions", { chats: [] })).toEqual({
        send: [],
        unknown: [CHAT],
      });
    });

    it("Confirm the newest version of each member and of the settings is kept", async () => {
      const service = await world();
      const put = (version: number, maySend: boolean) =>
        answered(
          service,
          "member",
          member("Ana Able", { version, maySend }),
          ANA,
        );
      expect(await put(3, false)).toEqual({ version: 3 });
      expect(await put(2, true)).toEqual({ version: 3 });
      expect(await put(3, true)).toEqual({ version: 3 });
      expect(service.held.member(ANA)?.maySend).toBe(false);
      expect(await put(4, true)).toEqual({ version: 4 });
      expect(service.held.member(ANA)?.maySend).toBe(true);
      expect(service.held.member(BEN)).toEqual(member("Ben Baker"));

      const settings = (version: number, appName: string) =>
        answered(service, "settings", { version, appName });
      await settings(2, "Two");
      expect(await settings(1, "Late")).toEqual({ version: 2 });
      expect(await settings(2, "Repeated")).toEqual({ version: 2 });
      expect(service.held.settings).toEqual({ version: 2, appName: "Two" });
      await settings(3, "Three");
      expect(service.held.settings).toEqual({ version: 3, appName: "Three" });
    });

    it("Confirm a line with a new key is saved even beside an old state, and one sent again isn't doubled", async () => {
      const service = await world();
      service.write({ chatId: CHAT, from: ANA, text: "Who's driving?" });
      const ben = await screen(service, BEN);
      const added: Line = {
        key: "added",
        at: Date.now(),
        byMemberId: ANA,
        what: "added",
        memberIds: [BEN],
      };
      const named: Line = {
        key: "named",
        at: Date.now(),
        byMemberId: ANA,
        what: "named",
        value: "Five",
      };
      await putChat(service, chat({ version: 5, name: "Five" }), [named]);
      await putChat(service, chat({ version: 2, name: "Old" }), [added]);
      await putChat(service, chat({ version: 2, name: "Old" }), [added, named]);
      await settle();

      expect(service.held.chat(CHAT)?.name).toBe("Five");
      expect(service.held.lines(CHAT)).toEqual([named, added]);
      const lines = ben.events.flatMap((e) =>
        e.type === "message" && e.item.kind === "line" ? [e.item.line] : [],
      );
      expect(lines).toEqual([named, added]);
      const open = expectEvent(
        await ben.ask({ type: "open", chatId: CHAT }),
        "chat",
      );
      expect(open.items.map((item) => item.kind)).toEqual([
        "message",
        "line",
        "line",
      ]);
      expectToFitTheContract(ben.events);
    });

    it("Confirm told to fail, it answers every call with an error and keeps nothing from it", async () => {
      const service = await world();
      service.answerCalls("fail");
      const response = await call(
        service,
        "chat",
        {
          state: chat({ version: 9 }),
          lines: [{ key: "k", at: NOW, what: "described" }],
        },
        CHAT,
      );
      expect(response.ok).toBe(false);
      expect(response.status).toBeGreaterThanOrEqual(500);
      expect(service.held.chat(CHAT)).toEqual(chat());
      expect(service.held.lines(CHAT)).toEqual([]);

      service.answerCalls("answer");
      await putChat(service, chat({ version: 9 }));
      expect(service.held.chat(CHAT)?.version).toBe(9);
    });

    it("Confirm told not to answer, a call waits until whoever made it gives up, and nothing is kept", async () => {
      const service = await world();
      service.answerCalls("silent");
      const giveUp = new AbortController();
      const body = JSON.stringify({ version: 1 });
      const headers = await signCall(
        STAND_IN_SECRETS,
        { method: "PUT", path: callPath("settings"), body },
        Date.now(),
      );
      let done = false;
      const waiting = service
        .fetch(SERVICE + callPath("settings"), {
          method: "PUT",
          headers,
          body,
          signal: giveUp.signal,
        })
        .finally(() => {
          done = true;
        });
      const failed = expect(waiting).rejects.toBeDefined();
      await vi.advanceTimersByTimeAsync(10 * MINUTE);
      expect(done).toBe(false);
      giveUp.abort();
      await failed;
      expect(service.held.settings).toBeNull();
    });

    it("Confirm ending a member's access closes their connection and lets a later sign-in back", async () => {
      const service = await world();
      const ana = await screen(service, ANA);
      const ben = await screen(service, BEN);
      const endedAt = Date.now();
      await answered(service, "close", { memberIds: [BEN], endedAt });
      await settle();

      const ended = expectEvent(ben.events.at(-1), "ended");
      expect(ended.askAgainAt).toBeGreaterThan(endedAt + 5_000);
      expect(ben.connection.state).toEqual({ is: "stopped" });
      expect(ben.send(say("Still here")).result).toBe("not-sent");
      expect(ana.connection.state).toEqual({ is: "open" });

      await vi.advanceTimersByTimeAsync(10_000);
      ben.connection.retry();
      await settle();
      expect(ben.connection.state).toEqual({ is: "open" });
    });

    it("Confirm a member who may no longer use Messages is disconnected", async () => {
      const service = await world();
      const ben = await screen(service, BEN);
      await answered(
        service,
        "member",
        member("Ben Baker", { version: 2, mayUse: false }),
        BEN,
      );
      await settle();
      expect(ben.connection.state).toEqual({ is: "stopped" });
    });
  });
});

// ---- The switch and the preference ----

type Opened = Awaited<
  ReturnType<typeof import("../support/db.ts").createTestDb>
>;
const open: Opened[] = [];

async function database() {
  const { createTestDb } = await import("../support/db.ts");
  const schema = await import("../../server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  let n = 0;
  const newMember = async () => {
    n += 1;
    const [row] = await t.db
      .insert(schema.members)
      .values({
        firstName: "Test",
        lastName: `Person${n}`,
        email: `person${n}@example.test`,
      })
      .returning();
    return { memberId: row.id };
  };
  return { db: t.db, schema, newMember };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
});

const DEFAULTS = {
  showSeen: true,
  showOnline: true,
  showBar: true,
  joinEventChats: false,
};

describe("The messages switch", () => {
  it("Confirm a new copy of HQ has the messages switch, off in production", async () => {
    const { FEATURES, featureForPath } =
      await import("../../server/features/list.ts");
    const { switchState } = await import("../../server/features/check.ts");
    expect(FEATURES.map((f) => f.name)).toContain("messages");
    expect(featureForPath("/messages")).toBe("messages");
    expect(featureForPath(`/messages/${CHAT}`)).toBe("messages");
    expect(featureForPath("/message-reports")).toBe("messages");

    vi.stubEnv("APP_SWITCHES", "");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await switchState((await database()).db, "messages")).toBe("off");
  });
});

describe("The messages preference", () => {
  it("Confirm it starts with everything on but joining an event's chat by signing up", async () => {
    const { db, newMember } = await database();
    const { getPreference } = await import("../../server/preferences.ts");
    expect(await getPreference(db, await newMember(), "messages")).toEqual(
      DEFAULTS,
    );
  });

  it("Confirm the four values save and read back, for that member only", async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    const { db, newMember } = await database();
    const { getPreference } = await import("../../server/preferences.ts");
    const { savePreference } =
      await import("../../server/actions/preferences.ts");
    const me = await newMember();
    const other = await newMember();

    for (const key of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]) {
      const value = { ...DEFAULTS, [key]: !DEFAULTS[key] };
      const result = await savePreference(db, me, { name: "messages", value });
      expect(result.ok, key).toBe(true);
      expect(await getPreference(db, me, "messages"), key).toEqual(value);
    }
    expect(await getPreference(db, other, "messages")).toEqual(DEFAULTS);
  });

  it("Confirm a value missing one of the four, or with one that isn't yes or no, is refused and nothing changes", async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    const { db, newMember } = await database();
    const { getPreference } = await import("../../server/preferences.ts");
    const { savePreference } =
      await import("../../server/actions/preferences.ts");
    const me = await newMember();
    const wrong: unknown[] = [null, true, "all", [], {}];
    for (const key of Object.keys(DEFAULTS)) {
      const without: Record<string, unknown> = { ...DEFAULTS };
      delete without[key];
      wrong.push(without, { ...DEFAULTS, [key]: "yes" });
    }
    for (const value of wrong) {
      const result = await savePreference(db, me, { name: "messages", value });
      expect(result, JSON.stringify(value)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await getPreference(db, me, "messages")).toEqual(DEFAULTS);
  });

  it("Confirm it can't be saved while the switch is off, and can once it's on", async () => {
    vi.stubEnv("APP_SWITCHES", "");
    vi.stubEnv("VERCEL_ENV", "production");
    const { db, schema, newMember } = await database();
    const { savePreference } =
      await import("../../server/actions/preferences.ts");
    const { clearSwitchCache } = await import("../../server/features/check.ts");
    const me = await newMember();
    const value = { ...DEFAULTS, showSeen: false };

    expect(
      await savePreference(db, me, { name: "messages", value }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await db.select().from(schema.memberPreferences)).toEqual([]);
    expect(await db.select().from(schema.auditLog)).toEqual([]);
    await db
      .insert(schema.featureSwitches)
      .values({ name: "messages", state: "everyone", changedAt: new Date() });
    clearSwitchCache();
    expect((await savePreference(db, me, { name: "messages", value })).ok).toBe(
      true,
    );
  });
});

// ---- The stand-in stays off the live site ----

/** Every source file of the app itself. */
function appFiles(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path);
      } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) found.push(path);
    }
  };
  for (const dir of ["app", "components", "lib", "server"]) {
    walk(join(ROOT, dir));
  }
  for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
    if (entry.isFile() && /^(proxy|instrumentation.*)\.ts$/.test(entry.name))
      found.push(join(ROOT, entry.name));
  }
  return found;
}

describe("The stand-in isn't in the live app", () => {
  it("Confirm nothing in the app imports the stand-in but the one loader", () => {
    const IMPORT =
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
    const importers = appFiles().flatMap((file) => {
      const from = relative(ROOT, file).replaceAll("\\", "/");
      if (from.startsWith("lib/messages/stand-in")) return [];
      const reaches = [...readFileSync(file, "utf8").matchAll(IMPORT)].some(
        ([, specifier]) => {
          const target = specifier.startsWith("@/")
            ? join(ROOT, specifier.slice(2))
            : specifier.startsWith(".")
              ? resolve(dirname(file), specifier)
              : null;
          return (
            target !== null &&
            relative(ROOT, target)
              .replaceAll("\\", "/")
              .startsWith("lib/messages/stand-in")
          );
        },
      );
      return reaches ? [from] : [];
    });
    expect(importers).toEqual(["lib/messages/load-stand-in.ts"]);
  });

  it("Confirm a production build turns the stand-in off, and a preview keeps it", async () => {
    const standInFor = async (environment: string) => {
      vi.stubEnv("VERCEL_ENV", environment);
      vi.stubEnv("POSTHOG_API_KEY", "");
      vi.resetModules();
      const { default: config } = await import("../../next.config.ts");
      const built = (
        config as unknown as (phase: string) => {
          env?: Record<string, string>;
        }
      )("phase-test");
      vi.stubEnv("APP_STAND_IN", built.env?.APP_STAND_IN ?? "");
      const { loadStandIn } =
        await import("../../lib/messages/load-stand-in.ts");
      return loadStandIn();
    };
    expect(await standInFor("production")).toBeNull();
    expect(await standInFor("preview")).toHaveProperty("createStandIn");
    vi.resetModules();
  });
});
