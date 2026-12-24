// A tab's live connection to the messages service. However many places in a tab
// use Messages, they share one: each gets a `Connection` of its own over it.
//
// A token from HQ lets it in, and the service then gives it a pass, so coming
// back after a break asks HQ for nothing. The pass is only ever in memory.
//
// Everything outside this file, from the clock to the socket, comes through
// `Browser`, so the rules here are tested without one.

import { z } from "zod";
import { KEPT_FOR_MS } from "../kept-forms.ts";
import { onSignOut } from "../leave.ts";
import {
  CLOSED,
  CONNECT_PATH,
  offerProtocols,
  PING,
  PONG,
  readEvent,
  type Command,
  type Connection,
  type ConnectionState,
  type EventOf,
  type MessagesEvent,
} from "./contract.ts";
import { dropExpiredTyped, dropTyped, limitTyped } from "./drafts.ts";
import { pauseEnds } from "./reset.ts";

/** This many tries in a row without getting in, then it stops. */
const MOST_TRIES = 5;
/** The longest wait before each try after the first, doubling up to the last. */
const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 60_000;
/** Open for this long, it's working, so the waits start small again. */
const STEADY_MS = 60_000;
/**
 * How long HQ, and then the service, have to answer one try. HQ itself waits up
 * to 5 seconds for the service before it gives a token.
 */
const ANSWER_MS = 10_000;
/** The service takes a tab on screen for lost after a minute without one. */
const PING_EVERY_MS = 45_000;
const PONG_MS = 10_000;
/** The most a browser waits after access ended, in case its clock is wrong. */
const LONGEST_ENDED_MS = 10_000;
/** After a pause tabs come back over this long, and not all at once. */
const SPREAD_MS = 5_000;

/** The part of a WebSocket this uses. */
export type Socket = Pick<
  WebSocket,
  "readyState" | "send" | "close" | "onopen" | "onmessage" | "onclose"
>;
const SOCKET_OPEN = 1;

export type Browser = {
  /** Asks HQ for a token. It rejects when `signal` stops it. */
  askForToken(signal: AbortSignal): Promise<Response>;
  openSocket(address: string, protocols: string[]): Socket;
  now(): number;
  /** From 0 to 1. */
  random(): number;
  /** Runs it after this long, unless what it answers is called first. */
  after(ms: number, run: () => void): () => void;
  isVisible(): boolean;
  isOnline(): boolean;
  /** Tells what happens to the tab, for as long as its page is loaded. */
  watch(tab: {
    /** It's on screen again, or no longer. */
    seen(): void;
    online(): void;
    offline(): void;
    /** The browser brought back a page it had put away, as Back can. */
    restored(): void;
    /** The member signed out, in this tab or another. It can come twice. */
    signedOut(): void;
  }): void;
  /** What was typed and is kept in this tab. */
  typed: {
    /** Starts its half hour. */
    limit(owner: string): void;
    dropExpired(): void;
    drop(): void;
  };
};

/** Why nothing of a member's may stay on the page made for them. */
export type Gone = "signed-out" | "someone-else";

export type LiveOptions = {
  /** The member this page was made for. */
  me: string;
  /**
   * Their session has ended, so HQ gives no more tokens. The connection has
   * stopped, and what's on screen may stay. `retry` asks HQ again.
   */
  onSignedOut?: () => void;
  /**
   * They signed out in this browser, or someone else is signed in now. The
   * connection has closed for good and what was typed is dropped: take
   * everything of theirs off the screen.
   */
  onGone?: (why: Gone) => void;
};

/** One place in the tab that uses Messages. */
type Use = Pick<LiveOptions, "onSignedOut" | "onGone"> & {
  events: Set<(event: MessagesEvent) => void>;
  states: Set<(state: ConnectionState) => void>;
  /** What the service has to be told, or asked, each time it opens. */
  again: { visible?: Command; list?: Command; open?: Command };
};

const tokenAnswer = z.object({ address: z.url(), token: z.string().min(1) });

/** Who HQ made a token for, or null when it can't be read. */
function whoseToken(token: string): string | null {
  try {
    const text = token.split(".")[0]!;
    const { memberId } = JSON.parse(
      atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    ) as { memberId?: unknown };
    return typeof memberId === "string" ? memberId : null;
  } catch {
    return null;
  }
}

function socketAddress(address: string): string {
  const url = new URL(CONNECT_PATH, address);
  // Older browsers take only ws addresses.
  url.protocol = url.protocol.replace("http", "ws");
  return url.href;
}

