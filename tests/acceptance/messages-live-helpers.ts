// Helpers for the specs that run HQ against the real messages service: members
// and chats the service knows about, browsers for two members, and ways to take
// the service away from one page. Not a test file.
//
// The end-to-end run has no queue service, so what HQ queues for the messages
// service is never delivered by itself. These helpers make the same signed
// calls with HQ's own code.
import { randomUUID } from "node:crypto";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
  TestInfo,
  WebSocket as PageSocket,
  WebSocketRoute,
} from "@playwright/test";
import { and, eq, isNull, sql } from "drizzle-orm";
import { PING, PONG, readEvent } from "../../lib/messages/contract.ts";
import { getDb, type Database } from "../../server/db/index.ts";
import { messagesMemberVersion, outbox } from "../../server/db/schema.ts";
import { chatPeople, makeChat } from "../../server/messages/chats.ts";
import { MESSAGES_ACCESS } from "../../server/messages/queue.ts";
import { callMessages } from "../../server/messages/service.ts";
import { loadChatState } from "../../server/messages/state.ts";
import { MESSAGES_SECRET, messagesURL } from "../support/messages-service";
import { baseURL } from "../support/ports";
import { expect } from "../support/test";
import { click, isPhone } from "./shell-helpers";
import { makeMember, startSession } from "./signed-out-helpers";

const service = {
  address: messagesURL,
  secrets: { current: MESSAGES_SECRET },
};

// ---- Members and chats ----

/** A member who can sign in with a password, and whom the service lets in. */
export async function liveMember() {
  const member = await makeMember();
  const name = `Pat ${member.lastName}`;
  const { rows } = (await getDb().execute(
    sql`select nextval(${messagesMemberVersion.seqName!}::regclass) as next`,
  )) as unknown as { rows: { next: string }[] };
  await callMessages(service, "member", {
    about: member.id,
    body: {
      version: Number(rows[0]!.next),
      name,
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      devices: [],
      push: false,
    },
  });
  return { ...member, name };
}
export type LiveMember = Awaited<ReturnType<typeof liveMember>>;

/** Sends the service this chat as HQ's database has it now. */
export async function tellChat(chatId: string) {
  const state = await loadChatState(getDb(), chatId);
  await callMessages(service, "chat", {
    about: chatId,
    // Every member made here has an account, so a one-to-one takes messages.
    body: { state: { ...state!, takesMessages: true }, lines: [] },
  });
}

/** A one-to-one for two people, a group for more; the first started it. */
export async function liveChat(...people: LiveMember[]) {
  const id = randomUUID();
  await getDb().transaction(async (tx) => {
    await makeChat(tx as unknown as Database, {
      id,
      kind: people.length === 2 ? "direct" : "group",
      name: people.length === 2 ? null : `Group ${id.slice(0, 8)}`,
      startedBy: people[0]!.id,
      memberIds: people.map((person) => person.id),
    });
  });
  await tellChat(id);
  return { id, groupName: `Group ${id.slice(0, 8)}` };
}

/** Adds or removes someone in HQ. The service hears of it at `tellChat`. */
export async function changePeople(
  chatId: string,
  change: Parameters<typeof chatPeople>[2],
) {
  await getDb().transaction(async (tx) => {
    await chatPeople(tx as unknown as Database, chatId, change);
  });
}

/**
 * Delivers the call HQ queued to close this member's connections, unless HQ
 * has sent it already.
 */
export async function deliverAccessEnded(memberId: string) {
  const queued = async () =>
    (
      await getDb()
        .select()
        .from(outbox)
        .where(eq(outbox.kind, MESSAGES_ACCESS))
    ).filter((row) =>
      (row.payload as { memberIds: string[] }).memberIds.includes(memberId),
    );
  await expect
    .poll(async () => (await queued()).length, {
      message: "HQ queued the call that closes their connections",
    })
    .toBeGreaterThan(0);
  for (const row of await queued()) {
    const { endedAt } = row.payload as { endedAt: number };
    if (row.doneAt) continue;
    await callMessages(service, "close", {
      body: { memberIds: [memberId], endedAt },
    });
    await getDb()
      .update(outbox)
      .set({ doneAt: new Date() })
      .where(and(eq(outbox.id, row.id), isNull(outbox.doneAt)));
  }
}

