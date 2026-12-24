import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessagesScreens } from "@/app/(app)/(shell)/messages/messages";
import type { MessagesService } from "@/app/(app)/(shell)/messages/service";
import type { Nav } from "@/app/(app)/(shell)/messages/use-view";
import type { Command } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// Which chat the screens tell the service is open. Nothing is drawn, so React
// needs no more of a page than somewhere to listen.

vi.mock("@/app/(app)/(shell)/messages/sheets", () => ({ Sheets: () => null }));

const page = { nodeType: 9, addEventListener() {} };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  ownerDocument: page,
  addEventListener() {},
};
let root: Root;

beforeEach(() => {
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

/** A way to reach the service, noting what's sent through it. */
function reach(sent: Command[]) {
  const connection = createStandIn().connect(MEMBERS.maya);
  const send = connection.send.bind(connection);
  connection.send = (command) => {
    sent.push(command);
    return send(command);
  };
  const service = {
    me: MEMBERS.maya,
    connect: () => connection,
    people: async () => [],
  } as unknown as MessagesService;
  return async () => service;
}

const show = (load: () => Promise<MessagesService>, chatId: string | null) =>
  act(async () =>
    root.render(
      createElement(MessagesScreens, {
        load,
        timeZone: "America/New_York",
        parts: [],
        nav: { view: { chatId, about: false } } as unknown as Nav,
      } as unknown as ComponentProps<typeof MessagesScreens>),
    ),
  );

const opened = (sent: Command[]) =>
  sent.flatMap((command) => (command.type === "open" ? [command.chatId] : []));

it("opens the chat on screen again when the way to the service changes", async () => {
  const first: Command[] = [];
  const second: Command[] = [];
  await show(reach(first), CHATS.beach);
  expect(opened(first)).toEqual([CHATS.beach]);
  await show(reach(second), CHATS.beach);
  expect(opened(second)).toEqual([CHATS.beach]);
});

it("tells the service a chat is closed once it's left", async () => {
  const sent: Command[] = [];
  const load = reach(sent);
  await show(load, CHATS.beach);
  expect(sent.map((command) => command.type)).not.toContain("leave");
  await show(load, null);
  expect(sent.map((command) => command.type)).toContain("leave");
});