/** The connection one tab shares, for the member its page was made for. */
export function createLive(me: string, browser: Browser) {
  const uses = new Set<Use>();
  /** Messages that wait until it's open, in the order they were written. */
  let waiting: { use: Use; command: Command }[] = [];
  let state: ConnectionState = { is: "connecting" };

  let socket: Socket | null = null;
  let address = "";
  let pass: EventOf<"pass"> | null = null;
  /** The pass was tried and didn't get in, which a browser can't explain. */
  let passFailed = false;

  /** Tries in a row that didn't get in. */
  let tries = 0;
  /** How many waits in a row, which sets how long the next is. */
  let waits = 0;
  /** No try before this, which starting over forgets. */
  let notBefore = 0;
  /** Nor before this: the service said so, or closed it for being too much. */
  let closedUntil = 0;
  /** Set while a try is due and hasn't started. */
  let isDue = false;
  let pausedUntil = 0;

  /** Access ended, so nothing new is taken until HQ gives a token again. */
  let isShut = false;
  /** What HQ answered in place of a token. Only `retry` asks again. */
  let refused: "signed-out" | "no-access" | null = null;
  let whyGone: Gone | null = null;

  /** Goes up whenever what's under way no longer counts. */
  let turn = 0;
  let stopAsking = () => {};
  let stopTimer = () => {};
  let stopSteady = () => {};
  let stopPing = () => {};
  let stopPong = () => {};

  // ---- Its state ----

  function setState(next: ConnectionState) {
    state = next;
    for (const use of [...uses]) for (const tell of [...use.states]) tell(next);
  }

  /** Lets go of the socket and of any try under way, and hears nothing more from either. */
  function drop() {
    turn++;
    isDue = false;
    stopAsking();
    stopTimer();
    stopSteady();
    stopPing();
    stopPong();
    if (!socket) return;
    const old = socket;
    socket = null;
    old.onopen = old.onmessage = old.onclose = null;
    old.close();
  }

  // ---- Trying ----

  /** Tries once the wait is over, the tab is on screen and the device is online. */
  function due() {
    stopTimer();
    if (uses.size === 0) return;
    isDue = true;
    if (!browser.isVisible()) return;
    const left = Math.max(notBefore, closedUntil) - browser.now();
    if (left > 0) {
      stopTimer = browser.after(left, due);
      return;
    }
    isDue = false;
    if (!browser.isOnline()) return setState({ is: "offline" });
    if (state.is !== "connecting" && state.is !== "reconnecting")
      setState({ is: "reconnecting" });
    void tryOnce();
  }

  /** Puts off the next try, longer each time. */
  function backOff() {
    if (waits > 0) {
      const longest = Math.min(
        FIRST_WAIT_MS * 2 ** (waits - 1),
        LONGEST_WAIT_MS,
      );
      const wait = longest * (0.5 + browser.random() / 2);
      notBefore = browser.now() + wait;
    }
    waits++;
  }

  /**
   * Someone's back, so what went wrong before doesn't make them wait. Still
   * over a short while: everyone can be back in the same second.
   */
  function soon() {
    waits = Math.min(waits, 1);
    notBefore = Math.min(
      notBefore,
      browser.now() + browser.random() * FIRST_WAIT_MS,
    );
    if (isDue) due();
  }

  /** Starts over, as if it had never failed, within this long. */
  function startOver(within = 0) {
    drop();
    tries = 0;
    waits = 0;
    notBefore = within && browser.now() + browser.random() * within;
    refused = null;
    if (pausedUntil > browser.now()) return pause(pausedUntil);
    if (state.is === "stopped" || state.is === "offline")
      setState({ is: "reconnecting" });
    due();
  }

  async function tryOnce() {
    const mine = ++turn;
    const key = await findKey();
    if (mine !== turn) return;
    if (!key) return failed();
    let opening: Socket;
    try {
      opening = browser.openSocket(socketAddress(address), offerProtocols(key));
    } catch {
      return failed();
    }
    socket = opening;
    stopTimer = browser.after(ANSWER_MS, failed);
    opening.onopen = opened;
    opening.onmessage = ({ data }) => arrived(data);
    opening.onclose = ({ code }) => closed(code);
  }

  /** The pass, or else a token from HQ. Null when there's neither. */
  async function findKey(): Promise<string | null> {
    const usable = pass && pass.until > browser.now() ? pass.pass : null;
    if (usable && !passFailed) {
      passFailed = true;
      return usable;
    }
    const mine = turn;
    const stop = new AbortController();
    const stopWaiting = browser.after(ANSWER_MS, () => stop.abort());
    stopAsking = () => {
      stopWaiting();
      stop.abort();
    };
    try {
      const response = await browser.askForToken(stop.signal);
      if (mine !== turn) return null;
      if (response.status === 401) {
        shut("signed-out");
        return null;
      }
      if (response.status === 404) {
        // HQ is sure they can't use Messages now, so there's nothing to try.
        shut("no-access");
        return null;
      }
      const answer = response.ok
        ? tokenAnswer.safeParse(await response.json())
        : null;
      if (mine !== turn) return null;
      const who = answer?.success ? whoseToken(answer.data.token) : null;
      if (answer?.success && who !== null) {
        // Someone else may have signed in since this page loaded. They mustn't
        // send this member's messages, or be shown their chats.
        if (who !== me) {
          gone("someone-else");
          browser.typed.drop();
          return null;
        }
        address = answer.data.address;
        isShut = false;
        return answer.data.token;
      }
    } catch {
      // Counted below, whatever went wrong.
    } finally {
      stopWaiting();
    }
    // HQ can't be reached, and the service may be fine.
    return usable;
  }

  /** It didn't get in. A browser isn't told whether it was refused. */
  function failed() {
    drop();
    tries++;
    if (tries >= MOST_TRIES) return setState({ is: "stopped" });
    // The first try was at once, so there's always a wait after it.
    waits = Math.max(waits, 1);
    if (state.is !== "reconnecting") setState({ is: "reconnecting" });
    backOff();
    due();
  }

  // ---- Open ----

  function opened() {
    stopTimer();
    tries = 0;
    stopSteady = browser.after(STEADY_MS, () => {
      waits = 0;
    });
    // What was asked for goes before anyone is told, who may ask for more.
    state = { is: "open" };
    for (const { again } of uses) {
      if (again.visible) put(again.visible);
      if (again.list) put(again.list);
      if (again.open) put(again.open);
    }
    if (browser.isVisible()) stopPing = browser.after(PING_EVERY_MS, ping);
    setState(state);
    // After whoever wrote them was told: they know which older ones weren't
    // answered, and send those first.
    const held = waiting;
    waiting = [];
    for (const { command } of held) put(command);
  }

  const put = (command: Command) => socket?.send(JSON.stringify(command));

  function arrived(data: unknown) {
    if (typeof data !== "string") return;
    if (data === PONG) return stopPong();
    const read = readEvent(data);
    // The service may be newer than this page, which doesn't know all it says.
    if (!read.ok) return;
    const event = read.value;
    if (event.type === "pass") {
      // Nobody else is given it.
      pass = event;
      passFailed = false;
      return;
    }
    for (const use of [...uses])
      for (const tell of [...use.events]) tell(event);
    if (event.type === "paused") pause(event.until);
    if (event.type === "ended") ended(event.askAgainAt);
  }

  function ping() {
    stopPing();
    stopPong();
    if (socket?.readyState !== SOCKET_OPEN) return;
    socket.send(PING);
    stopPong = browser.after(PONG_MS, lost);
    stopPing = browser.after(PING_EVERY_MS, ping);
  }

  // ---- Closed ----

  function closed(code: number) {
    if (state.is !== "open") return failed();
    switch (code) {
      case CLOSED.ended:
        // The event that comes first says until when, but it can be lost.
        return ended(browser.now() + LONGEST_ENDED_MS / 2);
      case CLOSED.paused:
        return pause(pauseEnds(browser.now()));
      case CLOSED.signInAgain:
        pass = null;
        return lost();
      case CLOSED.tooMany:
      case CLOSED.tooFast:
        // Back at once, it would only be closed again, or close another tab.
        closedUntil =
          browser.now() + LONGEST_WAIT_MS * (0.5 + browser.random() / 2);
        return lost();
      default:
        return lost();
    }
  }

  /** It was open and isn't any more. */
  function lost() {
    drop();
    setState({ is: "reconnecting" });
    backOff();
    due();
  }

  function ended(askAgainAt: number) {
    drop();
    pass = null;
    isShut = true;
    closedUntil = Math.min(askAgainAt, browser.now() + LONGEST_ENDED_MS);
    setState({ is: "reconnecting" });
    due();
  }

  function pause(until: number) {
    drop();
    pausedUntil = until;
    closedUntil = until + browser.random() * SPREAD_MS;
    setState({ is: "paused", until });
    due();
  }

  /** Stops until `retry`: HQ gives this member no token. */
  function shut(why: "signed-out" | "no-access") {
    drop();
    pass = null;
    isShut = true;
    refused = why;
    setState({ is: "stopped" });
    if (why !== "signed-out") return;
    browser.typed.limit(me);
    browser.after(KEPT_FOR_MS, browser.typed.dropExpired);
    for (const use of [...uses]) use.onSignedOut?.();
  }

  /** Closes for good, and keeps nothing. */
  function gone(why: Gone) {
    if (whyGone) return;
    whyGone = why;
    drop();
    pass = null;
    isShut = true;
    waiting = [];
    // Not told to anyone as a state: "Couldn't reconnect" isn't what happened.
    state = { is: "stopped" };
    const all = [...uses];
    uses.clear();
    for (const use of all) use.onGone?.(why);
  }

  browser.watch({
    seen() {
      if (uses.size === 0) return;
      if (!browser.isVisible()) {
        stopPing();
        stopPong();
      } else if (state.is === "open") {
        // It may have been lost while nothing was watching.
        soon();
        ping();
      } else if (state.is === "stopped") {
        if (!refused) startOver();
      } else {
        soon();
      }
    },
    online() {
      if (uses.size === 0) return;
      if (state.is === "offline" || (state.is === "stopped" && !refused))
        startOver(FIRST_WAIT_MS);
      else soon();
    },
    offline() {
      if (uses.size === 0) return;
      if (state.is === "paused" || refused) return;
      drop();
      setState({ is: "offline" });
    },
    restored() {
      if (whyGone) return;
      // Someone may have signed out since, which a page put away isn't told.
      // Only HQ knows, so the pass won't do.
      pass = null;
      if (uses.size === 0 || refused || state.is === "paused") return;
      drop();
      setState({ is: "reconnecting" });
      startOver();
    },
    signedOut: () => gone("signed-out"),
  });

  // ---- What the page uses ----

  function connect({ onSignedOut, onGone }: Omit<LiveOptions, "me">) {
    const use: Use = {
      onSignedOut,
      onGone,
      events: new Set(),
      states: new Set(),
      again: {},
    };
    const isFirst = uses.size === 0;
    // Told once the caller has its connection.
    const why = whyGone;
    if (why) queueMicrotask(() => onGone?.(why));
    else uses.add(use);
    if (!why && isFirst) {
      state = { is: "connecting" };
      startOver();
    } else if (refused === "signed-out") {
      queueMicrotask(() => uses.has(use) && onSignedOut?.());
    }

    const listen = <T>(to: Set<T>, listener: T) => {
      to.add(listener);
      return () => void to.delete(listener);
    };
    return {
      get state() {
        return state;
      },
      send(command) {
        if (!uses.has(use)) return "not-sent";
        const { type } = command;
        if (type === "visible" || type === "list" || type === "open")
          use.again[type] = command;
        if (type === "leave") delete use.again.open;
        if (state.is === "open" && socket?.readyState === SOCKET_OPEN) {
          put(command);
          return "sent";
        }
        if (type === "send" && state.is !== "paused" && !isShut) {
          waiting.push({ use, command });
          return "waiting";
        }
        const asksForScreen = type === "list" || type === "open";
        return state.is === "connecting" && asksForScreen
          ? "waiting"
          : "not-sent";
      },
      onEvent: (listener) => listen(use.events, listener),
      onState: (listener) => listen(use.states, listener),
      retry() {
        if (!uses.has(use) || state.is !== "stopped") return;
        startOver();
      },
      close() {
        if (!uses.delete(use)) return;
        waiting = waiting.filter((one) => one.use !== use);
        // The pass stays, for when Messages is opened again.
        if (uses.size === 0) drop();
      },
    } satisfies Connection;
  }

  return { me, connect, gone, address: () => address };
}