// ---- Browsers ----

const contexts: BrowserContext[] = [];

/** Another browser like the project's, signed in as this member. */
export async function browserFor(
  browser: Browser,
  testInfo: TestInfo,
  member: LiveMember,
  options: BrowserContextOptions = {},
) {
  const context = await browser.newContext({
    ...testInfo.project.use,
    ...options,
    baseURL,
  });
  contexts.push(context);
  // Sign-ins are limited per client address, so each browser gets its own, on
  // requests to HQ only: no real browser sends this header, and the messages
  // service refuses a file upload that carries it.
  const address = `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
  await context.route(
    (url) => url.origin === new URL(baseURL).origin,
    (route) =>
      route.fallback({
        headers: {
          ...route.request().headers(),
          "x-forwarded-for": address,
        },
      }),
  );
  await startSession(context, member);
  return { context, page: await context.newPage() };
}

export async function closeBrowsers() {
  await Promise.all(contexts.splice(0).map((context) => context.close()));
}

// ---- What's on screen ----

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const startsWith = (text: string) => new RegExp(`^${escaped(text)}`);

export const log = (page: Page) => page.getByRole("log");
export const said = (page: Page, text: string) =>
  log(page).getByText(text, { exact: true });
export const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
export const anyBox = (page: Page) =>
  page.getByRole("textbox", { name: /^Message / });
export const row = (page: Page, chat: string) =>
  page
    .getByRole("region", { name: "Messages", exact: true })
    .getByRole("link", { name: startsWith(chat) });
export const shown = (page: Page, words: string | RegExp) =>
  page
    .getByText(words, { exact: typeof words === "string" })
    .filter({ visible: true })
    .first();

export async function openChat(page: Page, chatId: string, name: string) {
  await page.goto(`/messages/${chatId}`);
  await expect(box(page, name)).toBeVisible();
}

export async function write(page: Page, chat: string, text: string) {
  await box(page, chat).fill(text);
  await click(page.getByRole("button", { name: "Send", exact: true }));
}

/** Writes, and waits until the message is no longer on its way. */
export async function send(page: Page, chat: string, text: string) {
  await write(page, chat, text);
  await expect(said(page, text)).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

/** The phone's tab, or the menu's row in the sidebar. */
export const messagesLink = (page: Page) =>
  isPhone(page)
    ? page
        .getByRole("navigation", { name: "Main pages" })
        .getByRole("link", { name: /^Messages/ })
    : page
        .getByRole("link", { name: /^Messages/ })
        .filter({ visible: true })
        .first();

/** How many chats the count on the tab or the menu says are unread. */
export async function expectCount(page: Page, count: number | "99+") {
  const link = messagesLink(page);
  if (count === 0) await expect(link).toHaveAccessibleName("Messages");
  else if (isPhone(page)) {
    await expect(link).toHaveAccessibleName(`Messages, ${count} unread`);
  } else {
    await expect(link).toHaveAccessibleName(
      new RegExp(`^Messages\\W*${escaped(String(count))}( unread)?$`),
    );
  }
}

/** Follows a menu link, as a member would, without loading the page again. */
export async function follow(page: Page, name: "Home" | "Events" | "Messages") {
  const link = isPhone(page)
    ? page
        .getByRole("navigation", { name: "Main pages" })
        .getByRole("link", { name: startsWith(name) })
    : page
        .getByRole("link", { name: startsWith(name) })
        .filter({ visible: true })
        .first();
  await click(link);
}

/** From a chat or the list to this chat, without loading the page again. */
export async function switchTo(page: Page, name: string) {
  if (isPhone(page) && (await anyBox(page).isVisible())) {
    await click(page.getByRole("button", { name: /^Back/ }));
  }
  await click(row(page, name));
  await expect(box(page, name)).toBeVisible();
}

// ---- Whether anyone is looking ----

/** Lets a test hide the page or take its window's focus. Call before it loads. */
export async function controlAttention(page: Page) {
  await page.addInitScript(() => {
    const now = { visible: true, focused: true };
    Object.assign(window, { attention: now });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (now.visible ? "visible" : "hidden"),
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => !now.visible,
    });
    document.hasFocus = () => now.focused;
  });
}

export const setAttention = (
  page: Page,
  to: { visible: boolean; focused: boolean },
) =>
  page.evaluate((next) => {
    const now = (window as unknown as { attention: typeof next }).attention;
    const was = { ...now };
    Object.assign(now, next);
    if (was.visible !== now.visible) {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
    if (was.focused !== now.focused) {
      window.dispatchEvent(new Event(now.focused ? "focus" : "blur"));
    }
  }, to);

// ---- Watching and controlling the connection ----

type Frame = { type: string; [field: string]: unknown };

const frameOf = (message: string | Buffer): Frame | null => {
  try {
    return JSON.parse(String(message)) as Frame;
  } catch {
    return null; // ping and pong
  }
};

const isConnection = (url: string) => url.endsWith("/v1/connect");

/** Notes the page's connections and what it sends, without touching them. */
export function watch(page: Page) {
  const sockets: PageSocket[] = [];
  const sent: Frame[] = [];
  page.on("websocket", (socket) => {
    if (!isConnection(socket.url())) return;
    sockets.push(socket);
    socket.on("framesent", ({ payload }) => {
      const frame = frameOf(payload);
      if (frame) sent.push(frame);
    });
  });
  return {
    sockets,
    sent,
    open: () => sockets.filter((socket) => !socket.isClosed()).length,
  };
}

/** How often the page asks HQ for a token. */
export function tokenRequests(page: Page) {
  const asked: number[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/messages/token"
    ) {
      asked.push(Date.now());
    }
  });
  return asked;
}

/** Where a page notes that it has closed a connection. */
const CLOSES = "test:closed-by-page";

/**
 * Stands between one page and the service. Call it before the page loads. A
 * refused attempt closes without ever opening, which is all a browser can tell
 * about a connection that was refused or that failed.
 *
 * A page left by its address is heard as a close too, so `open` drops what it
 * had. That means hearing a close doesn't show the page's own code closed
 * anything: `closedByPage` counts its calls to close instead.
 */
export async function gate(page: Page) {
  type Live = { page: WebSocketRoute; server: WebSocketRoute; gone: boolean };
  const live: Live[] = [];
  const held: WebSocketRoute[] = [];
  let mode: "allow" | "refuse" | "hold" = "allow";
  let deaf = false;
  const api = {
    /** When each attempt to connect was made. */
    attempts: [] as number[],
    /** What the page sent, whether or not it reached the service. */
    sent: [] as Frame[],
    received: [] as Frame[],
    /** Keeps an event from the page, once per true answer. */
    lose: null as null | ((event: Frame) => boolean),
    /** Keeps what the page sends from the service, once per true answer. */
    loseSent: null as null | ((command: Frame) => boolean),
    open: () => live.filter((one) => !one.gone).length,
    /** How many times the page's own code has closed a connection. */
    closedByPage: () =>
      page.evaluate((key) => Number(sessionStorage.getItem(key)), CLOSES),
    /**
     * From now the page hears nothing from the service, not even that it has
     * closed a connection, so whatever the page closes it closes on its own.
     * Its pings are still answered, or it would give up on the connection.
     */
    deafen: () => void (deaf = true),
    /** Later attempts fail at once. */
    refuse: () => void (mode = "refuse"),
    /** Later attempts neither open nor fail. */
    hold: () => void (mode = "hold"),
    /** Later attempts go through, and the ones left hanging fail. */
    async allow() {
      mode = "allow";
      for (const route of held.splice(0)) {
        await route.close({ code: 1006 }).catch(() => undefined);
      }
    },
    /** Closes every open connection with this code, as the service would. */
    async drop(code: number) {
      for (const one of live.filter((each) => !each.gone)) {
        one.gone = true;
        await one.server.close().catch(() => undefined);
        await one.page.close({ code }).catch(() => undefined);
      }
    },
    /** Sends the page an event as if the service had. */
    say(event: Frame) {
      for (const one of live.filter((each) => !each.gone)) {
        one.page.send(JSON.stringify(event));
      }
    },
  };
  await page.routeWebSocket(/\/v1\/connect$/, async (route) => {
    api.attempts.push(Date.now());
    if (mode === "refuse") return void (await route.close({ code: 1006 }));
    if (mode === "hold") {
      held.push(route);
      // Not answering leaves the page's connection still connecting.
      return new Promise<void>(() => undefined);
    }
    const server = route.connectToServer();
    const one: Live = { page: route, server, gone: false };
    live.push(one);
    route.onMessage((message) => {
      if (deaf && String(message) === PING) return route.send(PONG);
      const frame = frameOf(message);
      if (frame) {
        api.sent.push(frame);
        if (api.loseSent?.(frame)) return;
      }
      server.send(message);
    });
    server.onMessage((message) => {
      if (deaf) return;
      const frame = frameOf(message);
      if (frame) {
        api.received.push(frame);
        if (api.lose?.(frame)) return;
      }
      route.send(message);
    });
    route.onClose(() => {
      one.gone = true;
      void server.close().catch(() => undefined);
    });
    server.onClose((code, reason) => {
      if (deaf || one.gone) return;
      one.gone = true;
      void route.close({ code, reason }).catch(() => undefined);
    });
  });
  // After the routing, so that this wraps the class it puts in the page. Kept
  // in sessionStorage, which has it at once and keeps it when the page is left.
  await page.addInitScript((key) => {
    const close = WebSocket.prototype.close;
    WebSocket.prototype.close = function (...args) {
      if (this.url.endsWith("/v1/connect")) {
        const before = Number(sessionStorage.getItem(key));
        sessionStorage.setItem(key, String(before + 1));
      }
      return close.apply(this, args);
    };
  }, CLOSES);
  return api;
}

// ---- A made-up service, for what the real one can't be made to say yet ----

export type MadeUpChat = {
  unread: number;
  muted?: boolean;
  archived?: boolean;
};

/**
 * Answers one page's connection itself, with these chats and this count of
 * unread ones. Nothing is answered until `answer` is called.
 */
export async function madeUpService(
  page: Page,
  me: string,
  unread: number,
  chats: MadeUpChat[],
) {
  const ids = chats.map(() => randomUUID());
  const other = randomUUID();
  let release: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let route: WebSocketRoute | undefined;
  let number = 1;
  const emit = (event: Frame) => {
    const text = JSON.stringify(event);
    const read = readEvent(text);
    if (!read.ok) throw new Error(`Not an event: ${read.reason}`);
    route!.send(text);
  };
  const view = (chat: MadeUpChat, chatId: string) => ({
    chatId,
    kind: "direct",
    name: null,
    description: null,
    photo: null,
    everyone: false,
    event: null,
    settings: null,
    readOnly: null,
    takesMessages: true,
    size: 2,
    first: [
      { memberId: other, name: "Made Up Person", isAdmin: false, gone: null },
    ],
    you: {
      inChat: true,
      leftHow: null,
      isAdmin: false,
      maySend: true,
      lets: [],
      unread: chat.unread,
      markedUnread: false,
      mentionedBy: null,
      mutedUntil: chat.muted ? "for-good" : null,
      mentionsThrough: true,
      pinnedAt: null,
      archived: chat.archived ?? false,
    },
    last: null,
    movedAt: Date.now() - 60_000,
    pinned: null,
  });
  await page.routeWebSocket(/\/v1\/connect$/, (socket) => {
    route = socket;
    socket.onMessage((message) => {
      if (String(message) === "ping") return socket.send("pong");
      const command = frameOf(message);
      if (command?.type !== "list") return;
      void released.then(() =>
        emit({
          type: "list",
          requestId: command.requestId,
          you: {
            memberId: me,
            maySend: true,
            showSeen: true,
            showOnline: true,
            blocked: [],
          },
          chats: chats.map((chat, i) => view(chat, ids[i]!)),
          more: unread > chats.length,
          unread,
          archived: 0,
          archivedUnread: 0,
        }),
      );
    });
  });
  return {
    asked: () => route !== undefined,
    answer: () => release(),
    /** Someone writes in the chat at this place in the list. */
    message(at: number) {
      const n = number++;
      emit({
        type: "message",
        item: {
          kind: "message",
          id: randomUUID(),
          chatId: ids[at]!,
          n,
          at: Date.now(),
          from: other,
          text: `Made up ${n}`,
          gone: null,
          editedAt: null,
          hidden: false,
          silent: false,
          replyTo: null,
          mentions: [],
          files: [],
          card: null,
          poll: null,
          reactions: [],
        },
      });
    },
  };
}