/** The browser this page is in. */
function thisBrowser(): Browser {
  /** Storage can be turned off, and then nothing was kept. */
  const inStorage = (run: (store: Storage) => void) => {
    try {
      run(sessionStorage);
    } catch {}
  };
  return {
    askForToken: (signal) =>
      fetch("/api/messages/token", {
        method: "POST",
        cache: "no-store",
        signal,
      }),
    openSocket: (address, protocols) => new WebSocket(address, protocols),
    now: Date.now,
    random: Math.random,
    after(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    isVisible: () => document.visibilityState === "visible",
    isOnline: () => navigator.onLine,
    watch(tab) {
      document.addEventListener("visibilitychange", tab.seen);
      window.addEventListener("online", tab.online);
      window.addEventListener("offline", tab.offline);
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) tab.restored();
      });
      onSignOut(tab.signedOut);
    },
    typed: {
      limit: (owner) => inStorage((store) => limitTyped(store, owner)),
      dropExpired: () => inStorage((store) => void dropExpiredTyped(store)),
      drop: () => inStorage((store) => dropTyped(store)),
    },
  };
}

let live: ReturnType<typeof createLive> | null = null;

/**
 * This tab's live connection to the messages service. Every use shares one, and
 * it closes once each has called `close`. Only for the browser.
 */
export function connectLive({ me, ...options }: LiveOptions): Connection {
  if (live?.me !== me) {
    live?.gone("someone-else");
    live = createLive(me, thisBrowser());
  }
  return live.connect(options);
}

/**
 * Where a file is that the service gave a path for. Whoever has a path had it
 * over the connection, so where the service is is known by then.
 */
export const liveFileUrl = (path: string): string =>
  new URL(path, live?.address() || window.location.origin).href;
